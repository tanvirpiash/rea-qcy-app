import type { StoredWireEntry, WireLogStore } from "../../ble/wireLog";
import type { Db } from "../types";
import { insertMany } from "./batch";

/** Its own file, with no change listener: BLE traffic must not reach the health live queries. */
export const WIRE_LOG_SCHEMA = `
  CREATE TABLE IF NOT EXISTS wire_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    device TEXT NOT NULL,
    direction TEXT NOT NULL,
    characteristic TEXT,
    data TEXT,
    note TEXT
  );
`;

export class WireLogRepository implements WireLogStore {
  constructor(private readonly db: Db) {}

  async append(entries: StoredWireEntry[], capacity: number): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      await insertMany(
        tx,
        "INSERT INTO wire_log (at, device, direction, characteristic, data, note)",
        entries.map((e) => [e.at, e.device, e.direction, e.characteristic, e.data, e.note]),
      );
      await tx.runAsync("DELETE FROM wire_log WHERE id <= (SELECT MAX(id) FROM wire_log) - ?", [
        capacity,
      ]);
    });
  }

  async read(limit: number): Promise<StoredWireEntry[]> {
    return this.db.getAllAsync<StoredWireEntry>(
      `SELECT at, device, direction, characteristic, data, note FROM (
         SELECT * FROM wire_log ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`,
      [limit],
    );
  }

  async clear(): Promise<void> {
    await this.db.runAsync("DELETE FROM wire_log");
  }
}
