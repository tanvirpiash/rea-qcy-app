/** Db over bun:sqlite, so repository tests run the real SQL. */

import { Database } from "bun:sqlite";

import { migrate } from "../migrations";
import type { Db, SqlParam } from "../types";

export function createRawDb(path = ":memory:"): Db {
  const sqlite = new Database(path);
  return {
    execAsync: async (sql) => {
      sqlite.run(sql);
    },
    runAsync: async (sql, params = []) => sqlite.query(sql).run(...(params as SqlParam[])),
    getAllAsync: async <T>(sql: string, params: SqlParam[] = []) =>
      sqlite.query(sql).all(...params) as T[],
    getFirstAsync: async <T>(sql: string, params: SqlParam[] = []) =>
      (sqlite.query(sql).get(...params) as T | null) ?? null,
    withTransactionAsync: async (work) => {
      sqlite.run("BEGIN");
      try {
        await work();
        sqlite.run("COMMIT");
      } catch (error) {
        sqlite.run("ROLLBACK");
        throw error;
      }
    },
  };
}

export async function createTestDb(): Promise<Db> {
  const db = createRawDb();
  await migrate(db);
  return db;
}
