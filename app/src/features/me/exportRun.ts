/** Reads the database and saves files through the system folder picker. Own data only. */

import { Directory } from "expo-file-system";

import { getRepos } from "@/db";

import {
  type ExportBundle,
  exportFiles,
  type ExportFormat,
  type ExportTable,
} from "./model/exportData";

const FIRST_DAY = "19700101";

export async function readBundle(
  tables: readonly ExportTable[],
  from: string | null,
  to: string,
): Promise<ExportBundle> {
  const r = await getRepos();
  const since = from ?? FIRST_DAY;
  const bundle: ExportBundle = {};
  const rows = (list: object[]) => list as Record<string, unknown>[];
  for (const table of tables) {
    if (table === "steps") bundle.steps = rows(await r.health.steps(since, to));
    if (table === "heartRate") bundle.heartRate = rows(await r.health.heartRates(since, to));
    if (table === "oxygen") bundle.oxygen = rows(await r.health.oxygen(since, to));
    if (table === "stress") bundle.stress = rows(await r.health.stress(since, to));
    if (table === "sleep") {
      bundle.sleep = rows(await r.health.sleep(since, to, { includeNaps: true }));
    }
    if (table === "weight") bundle.weight = rows(await r.weight.list(since, to));
  }
  return bundle;
}

/** Rejects if the picker is dismissed. Returns how many files were written. */
export async function saveBundle(bundle: ExportBundle, format: ExportFormat): Promise<number> {
  const files = exportFiles(bundle, format, new Date());
  if (files.length === 0) return 0;
  const folder = await Directory.pickDirectoryAsync();
  for (const file of files) folder.createFile(file.name, file.mime).write(file.text);
  return files.length;
}
