/** Reads the source, so the rules in docs/design-system.md cannot quietly drift. */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { radius } from "../tokens";

const SRC = join(import.meta.dir, "..", "..");

function sources(...dirs: string[]): { path: string; text: string }[] {
  return dirs.flatMap((dir) =>
    readdirSync(join(SRC, dir), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"))
      .map((file) => {
        const full = join(SRC, dir, file);
        return { path: relative(SRC, full), text: readFileSync(full, "utf8") };
      }),
  );
}

const UI = sources("components", "features", "app");
const SCREENS = UI.filter((f) => !f.path.startsWith("components"));

const RADIUS = /radius\.(?:pill|card|inner)/.source;
const RADIUS_VALUE = new RegExp(`^(?:[^?]+\\? *)?${RADIUS}(?: *: *${RADIUS})?$`);

/** Passes a checked prop through to the style: `Radius` keeps it to the three tokens. */
const RADIUS_EXCEPTIONS: Record<string, string[]> = {
  "components/status.tsx": ["rounded"],
};

function radiusProblems(text: string, allowed: readonly string[] = []): string[] {
  const problems: string[] = [];
  for (const [, key, value] of text.matchAll(
    /\b(border(?:Top|Bottom|Start|End)?(?:Left|Right|Start|End)?Radius)\s*:\s*([^,}\n]+)/g,
  )) {
    const v = value!.trim();
    if (!RADIUS_VALUE.test(v) && !allowed.includes(v)) problems.push(`${key}: ${v}`);
  }
  for (const [match] of text.matchAll(/\brounded=\{\s*\d[^}]*\}/g)) problems.push(match);
  for (const [match] of text.matchAll(/radius\.control/g)) problems.push(match);
  return problems;
}

const rawColors = (text: string): string[] =>
  [...text.matchAll(/["'`]#[0-9a-fA-F]{3,8}\b|\brgba?\(|["'](?:white|black)["']/g)].map(
    (m) => m[0],
  );

const rawType = (text: string): string[] =>
  [...text.matchAll(/\b(?:fontSize|fontWeight|fontFamily|lineHeight)\s*[:=]\s*\{?\s*["'\d]/g)].map(
    (m) => m[0],
  );

/** Screens that draw over a live picture, where a theme colour would be wrong. */
const COLOR_EXCEPTIONS: Record<string, string> = {
  "features/watch/screens/WatchCamera.tsx": "Over the camera preview, the same in both themes",
  "features/watch/screens/PhotoFace.tsx": "The clock and dimming over a photo, as the watch draws",
};

function iconProblems(text: string): string[] {
  const named = [...text.matchAll(/import \{([^}]*)\} from "lucide-react-native"/g)]
    .flatMap(([, list]) => list!.split(","))
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith("type "))
    .map((name) => name.split(" as ").at(-1)!.trim());
  const dynamic = /\bicon: Icon\b|const Icon\b/.test(text) ? ["Icon"] : [];
  const problems: string[] = [];
  for (const name of [...named, ...dynamic]) {
    for (const [tag] of text.matchAll(new RegExp(`<${name}\\b[^>]*?/>`, "gs"))) {
      if (!tag.includes("strokeWidth={ICON_STROKE}")) problems.push(tag);
      if (/\bsize=\{\s*\d/.test(tag)) problems.push(tag);
    }
  }
  // Wraps a Lucide icon, so it has no stroke of its own to check.
  for (const [tag] of text.matchAll(/<WeatherIcon\b[^>]*?\bsize=\{\s*\d[^>]*?\/>/gs)) {
    problems.push(tag);
  }
  return problems;
}

const report = (
  files: { path: string; text: string }[],
  check: (f: { path: string; text: string }) => string[],
) => files.flatMap((file) => check(file).map((problem) => `${file.path}: ${problem}`));

describe("corner rule", () => {
  test("only three radii exist", () => {
    expect(Object.keys(radius).sort()).toEqual(["card", "inner", "pill"]);
  });

  test("the scan covers the app", () => {
    expect(UI.length).toBeGreaterThan(100);
    expect(UI.some((f) => f.path.endsWith("controls.tsx"))).toBe(true);
    expect(UI.some((f) => f.path.startsWith("app/"))).toBe(true);
  });

  test("every radius is a token", () => {
    expect(report(UI, (f) => radiusProblems(f.text, RADIUS_EXCEPTIONS[f.path]))).toEqual([]);
  });

  test("the scan catches what it is for", () => {
    for (const bad of [
      "borderRadius: 8,",
      "borderTopLeftRadius: 12,",
      "borderBottomRightRadius: 4 }",
      "borderRadius: size / 2,",
      "borderRadius: radius.inner + 4,",
      "borderRadius: radius.pill - space.xs,",
      "radius.control",
      "<Skeleton rounded={8} />",
    ]) {
      expect(radiusProblems(bad)).not.toEqual([]);
    }
    for (const good of [
      "borderRadius: radius.pill,",
      "borderTopLeftRadius: radius.card,",
      "borderRadius: round ? radius.pill : radius.inner,",
    ]) {
      expect(radiusProblems(good)).toEqual([]);
    }
  });
});

describe("colours, type and icons", () => {
  test("no raw colours outside the theme", () => {
    const scanned = SCREENS.filter((f) => !(f.path in COLOR_EXCEPTIONS));
    expect(report(scanned, (f) => rawColors(f.text))).toEqual([]);
  });

  test("no raw type outside Text variants", () => {
    expect(report(SCREENS, (f) => rawType(f.text))).toEqual([]);
  });

  test("every icon uses ICON_STROKE and a size from the scale", () => {
    expect(report(UI, (f) => iconProblems(f.text))).toEqual([]);
  });

  test("the scans catch what they are for", () => {
    expect(rawColors('color: "#FFFFFF"')).not.toEqual([]);
    expect(rawColors('backgroundColor: "rgba(0,0,0,0.5)"')).not.toEqual([]);
    expect(rawColors("color: colors.text")).toEqual([]);
    expect(rawType("fontSize: 12")).not.toEqual([]);
    expect(rawType("fontSize={10}")).not.toEqual([]);
    expect(rawType('fontFamily: "monospace"')).not.toEqual([]);
    expect(rawType("fontSize={typeScale.caption.fontSize}")).toEqual([]);
    const icons = 'import { Plus } from "lucide-react-native";\n';
    expect(iconProblems(`${icons}<Plus size={20} strokeWidth={ICON_STROKE} />`)).not.toEqual([]);
    expect(iconProblems(`${icons}<Plus size={iconSize.md} strokeWidth={1.75} />`)).not.toEqual([]);
    expect(iconProblems('<WeatherIcon kind="rain" size={22} />')).not.toEqual([]);
    expect(iconProblems(`${icons}<Plus size={iconSize.md} strokeWidth={ICON_STROKE} />`)).toEqual(
      [],
    );
  });
});
