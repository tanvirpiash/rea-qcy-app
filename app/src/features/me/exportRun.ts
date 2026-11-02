/**
 * Reads the database and saves files through the system folder picker. Own data only. The picker
 * opens before any real work, and rows are then read and appended a month at a time.
 */

import { Directory, type File } from "expo-file-system";

import { getRepos, type Repositories } from "@/db";
import { bmi } from "@/health";
import { useProfileStore } from "@/store/profile";

import {
  type ExportBundle,
  type ExportFormat,
  type ExportRow,
  type ExportTable,
  writeExport,
} from "./model/exportData";

const FIRST_DAY = "19700101";

/** What the chosen tables hold in the range. Reads no rows, so it stays quick at any size. */
export async function readBundle(
  tables: readonly ExportTable[],
  from: string | null,
  to: string,
): Promise<ExportBundle> {
  const r = await getRepos();
  const since = from ?? FIRST_DAY;
  const bundle: ExportBundle = { to, tables: {} };
  for (const table of tables) {
    bundle.tables[table] =
      table === "weight"
        ? await r.weight.extent(since, to)
        : await r.health.extent(table, since, to);
  }
  return bundle;
}

async function readPage(
  r: Repositories,
  table: ExportTable,
  from: string,
  to: string,
): Promise<object[]> {
  switch (table) {
    case "steps":
      return r.health.steps(from, to);
    case "heartRate":
      return r.health.heartRates(from, to);
    case "oxygen":
      return r.health.oxygen(from, to);
    case "stress":
      return r.health.stress(from, to);
    case "sleep":
      return r.health.sleep(from, to, { includeNaps: true });
    case "weight": {
      const { heightCm } = useProfileStore.getState();
      const rows = await r.weight.list(from, to);
      return rows.map((row) => ({
        ...row,
        bmi: Math.round(bmi(heightCm, row.weightKg) * 10) / 10,
      }));
    }
  }
}

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Rejects if the picker is dismissed. Returns how many files were written. A failed write leaves
 * no partial file behind that could pass for a whole export.
 */
export async function saveBundle(bundle: ExportBundle, format: ExportFormat): Promise<number> {
  const folder = await Directory.pickDirectoryAsync();
  const repos = await getRepos();
  const created: File[] = [];
  try {
    return await writeExport(bundle, format, new Date(), {
      create: (name, mime) => {
        const file = folder.createFile(name, mime);
        created.push(file);
        return { append: (text) => file.write(text, { append: true }) };
      },
      read: async (table, from, to) => (await readPage(repos, table, from, to)) as ExportRow[],
      pause: nextTurn,
    });
  } catch (error) {
    for (const file of created) {
      try {
        file.delete();
      } catch (cleanup) {
        console.warn("Could not remove a partial export", cleanup);
      }
    }
    throw error;
  }
}
