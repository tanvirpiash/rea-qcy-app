import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { spaceArcFlags } from "./lucide";

const DRAWABLES = join(import.meta.dir, "../modules/qcy-native/android/src/main/res/drawable");
const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7 };

/** Counts numbers the way Android's PathParser does: arc flags get no special treatment. */
function badCommands(path: string): string[] {
  const bad: string[] = [];
  for (const [, command, args] of path.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const needed = ARGS[command!.toLowerCase()];
    if (!needed) continue;
    const count = args!.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g)?.length ?? 0;
    if (count % needed !== 0) bad.push(`${command}${args}`);
  }
  return bad;
}

test("joined arc flags are separated", () => {
  expect(spaceArcFlags("M1 1a1.5 1.5 0 00-2.474-1.561z")).toBe(
    "M1 1a1.5 1.5 0 0 0 -2.474 -1.561 z",
  );
  expect(badCommands("M1 1a1.5 1.5 0 00-2.474-1.561")).not.toEqual([]);
});

test("several arcs in one command, and flags joined to the next number", () => {
  expect(spaceArcFlags("a1 1 0 011 1 2 2 0 1 0 3 3")).toBe("a1 1 0 0 1 1 1 2 2 0 1 0 3 3 ");
});

test("an arc with missing values is refused, not written out", () => {
  expect(() => spaceArcFlags("a1 1 0 0 1 1")).toThrow();
});

test("every generated drawable is parseable by Android", () => {
  for (const file of readdirSync(DRAWABLES).filter((name) => name.endsWith(".xml"))) {
    const xml = readFileSync(join(DRAWABLES, file), "utf8");
    for (const [, path] of xml.matchAll(/android:pathData="([^"]+)"/g)) {
      expect({ file, bad: badCommands(path!) }).toEqual({ file, bad: [] });
    }
  }
});
