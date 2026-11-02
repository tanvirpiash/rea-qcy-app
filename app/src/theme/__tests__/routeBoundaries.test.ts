/** Reads the routes: a screen with no boundary of its own falls through to the root and loses the navigator. */

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const APP = join(import.meta.dir, "..", "..", "app");

const routes = readdirSync(APP, { recursive: true, encoding: "utf8" }).filter(
  (file) => file.endsWith(".tsx") && !/(^|\/)(_layout|\+not-found)\.tsx$/.test(file),
);

/** A layout's setting reaches every screen in it and in the layouts below it. */
function layoutCovers(route: string): boolean {
  const parts = dirname(route).split("/");
  for (let depth = parts.length; depth >= 0; depth--) {
    const layout = join(APP, ...parts.slice(0, depth), "_layout.tsx");
    if (existsSync(layout) && readFileSync(layout, "utf8").includes("screenErrorBoundary:")) {
      return true;
    }
  }
  return false;
}

describe("error boundaries", () => {
  test("there are routes to check", () => {
    expect(routes.length).toBeGreaterThan(30);
  });

  test("every screen has one, from a layout or its own export", () => {
    const missing = routes.filter(
      (route) =>
        !layoutCovers(route) &&
        !readFileSync(join(APP, route), "utf8").includes("export const ErrorBoundary"),
    );
    expect(missing).toEqual([]);
  });
});
