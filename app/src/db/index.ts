/** Opens the database once. Everything goes through `getDb` or `getRepos`. */

import {
  addDatabaseChangeListener,
  deleteDatabaseAsync,
  openDatabaseAsync,
  type SQLiteDatabase,
} from "expo-sqlite";

import { withTimeout } from "../lib/withTimeout";
import { ChangeFeed } from "./changes";
import { migrate } from "./migrations";
import { DevicesRepository, type BoundDevice, type DeviceKind } from "./repositories/devices";
import { createRepositories, type Repositories } from "./repositories";
import { WIRE_LOG_SCHEMA } from "./repositories/wireLog";
import {
  classifyDatabaseError,
  type DatabaseHealth,
  probeDatabase,
  resetDatabase,
  type ResetResult,
} from "./reset";
import { type SerialDb, serialTransactions } from "./serial";
import type { Db, SqlParam, Statements } from "./types";

const NAME = "qcy.db";
const WIRE_NAME = "qcy-wire.db";
/** Longer than any write, so a slow sync reads as busy rather than cutting it off. */
const HOLD_MS = 5_000;
const CHECK_MS = 15_000;
const STEP_MS = 10_000;

/** The one handle, kept for the life of the process: see serial.ts. */
let handle: SerialDb | null = null;
let writer: SQLiteDatabase | null = null;
let reader: SQLiteDatabase | null = null;
let opened: Promise<Db> | null = null;
let resetting: Promise<ResetResult> | null = null;

/** What live queries listen to, see changes.ts. */
export const changes = new ChangeFeed({
  connect: (listener) => addDatabaseChangeListener((event) => listener(event.tableName)),
  writing: () => handle?.writing() ?? false,
});

function asDb(db: SQLiteDatabase): Db {
  const statements: Statements = {
    execAsync: (sql) => db.execAsync(sql),
    runAsync: (sql, params = []) => db.runAsync(sql, params),
    getAllAsync: <T>(sql: string, params: SqlParam[] = []) => db.getAllAsync<T>(sql, params),
    getFirstAsync: <T>(sql: string, params: SqlParam[] = []) => db.getFirstAsync<T>(sql, params),
  };
  return {
    ...statements,
    withTransactionAsync: (work) => db.withTransactionAsync(() => work(statements)),
  };
}

const closing = (db: SQLiteDatabase) => db.closeAsync().catch(() => undefined);

async function openWriter(): Promise<SQLiteDatabase> {
  const db = await openDatabaseAsync(NAME, { enableChangeListener: true });
  try {
    await db.execAsync("PRAGMA journal_mode = WAL");
    await migrate(asDb(db));
    return db;
  } catch (error) {
    // A retry opens the file again: this connection must not stay open behind it.
    await closing(db);
    throw error;
  }
}

/** Opened after the writer, which creates the file and leaves it in WAL mode. */
async function openReader(): Promise<SQLiteDatabase> {
  const db = await openDatabaseAsync(NAME, { useNewConnection: true });
  try {
    await db.execAsync("PRAGMA query_only = ON");
    return db;
  } catch (error) {
    await closing(db);
    throw error;
  }
}

async function connect() {
  const write = (writer ??= await openWriter());
  const read = (reader ??= await openReader());
  return { write: asDb(write), read: asDb(read) };
}

const createHandle = (connections: { write: Db; read: Db }) =>
  serialTransactions(connections.write, {
    read: connections.read,
    onSettled: () => changes.settled(),
  });

async function open(): Promise<Db> {
  const connections = await connect();
  if (handle) handle.release(connections);
  else handle = createHandle(connections);
  return handle;
}

export function getDb(): Promise<Db> {
  if (resetting) return resetting.then(getDb);
  opened ??= open().catch((error: unknown) => {
    opened = null;
    throw error;
  });
  return opened;
}

let repos: Promise<Repositories> | null = null;

