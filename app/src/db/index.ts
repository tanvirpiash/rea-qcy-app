/** Opens the database once. Everything goes through `getDb` or `getRepos`. */

import { deleteDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";

import { withTimeout } from "../lib/withTimeout";
import { migrate } from "./migrations";
import { DevicesRepository, type BoundDevice } from "./repositories/devices";
import { createRepositories, type Repositories } from "./repositories";
import {
  classifyDatabaseError,
  type DatabaseHealth,
  probeDatabase,
  resetDatabase,
  type ResetResult,
} from "./reset";
import { type SerialDb, serialTransactions } from "./serial";
import type { Db } from "./types";

const NAME = "qcy.db";
/** Longer than any write, so a slow sync reads as busy rather than cutting it off. */
const HOLD_MS = 5_000;
const CHECK_MS = 15_000;
const STEP_MS = 10_000;

/** The one handle, kept for the life of the process: see serial.ts. */
let handle: SerialDb | null = null;
let connection: SQLiteDatabase | null = null;
let opened: Promise<Db> | null = null;
let resetting: Promise<ResetResult> | null = null;

const asDb = (db: SQLiteDatabase) => db as unknown as Db;

async function connect(): Promise<SQLiteDatabase> {
  const db = await openDatabaseAsync(NAME, { enableChangeListener: true });
  try {
    await db.execAsync("PRAGMA journal_mode = WAL");
    await migrate(serialTransactions(asDb(db)));
    connection = db;
    return db;
  } catch (error) {
    // A retry opens the file again: this connection must not stay open behind it.
    await db.closeAsync().catch(() => undefined);
    throw error;
  }
}

async function open(): Promise<Db> {
  const db = await connect();
  if (handle) handle.release(asDb(db));
  else handle = serialTransactions(asDb(db));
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
  if (connection) return new DevicesRepository(asDb(connection)).list();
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
      close: async () => {
        const db = connection;
        if (!db) return;
        await withTimeout(db.closeAsync(), STEP_MS);
        connection = null;
      },
      remove: () =>
        withTimeout(deleteDatabaseAsync(NAME), STEP_MS).catch((error: unknown) => {
          // Android refuses a file that is not there, and that is the state this wants.
          if (!/not found|does not exist/i.test(String(error))) throw error;
        }),
      reopen: async () => {
        opened = null;
        // A close that failed left the old connection in place, and it is still good to use.
        const db = connection ?? (await connect());
        handle ??= serialTransactions(asDb(db));
        handle.release(asDb(db));
        opened = Promise.resolve(handle);
      },
      saveDevice: (device) => new DevicesRepository(asDb(connection!)).save(device),
      release: () => handle?.release(),
    },
    known,
  );
}

/** Manual only, see reset.ts. Everything waiting on the database waits for this as well. */
export function replaceDatabase(known: readonly BoundDevice[]): Promise<ResetResult> {
  resetting ??= replaceFile(known).finally(() => {
    resetting = null;
  });
  return resetting;
}

export * from "./repositories";
export type { Db } from "./types";
