import type { SqlParam, Statements } from "../types";

/**
 * `runAsync` is three native calls, so a row at a time makes a first sync hold its transaction for
 * minutes. One statement carries many rows instead. 100 keeps the widest table under SQLite's
 * lowest bound-parameter limit.
 */
const ROWS_PER_STATEMENT = 100;

/** `head` ends before VALUES, `tail` is any ON CONFLICT clause. Rows apply in order. */
export async function insertMany(
  tx: Statements,
  head: string,
  rows: readonly SqlParam[][],
  tail = "",
): Promise<void> {
  if (rows.length === 0) return;
  const one = `(${rows[0]!.map(() => "?").join(", ")})`;
  for (let i = 0; i < rows.length; i += ROWS_PER_STATEMENT) {
    const chunk = rows.slice(i, i + ROWS_PER_STATEMENT);
    await tx.runAsync(`${head} VALUES ${chunk.map(() => one).join(", ")} ${tail}`, chunk.flat());
  }
}