export function getRepos(): Promise<Repositories> {
  repos ??= getDb()
    .then(createRepositories)
    .catch((error: unknown) => {
      repos = null;
      throw error;
    });
  return repos;
}

async function openWireDb(): Promise<Db> {
  const db = await openDatabaseAsync(WIRE_NAME);
  try {
    await db.execAsync("PRAGMA journal_mode = WAL");
    await db.execAsync(WIRE_LOG_SCHEMA);
    return serialTransactions(asDb(db));
  } catch (error) {
    await closing(db);
    throw error;
  }
}

let wire: Promise<Db> | null = null;

/** The wire log's own file, see repositories/wireLog.ts. */
export function getWireDb(): Promise<Db> {
  wire ??= openWireDb().catch((error: unknown) => {
    wire = null;
    throw error;
  });
  return wire;
}

/** Whether a reset could help. Decides only if the action is offered, and never runs one. */
export async function checkDatabase(): Promise<DatabaseHealth> {
  try {
    const db = await withTimeout(getDb(), CHECK_MS);
    return await probeDatabase(() =>
      withTimeout(db.getFirstAsync<{ quick_check: unknown }>("PRAGMA quick_check(1)"), CHECK_MS),
    );
  } catch (error) {
    return classifyDatabaseError(error);
  }
}

/** The open connection, or one just for this read when the open itself is what failed. */
async function readDevices(): Promise<BoundDevice[]> {
  if (writer) return new DevicesRepository(asDb(writer)).list();
  const db = await openDatabaseAsync(NAME);
  try {
    return await new DevicesRepository(asDb(db)).list();
  } finally {
    await db.closeAsync().catch(() => undefined);
  }
}

async function replaceFile(known: readonly BoundDevice[]): Promise<ResetResult> {
  // An open still running would hold the file, and could finish after it is gone.
  await opened?.catch(() => undefined);
  return resetDatabase(
    {
      // With no handle the open failed, so nothing can be running.
      hold: async () => (handle ? handle.hold(HOLD_MS) : true),
      readDevices: () => withTimeout(readDevices(), STEP_MS),
      // Both must go: Android refuses to delete a file with any connection open.
      close: async () => {
        if (reader) await withTimeout(reader.closeAsync(), STEP_MS);
        reader = null;
        if (writer) await withTimeout(writer.closeAsync(), STEP_MS);
        writer = null;
      },
      remove: () =>
        withTimeout(deleteDatabaseAsync(NAME), STEP_MS).catch((error: unknown) => {
          // Android refuses a file that is not there, and that is the state this wants.
          if (!/not found|does not exist/i.test(String(error))) throw error;
        }),
      reopen: async () => {
        opened = null;
        // A close that failed left the old connection in place, and it is still good to use.
        const connections = await connect();
        handle ??= createHandle(connections);
        handle.release(connections);
        opened = Promise.resolve(handle);
      },
      saveDevice: (device) => new DevicesRepository(asDb(writer!)).save(device),
      release: () => handle?.release(),
    },
    known,
  );
}

export type DatabaseReplaced = (kept: readonly DeviceKind[]) => void | Promise<void>;

const replacedListeners = new Set<DatabaseReplaced>();

/** For memory that mirrors the database: a replaced file leaves it holding what is gone. */
export function onDatabaseReplaced(listener: DatabaseReplaced): void {
  replacedListeners.add(listener);
}

/** Manual only, see reset.ts. Everything waiting on the database waits for this as well. */
export async function replaceDatabase(known: readonly BoundDevice[]): Promise<ResetResult> {
  resetting ??= replaceFile(known).finally(() => {
    resetting = null;
  });
  const result = await resetting;
  if (result.status === "done") {
    // After `resetting` clears: these read and write the new database.
    await Promise.allSettled([...replacedListeners].map(async (l) => l(result.kept)));
    changes.everything();
  }
  return result;
}

export * from "./repositories";
export type { Db } from "./types";
