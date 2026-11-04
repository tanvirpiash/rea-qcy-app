/**
 * What the control centre shows, decided only by the typed panel. A section is null when the panel
 * has no such row, so nothing the buds lack can appear and nothing they support is dropped.
 */

import type {
  PanelActionItem,
  PanelAncLayout,
  PanelAncMode,
  PanelBalanceLayout,
  PanelBeepVolumeLayout,
  PanelEqLayout,
  PanelFindHeadsetLayout,
  PanelFirmwareItem,
  PanelHexMapLayout,
  PanelKeysLayout,
  PanelModel,
  PanelRenameLayout,
  PanelSwitchItem,
  PanelTimingPowerOffLayout,
} from "@/protocols/buds/panel";
import type { AncState } from "@/protocols/buds/qcy";

export interface BudsPanelView {
  anc: PanelAncLayout | null;
  eq: PanelEqLayout | null;
  keys: PanelKeysLayout | null;
  find: PanelFindHeadsetLayout | null;
  balance: PanelBalanceLayout | null;
  rename: PanelRenameLayout | null;
  beepVolume: PanelBeepVolumeLayout | null;
  timingPowerOff: PanelTimingPowerOffLayout | null;
  disconnectPowerOff: PanelHexMapLayout | null;
  switches: PanelSwitchItem[];
  actions: PanelActionItem[];
  firmware: PanelFirmwareItem | null;
  /** Rows a newer panel may add that this build cannot drive. */
  unsupported: string[];
}

export function buildPanelView(panel: PanelModel): BudsPanelView {
  const unsupported: string[] = [];
  for (const layout of panel.layouts) {
    if (layout.kind === "unknown") unsupported.push(layout.name || `layout ${layout.type}`);
  }
  const switches: PanelSwitchItem[] = [];
  const actions: PanelActionItem[] = [];
  for (const item of panel.items) {
    if (item.kind === "switch") switches.push(item);
    else if (item.kind === "action" && item.action) actions.push(item);
    else if (item.kind !== "firmware") unsupported.push(item.title || `item ${item.itemType}`);
  }
  return {
    anc: panel.anc && panel.anc.modes.length > 0 ? panel.anc : null,
    eq: panel.eq,
    keys: panel.keys,
    find: panel.findHeadset,
    balance: panel.balance,
    rename: panel.rename,
    beepVolume: panel.beepVolume,
    timingPowerOff: panel.timingPowerOff,
    disconnectPowerOff: panel.disconnectPowerOff,
    switches,
    actions,
    firmware: panel.items.find((item) => item.kind === "firmware") ?? null,
    unsupported,
  };
}

/** Panel switch type for in-ear detection (`SingleSwitchItemView`), and its QCY id `cmdid`. */
export const IN_EAR_ITEM_TYPE = 201;
export const IN_EAR_CMD_ID = 6;

/**
 * In-ear detection as the panel would list it. Panel 32882 has no such row, yet the buds may still
 * have the setting on the JL ADV path (attr 8), so this stands in for it once they prove it.
 */
export const IN_EAR_SWITCH: PanelSwitchItem = {
  kind: "switch",
  itemType: IN_EAR_ITEM_TYPE,
  inMoreSettings: false,
  title: "In-ear detection",
  msg: "",
  cmdId: IN_EAR_CMD_ID,
  character: "",
  onCmd: "",
  offCmd: "",
};

/**
 * The Modes page's switches: the panel's, then in-ear detection when the buds answered an ADV read
 * on this connection with a valid value (`inEar` not null). A panel's own in-ear row wins.
 */
export function modeSwitches(view: BudsPanelView, inEar: boolean | null): PanelSwitchItem[] {
  const listed = view.switches.some((item) => item.itemType === IN_EAR_ITEM_TYPE);
  return listed || inEar === null ? view.switches : [...view.switches, IN_EAR_SWITCH];
}

const MODE_ORDER: Record<string, number> = { noiseCanceling: 0, normal: 1, transparency: 2 };

export interface AncTab {
  id: string;
  label: string;
  mode: PanelAncMode;
}

/** Noise cancelling, Off, Transparency, then anything a newer panel adds, under its own name. */
export function ancTabs(anc: PanelAncLayout): AncTab[] {
  const rank = (mode: PanelAncMode) => (mode.key ? MODE_ORDER[mode.key]! : 99);
  const label = (mode: PanelAncMode) => {
    if (mode.key === "noiseCanceling") return "Noise cancelling";
    return mode.key === "normal" ? "Off" : mode.name;
  };
  return [...anc.modes]
    .sort((a, b) => rank(a) - rank(b))
    .map((mode, i) => ({ id: mode.key ?? `mode-${i}`, label: label(mode), mode }));
}

export function ancStateOf(composite: number): AncState {
  return {
    mode: (composite >> 16) & 0xff,
    sub: (composite >> 8) & 0xff,
    value: composite & 0xff,
    composite,
  };
}

const ADAPTIVE_SUB = 5;

/** The Adaptive scene takes a few seconds to measure the room. */
export const isAdaptiveComposite = (composite: number | null): boolean =>
  composite !== null &&
  ((composite >> 16) & 0xff) === 1 &&
  ((composite >> 8) & 0xff) === ADAPTIVE_SUB;

/**
 * Subtitle for environmental adaptation (0x32). Zero is off. Turning it on writes 1, the same value
 * as Weak, so 1 cannot tell a measured level from the switch itself: only 2 and up name one. The
 * panel's first and last labels are blank.
 */
export function envAdaptationSubtitle(labels: string[], value: number | null): string {
  if (value === null || value <= 0) return "";
  const measured = value >= 2 ? labels[value] : "";
  return measured ? `Now: ${measured}` : "Strength follows your surroundings";
}

/** Balance 0..100 to the two channel levels. 50 is centred, and that is 100 on both sides. */
export function balanceLevels(value: number): { left: number; right: number } {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  return {
    left: clamped <= 50 ? 100 : (100 - clamped) * 2,
    right: clamped >= 50 ? 100 : clamped * 2,
  };
}

export const POWER_TIMER_OFF = 0xffff;

/** Text for the timing power-off row. */
export function powerTimerLabel(
  power: { powerMinutes: number; currentMinutes: number } | null,
): string {
  if (!power) return "";
  if (power.powerMinutes === 0 || power.powerMinutes === POWER_TIMER_OFF) return "Off";
  const left = power.currentMinutes > 0 ? power.currentMinutes : power.powerMinutes;
  const hours = Math.floor(left / 60);
  const minutes = left % 60;
  return hours > 0 ? `${hours} h ${minutes} min left` : `${minutes} min left`;
}
