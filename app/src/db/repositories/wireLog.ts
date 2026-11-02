import type { StoredWireEntry, WireLogStore } from "../../ble/wireLog";
import type { Db } from "../types";

export class WireLogRepository implements WireLogStore {
  constructor(private readonly db: Db) {}

  async append(entries: StoredWireEntry[], capacity: number): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      for (const e of entries) {
        await this.db.runAsync(
          "INSERT INTO wire_log (at, device, direction, characteristic, data, note) VALUES (?, ?, ?, ?, ?, ?)",
          [e.at, e.device, e.direction, e.characteristic, e.data, e.note],
        );
      }
      await this.db.runAsync(
        "DELETE FROM wire_log WHERE id <= (SELECT MAX(id) FROM wire_log) - ?",
        [capacity],
      );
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
