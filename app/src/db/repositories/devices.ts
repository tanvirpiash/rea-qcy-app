import type { Db } from "../types";

export type DeviceKind = "watch" | "buds";
export type SyncKind = "fitness" | "sleep" | "stress";

export interface BoundDevice {
  kind: DeviceKind;
  /** BLE address, what ble-plx connects to. */
  deviceId: string;
  modelId: number;
  name: string;
  productName: string;
  /** Buds only. */
  classicMac: string | null;
  otherMac: string | null;
  colorIndex: number | null;
  firmwareVersion: string | null;
  boundAt: number;
  lastConnectedAt: number | null;
  lastBattery: number | null;
}

interface Row {
  kind: DeviceKind;
  device_id: string;
  model_id: number;
  name: string;
  product_name: string;
  classic_mac: string | null;
  other_mac: string | null;
  color_index: number | null;
  firmware_version: string | null;
  bound_at: number;
  last_connected_at: number | null;
  last_battery: number | null;
}

const toDevice = (r: Row): BoundDevice => ({
  kind: r.kind,
  deviceId: r.device_id,
  modelId: r.model_id,
  name: r.name,
  productName: r.product_name,
  classicMac: r.classic_mac,
  otherMac: r.other_mac,
  colorIndex: r.color_index,
  firmwareVersion: r.firmware_version,
  boundAt: r.bound_at,
  lastConnectedAt: r.last_connected_at,
  lastBattery: r.last_battery,
});

const UPDATABLE = {
  name: "name",
  colorIndex: "color_index",
  firmwareVersion: "firmware_version",
  lastConnectedAt: "last_connected_at",
  lastBattery: "last_battery",
} as const;

export class DevicesRepository {
  constructor(private readonly db: Db) {}

  async list(): Promise<BoundDevice[]> {
    return (await this.db.getAllAsync<Row>("SELECT * FROM bound_devices ORDER BY kind DESC")).map(
      toDevice,
    );
  }

  async get(kind: DeviceKind): Promise<BoundDevice | null> {
    const row = await this.db.getFirstAsync<Row>("SELECT * FROM bound_devices WHERE kind = ?", [
      kind,
    ]);
    return row ? toDevice(row) : null;
  }

  /** One device per kind: binding again replaces the row. */
  async save(d: BoundDevice): Promise<void> {
    await this.db.runAsync(
      `INSERT OR REPLACE INTO bound_devices (kind, device_id, model_id, name, product_name,
         classic_mac, other_mac, color_index, firmware_version, bound_at, last_connected_at, last_battery)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.kind,
        d.deviceId,
        d.modelId,
        d.name,
        d.productName,
        d.classicMac,
        d.otherMac,
        d.colorIndex,
        d.firmwareVersion,
        d.boundAt,
        d.lastConnectedAt,
        d.lastBattery,
      ],
    );
  }

  /**
   * One statement, never read then save: a late battery report must not bring back a device that
   * was just removed, and two reports at once must not undo each other.
   */
  async update(
    kind: DeviceKind,
    changes: Partial<
      Pick<
        BoundDevice,
        "name" | "colorIndex" | "firmwareVersion" | "lastConnectedAt" | "lastBattery"
      >
    >,
  ): Promise<void> {
    const columns = { ...UPDATABLE };
    const fields = (Object.keys(columns) as (keyof typeof columns)[]).filter(
      (field) => changes[field] !== undefined,
    );
    if (fields.length === 0) return;
    await this.db.runAsync(
      `UPDATE bound_devices SET ${fields.map((f) => `${columns[f]} = ?`).join(", ")} WHERE kind = ?`,
      [...fields.map((f) => changes[f] ?? null), kind],
    );
  }

  async remove(kind: DeviceKind): Promise<void> {
    await this.db.runAsync("DELETE FROM bound_devices WHERE kind = ?", [kind]);
  }

  async cursors(): Promise<Record<SyncKind, number | null>> {
    const rows = await this.db.getAllAsync<{ kind: SyncKind; cursor: number }>(
      "SELECT * FROM sync_cursors",
    );
    const out: Record<SyncKind, number | null> = {
      fitness: null,
      sleep: null,
      stress: null,
    };
    for (const row of rows) out[row.kind] = row.cursor;
    return out;
  }

  async setCursor(kind: SyncKind, cursor: number): Promise<void> {
    await this.db.runAsync("INSERT OR REPLACE INTO sync_cursors (kind, cursor) VALUES (?, ?)", [
      kind,
      cursor,
    ]);
  }

  async clearCursors(): Promise<void> {
    await this.db.runAsync("DELETE FROM sync_cursors");
  }
}
