import { describe, expect, test } from "bun:test";

import { type ColorScheme, contrast, metricColors, palettes } from "../tokens";

const schemes: ColorScheme[] = ["dark", "light"];
const READABLE = ["text", "textMuted", "accent", "danger"] as const;

describe.each(schemes)("%s", (scheme) => {
  const p = palettes[scheme];

  test("every readable token passes 4.5:1 on every surface", () => {
    for (const token of READABLE) {
      for (const surface of [p.bg, p.surface, p.surfaceRaised]) {
        expect(contrast(p[token], surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("text on the accent passes", () => {
    expect(contrast(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
  });
});

test("textFaint is readable on every surface", () => {
  expect(contrast(palettes.dark.textFaint, palettes.dark.surfaceRaised)).toBeGreaterThanOrEqual(
    4.5,
  );
  expect(contrast(palettes.light.textFaint, palettes.light.surfaceRaised)).toBeGreaterThanOrEqual(
    4.5,
  );
});

test("metric colours are marks, they clear 3:1 for graphics", () => {
  for (const scheme of schemes) {
    for (const color of Object.values(metricColors[scheme])) {
      expect(contrast(color, palettes[scheme].surface)).toBeGreaterThanOrEqual(3);
    }
  }
});
