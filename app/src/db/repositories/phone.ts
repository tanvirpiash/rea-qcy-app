import type { Db } from "../types";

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
    await this.db.withTransactionAsync(async () => {
      // `WHERE 1`: live queries must hear about an emptied list, see HealthRepository.clearAll.
      await this.db.runAsync("DELETE FROM alarms WHERE 1");
      for (const a of alarms) {
        await this.db.runAsync(
          "INSERT INTO alarms (slot, hour, minute, cycle, enabled, name) VALUES (?, ?, ?, ?, ?, ?)",
          [a.index, a.hour, a.minute, a.cycle, a.enable ? 1 : 0, a.name ?? null],
        );
      }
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
    await this.db.withTransactionAsync(async () => {
      for (const a of apps) {
        await this.db.runAsync(
          "INSERT OR IGNORE INTO notification_apps (package, name, app_type, enabled, custom) VALUES (?, ?, ?, ?, 0)",
          [a.package, a.name, a.appType, a.enabled ? 1 : 0],
        );
      }
    });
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

export class QuickRepliesRepository {
  constructor(private readonly db: Db) {}

  list(): Promise<QuickReply[]> {
    return this.db.getAllAsync<QuickReply>(
      "SELECT id, text FROM quick_replies ORDER BY position, id",
    );
  }

  /** Fills the table on first use. */
  async seedIfEmpty(texts: readonly string[]): Promise<void> {
    const row = await this.db.getFirstAsync<{ n: number }>(
      "SELECT COUNT(*) AS n FROM quick_replies",
    );
    if (row?.n) return;
    await this.replaceAll([...texts]);
  }

  async replaceAll(texts: string[]): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync("DELETE FROM quick_replies WHERE 1");
      for (const [position, text] of texts.entries()) {
        await this.db.runAsync("INSERT INTO quick_replies (text, position) VALUES (?, ?)", [
          text,
          position,
        ]);
      }
    });
  }
}
