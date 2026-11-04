import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "@/lib/bytes";

import { KEY_EVENT, QCY } from "../constants";
import {
  ancSceneCommand,
  customEqBands,
  loadBundledPanel,
  parsePanel,
  resolveAncSelection,
  type PanelActionItem,
  type PanelSwitchItem,
} from "../panel";
import { decodeAnc, encodeAncComposite } from "../qcy";

const panel = loadBundledPanel();
const anc = panel.anc!;

describe("real panel: structure", () => {
  test("all layouts are recognised, in server order", () => {
    expect(panel.layouts.map((layout) => layout.type)).toEqual([
      1, 2, 9, 3, 8, 101, 103, 102, 1000, 4,
    ]);
    expect(panel.layouts.some((layout) => layout.kind === "unknown")).toBe(false);
    expect(panel.items.some((item) => item.kind === "unknown")).toBe(false);
  });

  test("firmware metadata", () => {
    expect(panel.firmwareVersion).toBe("2.0.5");
  });

  test("accepts a bare layouts object", () => {
    expect(parsePanel({ layouts: [{ type: 8, name: "x" }] }).balance?.name).toBe("x");
  });

  test("tolerates garbage", () => {
    expect(parsePanel(null).layouts).toEqual([]);
    expect(parsePanel({ layouts: [{ type: 999, name: "n" }] }).layouts[0]?.kind).toBe("unknown");
  });

  test("read list matches the vendor order", () => {
    expect(panel.readCmdIds).toEqual([23, 50, 29, 20, 31, 16, 9, 36]);
  });

  test("info strings stay raw", () => {
    expect(panel.keys?.info).toContain("<br/><font color=");
    expect(panel.eq?.info).toContain("<font color='#303030' size='15'>");
  });
});

describe("real panel: keys", () => {
  const keys = panel.keys!;

  test("character maps to the event ID", () => {
    const rows = [...keys.left.rows, ...keys.right.rows];
    expect(rows.map((row) => [row.side, row.gesture, row.event])).toEqual([
      ["left", "single", KEY_EVENT.leftSingle],
      ["left", "double", KEY_EVENT.leftDouble],
      ["left", "triple", KEY_EVENT.leftTriple],
      ["right", "single", KEY_EVENT.rightSingle],
      ["right", "double", KEY_EVENT.rightDouble],
      ["right", "triple", KEY_EVENT.rightTriple],
    ]);
  });

  test("functions, with 0x0B as ANC switching", () => {
    const row = keys.left.rows[0]!;
    expect(row.functions.map((f) => f.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 0x0b, 0]);
    expect(row.functions.find((f) => f.id === 0x0b)?.name).toBe("ANC switching");
  });

  test("defaults resolve from the function name", () => {
    expect(keys.left.rows[0]!.defaultFunctionId).toBe(0);
    expect(keys.left.rows[1]!.defaultFunctionId).toBe(1);
    expect(keys.left.rows[2]!.defaultFunctionId).toBe(4);
    expect(keys.right.rows[2]!.defaultFunctionId).toBe(3);
  });

  test("call label", () => {
    expect(keys.left.rows[1]!.callFunctionName).toBe("Answer/end call");
    expect(keys.left.rows[0]!.callFunctionName).toBeNull();
  });

  test("a panel's long_press row is read too", () => {
    const row = {
      name: "Long press",
      music: "Gaming mode",
      character: "00000009-0000-1000-8000-00805f9b34fb",
      list: [{ name: "Gaming mode", cmd: "07" }],
    };
    const parsed = parsePanel({ layouts: [{ type: 1, left: { long_press: row } }] }).keys!;
    expect(parsed.left.rows.map((r) => [r.gesture, r.event, r.defaultFunctionId])).toEqual([
      ["long", KEY_EVENT.leftLong, 7],
    ]);
  });
});

