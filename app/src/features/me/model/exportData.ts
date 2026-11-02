/** Health data as files. Pure: the caller reads the database and writes the result. */

export type ExportFormat = "json" | "csv";

export type ExportTable = "steps" | "heartRate" | "oxygen" | "stress" | "sleep" | "weight";

export type ExportBundle = Partial<Record<ExportTable, Record<string, unknown>[]>>;

const escapeCell = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Columns are the union of keys in first-seen order, so optional fields still line up. */
export function toCsv(rows: Record<string, unknown>[]): string {
  const columns: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  }
  if (columns.length === 0) return "";
  const lines = rows.map((row) => columns.map((c) => escapeCell(row[c])).join(","));
  return [columns.join(","), ...lines].join("\n") + "\n";
}

export function toJson(bundle: ExportBundle, exportedAt: string): string {
  return JSON.stringify({ app: "qcy", version: 1, exportedAt, ...bundle }, null, 2);
}

export interface ExportFile {
  name: string;
  mime: string;
  text: string;
}

export const stamp = (date: Date): string => date.toISOString().replace(/[:.]/g, "-").slice(0, 19);

/** One JSON file, or one CSV per non-empty table. */
export function exportFiles(bundle: ExportBundle, format: ExportFormat, now: Date): ExportFile[] {
  const suffix = stamp(now);
  if (format === "json") {
    return [
      {
        name: `qcy-health-${suffix}.json`,
        mime: "application/json",
        text: toJson(bundle, now.toISOString()),
      },
    ];
  }
  return Object.entries(bundle).flatMap(([table, rows]) =>
    rows && rows.length > 0
      ? [{ name: `qcy-${table}-${suffix}.csv`, mime: "text/csv", text: toCsv(rows) }]
      : [],
  );
}

export const rowCount = (bundle: ExportBundle): number =>
  Object.values(bundle).reduce((sum, rows) => sum + (rows?.length ?? 0), 0);
