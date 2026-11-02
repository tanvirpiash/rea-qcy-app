import type { Db, Statements } from "../types";
import { insertMany } from "./batch";

export interface AlarmRow {
  /** 1..5, the slot on the watch. */
  index: number;
  hour: number;
  minute: number;
  /** WEEK_CYCLE bits. */
  cycle: number;
  enable: boolean;
  name?: string;
}

export type ContactList = "favorite" | "emergency";

export interface ContactRow {
  id: number;
  list: ContactList;
  name: string;
  phone: string;
}

export interface NotificationApp {
  package: string;
  name: string;
  /** Message type sent to the watch (android-platform.md app list). */
  appType: number;
  enabled: boolean;
  custom: boolean;
}

export interface QuickReply {
  id: number;
  text: string;
}

export class AlarmsRepository {
  constructor(private readonly db: Db) {}

  async list(): Promise<AlarmRow[]> {
    const rows = await this.db.getAllAsync<{
      slot: number;
      hour: number;
      minute: number;
      cycle: number;
      enabled: number;
      name: string | null;
    }>("SELECT * FROM alarms ORDER BY slot");
    return rows.map((r) => ({
      index: r.slot,
      hour: r.hour,
      minute: r.minute,
      cycle: r.cycle,
      enable: r.enabled === 1,
      name: r.name ?? undefined,
    }));
  }

  /** Whole-list replace, matching the wire command. */
  async replaceAll(alarms: AlarmRow[]): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      // `WHERE 1`: live queries must hear about an emptied list, see HealthRepository.clearAll.
      await tx.runAsync("DELETE FROM alarms WHERE 1");
      await insertMany(
        tx,
        "INSERT INTO alarms (slot, hour, minute, cycle, enabled, name)",
        alarms.map((a) => [a.index, a.hour, a.minute, a.cycle, a.enable ? 1 : 0, a.name ?? null]),
      );
    });
  }
}

export class ContactsRepository {
  constructor(private readonly db: Db) {}

  list(list: ContactList): Promise<ContactRow[]> {
    return this.db.getAllAsync<ContactRow>(
      "SELECT id, list, name, phone FROM contacts WHERE list = ? ORDER BY position, id",
      [list],
    );
  }

  async add(list: ContactList, name: string, phone: string): Promise<void> {
    await this.db.runAsync("INSERT OR REPLACE INTO contacts (list, name, phone) VALUES (?, ?, ?)", [
      list,
      name,
      phone,
    ]);
  }

  /** All or none: a pick of several either lands whole or leaves the list as it was. */
  async addMany(list: ContactList, people: { name: string; phone: string }[]): Promise<void> {
    if (people.length === 0) return;
    await this.db.withTransactionAsync((tx) =>
      insertMany(
        tx,
        "INSERT OR REPLACE INTO contacts (list, name, phone)",
        people.map((p) => [list, p.name, p.phone]),
      ),
    );
  }

  /** Swaps a whole list in one step, so a failure never leaves it empty. */
  async replaceList(list: ContactList, people: { name: string; phone: string }[]): Promise<void> {
    await this.db.withTransactionAsync(async (tx) => {
      await tx.runAsync("DELETE FROM contacts WHERE list = ?", [list]);
      await insertMany(
        tx,
        "INSERT OR REPLACE INTO contacts (list, name, phone)",
        people.map((p) => [list, p.name, p.phone]),
      );
    });
  }

  async remove(id: number): Promise<void> {
    await this.db.runAsync("DELETE FROM contacts WHERE id = ?", [id]);
  }
}

export class NotificationAppsRepository {
  constructor(private readonly db: Db) {}

  async list(): Promise<NotificationApp[]> {
    const rows = await this.db.getAllAsync<{
      package: string;
      name: string;
      app_type: number;
      enabled: number;
      custom: number;
    }>("SELECT * FROM notification_apps ORDER BY custom, name");
    return rows.map((r) => ({
      package: r.package,
      name: r.name,
      appType: r.app_type,
      enabled: r.enabled === 1,
      custom: r.custom === 1,
    }));
  }

  /** Adds bundled rows, existing toggles are kept. */
  async seed(apps: Omit<NotificationApp, "custom">[]): Promise<void> {
    await this.db.withTransactionAsync((tx) =>
      insertMany(
        tx,
        "INSERT OR IGNORE INTO notification_apps (package, name, app_type, enabled, custom)",
        apps.map((a) => [a.package, a.name, a.appType, a.enabled ? 1 : 0, 0]),
      ),
    );
  }

  async setEnabled(pkg: string, enabled: boolean): Promise<void> {
    await this.db.runAsync("UPDATE notification_apps SET enabled = ? WHERE package = ?", [
      enabled ? 1 : 0,
      pkg,
    ]);
  }

  /** Custom apps go out as message type 4, `other`. */
  async addCustom(pkg: string, name: string): Promise<void> {
    await this.db.runAsync(
      "INSERT OR REPLACE INTO notification_apps (package, name, app_type, enabled, custom) VALUES (?, ?, 4, 1, 1)",
      [pkg, name],
    );
  }

  async remove(pkg: string): Promise<void> {
    await this.db.runAsync("DELETE FROM notification_apps WHERE package = ? AND custom = 1", [pkg]);
  }
}

const SEEDED_KEY = "seeded.quick_replies";

async function writeReplies(tx: Statements, texts: string[]) {
  await tx.runAsync("DELETE FROM quick_replies WHERE 1");
  await insertMany(
    tx,
    "INSERT INTO quick_replies (text, position)",
    texts.map((text, position) => [text, position]),
  );
}

export class QuickRepliesRepository {
  constructor(private readonly db: Db) {}

  list(): Promise<QuickReply[]> {
    return this.db.getAllAsync<QuickReply>(
      "SELECT id, text FROM quick_replies ORDER BY position, id",
    );
  }

  /** Fills the table once. A flag, not a row count: emptying the list is the user's choice. */
  async seedIfEmpty(texts: readonly string[], now = Date.now()): Promise<void> {
    const seeded = await this.db.getFirstAsync("SELECT 1 FROM settings WHERE key = ?", [
      SEEDED_KEY,
    ]);
    if (seeded) return;
    await this.db.withTransactionAsync(async (tx) => {
      await writeReplies(tx, [...texts]);
      await tx.runAsync(
        "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, 'true', ?)",
        [SEEDED_KEY, now],
      );
    });
  }

  async replaceAll(texts: string[]): Promise<void> {
    await this.db.withTransactionAsync((tx) => writeReplies(tx, texts));
  }
}