describe("real panel: EQ", () => {
  const eq = panel.eq!;

  test("selects typed 0x22 bands", () => {
    expect(eq.bandFormat).toBe("typed");
    expect(eq.bandCount).toBe(10);
    expect(eq.frequencies).toEqual([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
    expect(eq.volumeLevel).toBe(3);
  });

  test("mindb is a magnitude", () => {
    expect(eq.minDb).toBe(-8);
    expect(eq.maxDb).toBe(8);
  });

  test("presets", () => {
    expect(eq.presets.map((p) => [p.id, p.name, p.bands.length])).toEqual([
      [1, "Default", 7],
      [2, "Pop", 8],
      [3, "Heavy Bass", 7],
      [4, "Rock", 8],
      [5, "Soft", 8],
      [6, "Classic", 6],
    ]);
    expect(eq.presets.every((p) => p.masterGainDb === -6)).toBe(true);
    expect(eq.presets[0]!.bands[0]).toEqual({ frequencyHz: 20, gainDb: -3.5, q: 1.2, type: 2 });
  });

  test("custom bands use type 255 and clamp", () => {
    const bands = customEqBands(eq, [20, -20, 1, 0, 0, 0, 0, 0, 0, 0]);
    expect(bands.map((b) => b.gainDb).slice(0, 3)).toEqual([8, -8, 1]);
    expect(bands.every((b) => b.type === 255 && b.q === 0.7)).toBe(true);
  });

  test("custom bands need one gain per frequency", () => {
    expect(() => customEqBands(eq, [1, 2])).toThrow(RangeError);
  });
});

describe("real panel: ANC", () => {
  test("modes", () => {
    expect(anc.modes.map((m) => [m.key, m.name, m.viewType, m.defaultCmd])).toEqual([
      // Adaptive, not the server's Noisy level 2 (65794).
      ["noiseCanceling", "Noise canceling", 1, 66816],
      ["transparency", "Transparency", 3, 196868],
      ["normal", "Normal", 3, 131072],
    ]);
  });

  test("scenes decode to sub bytes", () => {
    expect(anc.modes[0]!.scenes.map((s) => [s.key, s.levels, s.startCmd])).toEqual([
      ["adaptive", 1, 66816],
      ["noisy", 3, 65792],
      ["commuting", 3, 66048],
      ["indoor", 3, 66304],
      ["antiWind", 1, 66560],
    ]);
  });

  test("every composite passes the > 255 branch and encodes", () => {
    const commands = anc.modes.flatMap((m) => [
      m.defaultCmd,
      ...m.scenes.flatMap((s) => [s.startCmd, s.endCmd]),
    ]);
    for (const command of commands) expect(() => encodeAncComposite(command)).not.toThrow();
    expect(hex(encodeAncComposite(anc.modes[1]!.defaultCmd))).toBe("17 03 03 01 04");
  });

  test("environmental adaptation only on noise canceling", () => {
    expect(anc.modes[0]!.envAdaptation).toEqual({
      name: "Environmental Adaptation",
      labels: ["", "Weak", "Medium", "Strong", ""],
    });
    expect(anc.modes[1]!.envAdaptation).toBeNull();
  });

  test("images", () => {
    expect(anc.modes[0]!.images.imgBlack).toContain("noise_reduction_on_black.png");
  });

  test("resolves a scene and level from a device report", () => {
    const selection = resolveAncSelection(anc, decodeAnc(fromHex("01 02 01"))!);
    expect(selection.mode?.key).toBe("noiseCanceling");
    expect(selection.scene?.key).toBe("commuting");
    expect(selection.level).toBe(1);
  });

  test("resolves plain modes", () => {
    const selection = resolveAncSelection(anc, decodeAnc(fromHex("02 00 00"))!);
    expect(selection.mode?.key).toBe("normal");
    expect(selection.scene).toBeNull();
    expect(selection.level).toBeNull();
  });

  test("a report outside every range falls back to the mode byte", () => {
    const selection = resolveAncSelection(anc, decodeAnc(fromHex("03 02 00"))!);
    expect(selection.mode?.key).toBe("transparency");
  });

  test("level bounds", () => {
    const noisy = anc.modes[0]!.scenes[1]!;
    expect(ancSceneCommand(noisy, 2)).toBe(65794);
    expect(() => ancSceneCommand(noisy, 3)).toThrow(RangeError);
    expect(() => ancSceneCommand(anc.modes[0]!.scenes[0]!, 1)).toThrow(RangeError);
  });
});

describe("real panel: settings rows", () => {
  test("find headset has map defaults and no command", () => {
    expect(panel.findHeadset).toMatchObject({ latitude: 23.345, longitude: 116.102 });
  });

  test("balance", () => {
    expect(panel.balance?.cmdId).toBe(QCY.Balance);
  });

  test("rename", () => {
    expect(panel.rename).toMatchObject({ cmdId: QCY.PairName, maxLength: 32 });
  });

  test("beep volume", () => {
    expect(panel.beepVolume?.cmdId).toBe(QCY.ToneVolume);
    expect(panel.beepVolume?.options.map((o) => o.value)).toEqual([3, 5, 8]);
  });

  test("timing power-off", () => {
    expect(panel.timingPowerOff).toMatchObject({ cmdId: QCY.PowerManager, repeat: 65000 });
  });

  test("disconnect and power off", () => {
    const layout = panel.disconnectPowerOff!;
    expect(layout.cmdId).toBe(QCY.Standby);
    expect(layout.options.map((o) => o.key)).toEqual(["0500", "0A00", "1E00", "3C00", "FFFF"]);
    expect(layout.options[4]?.name).toBe("Don‘t shut down");
  });

  test("the tone switch is ignored, and 0x19 is never read", () => {
    const parsed = parsePanel({
      layouts: [
        { type: 1001, name: "Tone Switch", cmdId: 25 },
        { type: 8, name: "Balance" },
      ],
    });
    expect(parsed.layouts.map((layout) => layout.type)).toEqual([8]);
    expect(parsed.readCmdIds).not.toContain(0x19);
    expect(panel.readCmdIds).not.toContain(0x19);
  });

  test("switches", () => {
    const switches = panel.items.filter((i): i is PanelSwitchItem => i.kind === "switch");
    expect(switches.map((s) => [s.title, s.itemType, s.cmdId])).toEqual([
      ["Sleeping Mode", 204, 16],
      ["Gaming mode", 206, 9],
      ["Dual Device Connection", 200, 36],
    ]);
    expect(switches[2]!.onCmd).toBe("240101");
    expect(switches[2]!.offCmd).toBe("240100");
    expect(switches[2]!.msg).toBe("Turning on will restart the earphone");
  });

  test("actions", () => {
    const actions = panel.items.filter((i): i is PanelActionItem => i.kind === "action");
    expect(actions.map((a) => [a.title, a.action])).toEqual([
      ["Reset to default", "restoreDefaults"],
      ["Delete pairing records", "clearPairing"],
      ["Reset to factory", "factoryReset"],
    ]);
    expect(actions.every((a) => a.inMoreSettings)).toBe(true);
  });

  test("firmware row keeps the panel manufacturer id", () => {
    expect(panel.otaType).toBe(2);
  });
});
