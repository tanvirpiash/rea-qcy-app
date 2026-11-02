/**
 * Health data as files, a month of rows at a time. History never expires, so nothing here holds it
 * all at once. Pure: the caller supplies the database and the file.
 */

export type ExportFormat = "json" | "csv";

export type ExportTable = "steps" | "heartRate" | "oxygen" | "stress" | "sleep" | "weight";

export type ExportRow = Record<string, unknown>;

export interface TableExtent {
  count: number;
  /** First day with data, where reading starts. */
  first: string | null;
}

/** What an export will cover. The rows themselves are read as the file is written. */
export interface ExportBundle {
  /** Inclusive yyyyMMdd. */
  to: string;
  tables: Partial<Record<ExportTable, TableExtent>>;
}

const escapeCell = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** The union of keys in first-seen order, so optional fields still line up. */
function columnsOf(rows: ExportRow[]): string[] {
  const columns: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  }
  return columns;
}

const csvRows = (rows: ExportRow[], columns: string[]): string =>
  rows.map((row) => columns.map((c) => escapeCell(row[c])).join(",") + "\n").join("");

export function toCsv(rows: ExportRow[]): string {
  const columns = columnsOf(rows);
  if (columns.length === 0) return "";
  return `${columns.join(",")}\n${csvRows(rows, columns)}`;
}

export const stamp = (date: Date): string => date.toISOString().replace(/[:.]/g, "-").slice(0, 19);

export const rowCount = (bundle: ExportBundle): number =>
  Object.values(bundle.tables).reduce((sum, extent) => sum + (extent?.count ?? 0), 0);

/** Calendar months from `from` to `to`. Day 31 works for every month: these compare as text. */
export function monthPages(from: string, to: string): { from: string; to: string }[] {
  const pages: { from: string; to: string }[] = [];
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(4, 6));
  let start = from;
  while (start <= to) {
    const prefix = `${year}${String(month).padStart(2, "0")}`;
    const end = `${prefix}31`;
    pages.push({ from: start, to: end < to ? end : to });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    start = `${year}${String(month).padStart(2, "0")}01`;
  }
  return pages;
}

export interface ExportFile {
  append(text: string): Promise<void>;
}

export interface ExportIo {
  create(name: string, mime: string): ExportFile;
  read(table: ExportTable, from: string, to: string): Promise<ExportRow[]>;
  /** Between pages, so the UI gets to run. */
  pause(): Promise<void>;
}

async function eachPage(
  bundle: ExportBundle,
  table: ExportTable,
  io: ExportIo,
  visit: (rows: ExportRow[]) => Promise<void>,
): Promise<void> {
  const first = bundle.tables[table]?.first;
  if (!first) return;
  for (const page of monthPages(first, bundle.to)) {
    const rows = await io.read(table, page.from, page.to);
    if (rows.length > 0) await visit(rows);
    await io.pause();
  }
}

const tablesOf = (bundle: ExportBundle) => Object.keys(bundle.tables) as ExportTable[];

const jsonRow = (row: ExportRow): string =>
  `    ${JSON.stringify(row, null, 2).replaceAll("\n", "\n    ")}`;

/** The same text as `JSON.stringify` of everything with an indent of 2, written as it is read. */
async function writeJson(bundle: ExportBundle, now: Date, io: ExportIo): Promise<number> {
  const file = io.create(`qcy-health-${stamp(now)}.json`, "application/json");
  const exportedAt = JSON.stringify(now.toISOString());
  await file.append(`{\n  "app": "qcy",\n  "version": 1,\n  "exportedAt": ${exportedAt}`);
  for (const table of tablesOf(bundle)) {
    await file.append(`,\n  "${table}": [`);
    let empty = true;
    await eachPage(bundle, table, io, async (rows) => {
      await file.append(`${empty ? "\n" : ",\n"}${rows.map(jsonRow).join(",\n")}`);
      empty = false;
    });
    await file.append(empty ? "]" : "\n  ]");
  }
  await file.append("\n}");
  return 1;
}

/** One file per table that has rows. */
async function writeCsv(bundle: ExportBundle, now: Date, io: ExportIo): Promise<number> {
  const suffix = stamp(now);
  let files = 0;
  for (const table of tablesOf(bundle)) {
    if (!bundle.tables[table]?.count) continue;
    const file = io.create(`qcy-${table}-${suffix}.csv`, "text/csv");
    files += 1;
    let columns: string[] | null = null;
    await eachPage(bundle, table, io, async (rows) => {
      if (columns) await file.append(csvRows(rows, columns));
      else {
        columns = columnsOf(rows);
        await file.append(toCsv(rows));
      }
    });
  }
  return files;
}

/** Returns how many files were written. */
export const writeExport = (
  bundle: ExportBundle,
  format: ExportFormat,
  now: Date,
  io: ExportIo,
): Promise<number> => (format === "json" ? writeJson(bundle, now, io) : writeCsv(bundle, now, io));
