/** The app's WireLog, its SQLite store and file export. */

import { Directory } from "expo-file-system";

import { getWireDb, onDatabaseReplaced } from "../db";
import { WireLogRepository } from "../db/repositories/wireLog";
import { RingWireLog } from "./wireLog";

export const wireLog = new RingWireLog();

/** Again after a database reset: if the first open failed, the log has been in memory since. */
export const attachWireLogStore = (): Promise<void> =>
  getWireDb()
    .then((db) => wireLog.attachStore(new WireLogRepository(db)))
    .catch((error: unknown) => console.warn("Wire log stays in memory", error));

void attachWireLogStore();

// Reset app data promises the debug log goes too, and it has its own file.
onDatabaseReplaced(() => wireLog.clear());

const fileName = () => `qcy-wire-${new Date().toISOString().replace(/[:.]/g, "-")}.log`;

/** Android folder picker, then writes the log there. Rejects if the picker is dismissed. */
export async function exportWireLogToFolder(extra = ""): Promise<string> {
  const folder = await Directory.pickDirectoryAsync();
  const file = folder.createFile(fileName(), "text/plain");
  await file.write((await wireLog.exportText()) + extra);
  return file.uri;
}
