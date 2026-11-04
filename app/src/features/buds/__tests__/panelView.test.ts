import { describe, expect, test } from "bun:test";

import { parsePanel } from "@/protocols/buds/panel";
import captured from "../../../../../docs/re/captured/panel-32882.json";

import {
  ancStateOf,
  ancTabs,
  balanceLevels,
  buildPanelView,
  envAdaptationSubtitle,
  isAdaptiveComposite,
  powerTimerLabel,
} from "../panelView";
import { cleanInfoText, cleanKeyFunctionName, cleanOptionLabel } from "../text";

const panel = parsePanel(captured);

describe("real panel coverage", () => {
  const view = buildPanelView(panel);

  test("every row of the capture reaches the UI model", () => {
    expect(view.anc?.modes.length).toBe(3);
    expect(view.eq?.presets.map((p) => p.name)).toEqual([
      "Default",
      "Pop",
      "Heavy Bass",
      "Rock",
      "Soft",
      "Classic",
    ]);
    expect(view.keys?.left.rows.length).toBe(3);
    expect(view.keys?.right.rows.length).toBe(3);
    expect(view.find).not.toBeNull();
    expect(view.balance).not.toBeNull();
    expect(view.rename).not.toBeNull();
    expect(view.beepVolume?.options.map((o) => o.value)).toEqual([3, 5, 8]);
    expect(view.timingPowerOff).not.toBeNull();
    expect(view.disconnectPowerOff?.options.length).toBe(5);
    expect(view.switches.map((s) => s.title)).toEqual([
      "Sleeping Mode",
      "Gaming mode",
      "Dual Device Connection",
    ]);
    expect(view.actions.map((a) => a.title)).toEqual([
      "Reset to default",
      "Delete pairing records",
      "Reset to factory",
    ]);
    expect(view.firmware?.title).toBe("Firmware update");
    expect(view.unsupported).toEqual([]);
  });

  test("the tone switch in the panel is left out, and is not reported as unsupported", () => {
    expect(JSON.stringify(view)).not.toContain("Tone Switch");
    expect(view.unsupported).toEqual([]);
  });
});

describe("rows the buds lack do not appear", () => {
  test("an empty panel shows nothing", () => {
    const view = buildPanelView(parsePanel({ layouts: [] }));
    expect(view.anc ?? view.eq ?? view.keys ?? view.find ?? view.balance).toBeNull();
    expect(view.switches).toEqual([]);
    expect(view.actions).toEqual([]);
    expect(view.firmware).toBeNull();
  });

  test("an unknown layout is reported, not guessed at", () => {
    const view = buildPanelView(parsePanel({ layouts: [{ type: 113, name: "Pair" }] }));
    expect(view.unsupported).toEqual(["Pair"]);
  });
});

describe("ANC", () => {
  const anc = panel.anc!;
  test("tabs read Noise cancelling, Off, Transparency", () => {
    expect(ancTabs(anc).map((tab) => tab.label)).toEqual([
      "Noise cancelling",
      "Off",
      "Transparency",
    ]);
  });
  test("composite splits into the wire fields", () => {
    expect(ancStateOf(65794)).toEqual({ mode: 1, sub: 1, value: 2, composite: 65794 });
  });
  test("only the Adaptive scene counts as adaptive", () => {
    expect(isAdaptiveComposite(66816)).toBe(true);
    expect(isAdaptiveComposite(65794)).toBe(false);
    expect(isAdaptiveComposite(null)).toBe(false);
  });
  test("adaptation names only a level the switch could not have written", () => {
    const labels = ["", "Weak", "Medium", "Strong", ""];
    expect(envAdaptationSubtitle(labels, 2)).toBe("Now: Medium");
    expect(envAdaptationSubtitle(labels, 3)).toBe("Now: Strong");
    // 1 is what turning it on writes, so it is not a measurement.
    expect(envAdaptationSubtitle(labels, 1)).toBe("Strength follows your surroundings");
    expect(envAdaptationSubtitle(labels, 4)).toBe("Strength follows your surroundings");
    expect(envAdaptationSubtitle(labels, 0)).toBe("");
    expect(envAdaptationSubtitle(labels, null)).toBe("");
  });
});

describe("value text", () => {
  test("balance is full on both sides at the centre", () => {
    expect(balanceLevels(50)).toEqual({ left: 100, right: 100 });
    expect(balanceLevels(0)).toEqual({ left: 100, right: 0 });
    expect(balanceLevels(75)).toEqual({ left: 50, right: 100 });
  });
  test("power timer", () => {
    expect(powerTimerLabel(null)).toBe("");
    expect(powerTimerLabel({ powerMinutes: 0xffff, currentMinutes: 0 })).toBe("Off");
    expect(powerTimerLabel({ powerMinutes: 30, currentMinutes: 12 })).toBe("12 min left");
    expect(powerTimerLabel({ powerMinutes: 90, currentMinutes: 75 })).toBe("1 h 15 min left");
  });
});

describe("server text", () => {
  test("strips the panel's markup to clean text", () => {
    expect(cleanInfoText(panel.keys!.info)).toBe(
      "You may customize touch controls here.\nAudio mode: Custom touch function for music play, voice assistant and so on\nCall mode: Custom touch function for calling",
    );
    expect(cleanInfoText("a &amp; b<p>c</p>")).toBe("a & bc");
  });
  test("option labels", () => {
    expect(cleanOptionLabel("5Minute")).toBe("5 minutes");
    expect(cleanOptionLabel("1Minute")).toBe("1 minute");
    expect(cleanOptionLabel("Don‘t shut down")).toBe("Don't shut down");
    expect(cleanKeyFunctionName("Not work")).toBe("No action");
    expect(cleanKeyFunctionName("Play/pause")).toBe("Play/pause");
  });
});
