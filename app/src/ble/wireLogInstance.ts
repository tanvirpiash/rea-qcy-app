/** The app's WireLog, its SQLite store and file export. */

import { Directory, File, Paths } from "expo-file-system";

import { getDb } from "../db";
import { WireLogRepository } from "../db/repositories/wireLog";
import { RingWireLog } from "./wireLog";

export const wireLog = new RingWireLog();

/** Again after a database reset: if the first open failed, the log has been in memory since. */
export const attachWireLogStore = (): Promise<void> =>
  getDb()
    .then((db) => wireLog.attachStore(new WireLogRepository(db)))
    .catch((error: unknown) => console.warn("Wire log stays in memory", error));

void attachWireLogStore();

const fileName = () => `qcy-wire-${new Date().toISOString().replace(/[:.]/g, "-")}.log`;

/** Writes the whole log to the app cache and returns the file URI. */
export async function exportWireLogToCache(): Promise<string> {
  const file = new File(Paths.cache, fileName());
  file.create();
  file.write(await wireLog.exportText());
  return file.uri;
}

/** Android folder picker, then writes the log there. Rejects if the picker is dismissed. */
export async function exportWireLogToFolder(extra = ""): Promise<string> {
  const folder = await Directory.pickDirectoryAsync();
  const file = folder.createFile(fileName(), "text/plain");
  file.write((await wireLog.exportText()) + extra);
  return file.uri;
}
