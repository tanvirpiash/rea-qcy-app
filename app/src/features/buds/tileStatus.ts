/**
 * The hub's tiles: which show, decided by the panel view, and the one line of live status on each.
 * An empty string means nothing is known yet, and the tile falls back to saying what it holds.
 */

import type { PanelEqLayout, PanelKeyRow, PanelSwitchItem } from "@/protocols/buds/panel";

import { matchSavedPreset, type EqSelection, type SavedEqPreset } from "./eqMath";
import type { BudsPanelView } from "./panelView";
import { cleanKeyFunctionName, cleanOptionLabel } from "./text";

/**
 * Device is always on: its info, pairing help and Remove from this app do not come from the panel.
 * `modes` is the Modes page's list, which can hold in-ear detection the panel does not name.
 */
export const visibleTiles = (view: BudsPanelView, modes: readonly PanelSwitchItem[]) => ({
  sound: view.eq !== null || view.balance !== null || view.beepVolume !== null,
  touch: view.keys !== null,
  modes: modes.length > 0,
  find: view.find !== null,
  power: view.timingPowerOff !== null || view.disconnectPowerOff !== null,
  device: true,
});

export function eqStatus(
  eq: Pick<PanelEqLayout, "presets"> | null,
  selection: EqSelection | null,
  saved: readonly SavedEqPreset[],
): string {
  if (!eq || !selection) return "";
  if (selection.kind === "custom") return matchSavedPreset(selection, saved)?.name ?? "Custom";
  return eq.presets.find((preset) => preset.id === selection.id)?.name ?? "";
}

/**
 * The action a touch row has now. A reported value is named the way the panel names it; one the
 * panel does not list is the buds' own setting, shown as Default rather than as a guess. With
 * nothing reported yet, the panel's default.
 */
export function keyFunctionName(row: PanelKeyRow, reported: number | null | undefined): string {
  if (reported != null) {
    const found = row.functions.find((fn) => fn.id === reported);
    return found ? cleanKeyFunctionName(found.name) : "Default";
  }
  const fallback = row.functions.find((fn) => fn.id === row.defaultFunctionId);
  return cleanKeyFunctionName(fallback?.name ?? row.defaultFunctionName);
}

/** Double touch is the one people change, so it speaks for the rest. */
export function touchStatus(names: readonly string[], missingBud: boolean): string {
  if (missingBud) return "Needs both buds";
  const distinct = [...new Set(names.filter((name) => name !== ""))];
  return distinct.length === 0 ? "" : `Double: ${distinct.join(", ")}`;
}

/** `states` runs in step with `items`. Modes the buds have not reported are not called off. */
export function modesStatus(
  items: readonly PanelSwitchItem[],
  states: readonly (boolean | null)[],
): string {
  if (states.every((state) => state === null)) return "";
  const on = items.filter((_, i) => states[i] === true);
  if (on.length === 0) return "All off";
  return on.length === 1 ? `${on[0]!.title} on` : `${on.length} on`;
}

/** Takes `powerTimerLabel`'s text. With no timer known, the standby setting is what is left. */
export function powerStatus(timer: string, standby: string): string {
  if (timer === "Off") return "Timer off";
  return timer || standby;
}

export const firmwareStatus = (version: string): string =>
  version === "" || version === "0.0.0" ? "" : `Firmware V${version}`;

/** The clean label of the panel option the buds report, matched the way the sheets match it. */
export function optionLabel(
  options: readonly { key: string; name: string }[] | undefined,
  key: string | null,
): string {
  const found = options?.find((option) => option.key.toUpperCase() === key);
  return found ? cleanOptionLabel(found.name) : "";
}
