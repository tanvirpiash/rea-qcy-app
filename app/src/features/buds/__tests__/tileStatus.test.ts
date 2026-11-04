import { describe, expect, test } from "bun:test";

import type { PanelSwitchItem } from "@/protocols/buds/panel";
import { parsePanel } from "@/protocols/buds/panel";
import captured from "../../../../../docs/re/captured/panel-32882.json";

import { buildPanelView, IN_EAR_SWITCH, modeSwitches } from "../panelView";
import {
  eqStatus,
  firmwareStatus,
  keyFunctionName,
  modesStatus,
  optionLabel,
  powerStatus,
  touchStatus,
  visibleTiles,
} from "../tileStatus";

const view = buildPanelView(parsePanel(captured));
const switches = view.switches as PanelSwitchItem[];

describe("which tiles show", () => {
  test("the real panel fills all six", () => {
    expect(visibleTiles(view, switches)).toEqual({
      sound: true,
      touch: true,
      modes: true,
      find: true,
      power: true,
      device: true,
    });
  });

  test("an empty panel leaves only Device, which holds Remove from this app", () => {
    expect(visibleTiles(buildPanelView(parsePanel({ layouts: [] })), [])).toEqual({
      sound: false,
      touch: false,
      modes: false,
      find: false,
      power: false,
      device: true,
    });
  });

  test("one row is enough to keep a tile", () => {
    expect(visibleTiles({ ...view, eq: null, balance: null }, switches).sound).toBe(true);
    expect(visibleTiles({ ...view, timingPowerOff: null }, switches).power).toBe(true);
  });

  test("Modes follows its own list, in-ear detection included", () => {
    const none = { ...view, switches: [] };
    expect(visibleTiles(view, modeSwitches(view, null)).modes).toBe(true);
    expect(visibleTiles(none, modeSwitches(none, null)).modes).toBe(false);
    expect(visibleTiles(none, modeSwitches(none, false)).modes).toBe(true);
    expect(modeSwitches(none, false)).toEqual([IN_EAR_SWITCH]);
  });
});

describe("tile status", () => {
  const eq = view.eq!;

  test("EQ names the preset, a saved curve, or Custom", () => {
    const gains = [1, 2, 3];
    const saved = [{ id: "a", name: "Gym", gains }];
    expect(eqStatus(eq, { kind: "preset", id: eq.presets[1]!.id }, [])).toBe("Pop");
    expect(eqStatus(eq, { kind: "custom", gains }, saved)).toBe("Gym");
    expect(eqStatus(eq, { kind: "custom", gains: [0] }, saved)).toBe("Custom");
  });

  test("EQ is blank until it is known", () => {
    expect(eqStatus(eq, null, [])).toBe("");
    expect(eqStatus(null, { kind: "preset", id: 0 }, [])).toBe("");
  });

  test("touch uses the reported action, then the default", () => {
    const row = view.keys!.left.rows.find((r) => r.gesture === "double")!;
    const other = row.functions.find((fn) => fn.id !== row.defaultFunctionId)!;
    expect(keyFunctionName(row, other.id)).toBe(other.name);
    expect(keyFunctionName(row, null)).toBe(row.defaultFunctionName);
  });

  test("touch names a reported value the panel's way, and an unlisted one Default", () => {
    const row = view.keys!.left.rows.find((r) => r.gesture === "double")!;
    expect(keyFunctionName(row, 0)).toBe("No action");
    expect(keyFunctionName(row, 0x80)).toBe("Default");
  });

  test("touch says one action once, and when a bud is missing", () => {
    expect(touchStatus(["Next", "Next"], false)).toBe("Double: Next");
    expect(touchStatus(["Next", "Previous"], false)).toBe("Double: Next, Previous");
    expect(touchStatus(["Next", "Next"], true)).toBe("Needs both buds");
    expect(touchStatus(["", ""], false)).toBe("");
  });

  test("modes count what is on and never guess", () => {
    expect(modesStatus(switches, [false, false, false])).toBe("All off");
    expect(modesStatus(switches, [false, true, false])).toBe("Gaming mode on");
    expect(modesStatus(switches, [true, true, false])).toBe("2 on");
    expect(modesStatus(switches, [null, null, null])).toBe("");
    expect(modesStatus([], [])).toBe("");
  });

  test("power shows the timer, then standby", () => {
    expect(powerStatus("Off", "10 minutes")).toBe("Timer off");
    expect(powerStatus("12 min left", "10 minutes")).toBe("12 min left");
    expect(powerStatus("", "10 minutes")).toBe("10 minutes");
  });

  test("firmware hides a version the buds never gave", () => {
    expect(firmwareStatus("2.0.5")).toBe("Firmware V2.0.5");
    expect(firmwareStatus("")).toBe("");
    expect(firmwareStatus("0.0.0")).toBe("");
  });

  test("option labels match on the upper-case key", () => {
    const options = [{ key: "ab", name: "5Minute" }];
    expect(optionLabel(options, "AB")).toBe("5 minutes");
    expect(optionLabel(options, null)).toBe("");
    expect(optionLabel(undefined, "AB")).toBe("");
  });
});
