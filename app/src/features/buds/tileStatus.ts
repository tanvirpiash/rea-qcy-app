/**
 * The hub's tiles: which show, decided by the panel view, and the one line of live status on each.
 * An empty string means nothing is known yet, and the tile falls back to saying what it holds.
 */

import type { PanelEqLayout, PanelKeyRow, PanelSwitchItem } from "@/protocols/buds/panel";

import { matchSavedPreset, type EqSelection, type SavedEqPreset } from "./eqMath";
import type { BudsPanelView } from "./panelView";
import { cleanKeyFunctionName, cleanOptionLabel } from "./text";

/** Device is always on: its info, pairing help and Remove from this app do not come from the panel. */
export const visibleTiles = (view: BudsPanelView) => ({
  sound: view.eq !== null || view.balance !== null || view.beepVolume !== null,
  touch: view.keys !== null,
  modes: view.switches.length > 0,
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

/** The action a touch row has now, from the buds or else the panel's default. */
export function keyFunctionName(row: PanelKeyRow, reported: number | null | undefined): string {
  const id = reported ?? row.defaultFunctionId;
  const found = row.functions.find((fn) => fn.id === id);
  return cleanKeyFunctionName(found?.name ?? row.defaultFunctionName);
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
