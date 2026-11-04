import { expect, test } from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bumpPatch, bunAsNode } from "./build-apk";

test("bumps only the patch number", () => {
  expect(bumpPatch("1.0.0")).toBe("1.0.1");
  expect(bumpPatch("1.2.9")).toBe("1.2.10");
});

test("refuses a version it can't read", () => {
  expect(() => bumpPatch("1.0")).toThrow();
});

test("the build's node is Bun, with Node's argv and a Node version", () => {
  const dir = mkdtempSync(join(tmpdir(), "bun-node-"));
  const node = join(bunAsNode(dir), "node");
  const run = (...args: string[]) =>
    Bun.spawnSync([node, ...args])
      .stdout.toString()
      .trim();
  // Gradle's entry lookup passes the project root as the first argument after -e.
  expect(run("-e", "console.log(JSON.stringify(process.argv.slice(1)))", "root", "android")).toBe(
    '["root","android"]',
  );
  expect(run("--no-warnings", "--print", "typeof Bun")).toBe("object");
  expect(run("--version")).toMatch(/^v\d+\.\d+\.\d+/);
  rmSync(dir, { recursive: true });
});
