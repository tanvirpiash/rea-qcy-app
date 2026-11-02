/**
 * The subset of the expo-sqlite async API the repositories use. Repositories depend on this, not
 * on expo-sqlite, so they run under `bun test` on bun:sqlite with the real SQL and migrations.
 */

export type SqlParam = string | number | null;

export interface Statements {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: SqlParam[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params?: SqlParam[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: SqlParam[]): Promise<T | null>;
}

export interface Db extends Statements {
  /** Everything inside goes through `tx`. The outer handle waits for this very transaction. */
  withTransactionAsync(work: (tx: Statements) => Promise<void>): Promise<void>;
}
