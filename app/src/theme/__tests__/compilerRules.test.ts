/**
 * Reads the source. React Compiler skips a whole component, with no message, for any of the first
 * three. The other two are deprecated, and go in a library update.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "..", "..");

const sources = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"))
  .map((file) => {
    const full = join(SRC, file);
    return { path: relative(SRC, full), text: readFileSync(full, "utf8") };
  });

const components = sources.filter((f) => f.path.endsWith(".tsx"));

function offenders(files: typeof sources, pattern: RegExp): string[] {
  return files.filter((f) => pattern.test(f.text)).map((f) => f.path);
}

describe("everything can compile", () => {
  test("no finally in a component", () => {
    expect(offenders(components, /\bfinally\s*\{/)).toEqual([]);
  });

  test("no computed key destructured in a component", () => {
    expect(offenders(components, /\{\s*\[[^\]]+\]\s*:\s*\w+\s*,\s*\.\.\.\w+\s*\}\s*=/)).toEqual([]);
  });

  test("no react-hooks rule switched off", () => {
    expect(offenders(sources, /(?:eslint|oxlint)-disable[^\n]*react-hooks/)).toEqual([]);
  });
});

describe("current gesture and worklet APIs", () => {
  test("no Gesture builder", () => {
    expect(offenders(sources, /\bGesture\.[A-Z]/)).toEqual([]);
  });

  test("no runOnJS call", () => {
    expect(offenders(sources, /\brunOnJS\(/)).toEqual([]);
  });
});
