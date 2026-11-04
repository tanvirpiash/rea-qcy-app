/**
 * The one way screens change the buds. Each action shows its value at once through `useBudsValue`
 * and reconciles through ControlEngine, see controlEngine.ts for the soft-failure rule.
 */

import { create } from "zustand";

import { toast } from "@/components/overlays";
import { getDeviceManager } from "@/devices";
import { haptic } from "@/lib/haptics";
import { withTimeout } from "@/lib/withTimeout";
import {
  type BudsClient,
  BudsDisconnectedError,
  type BudsSnapshot,
  BudsTimeoutError,
  type RingWay,
} from "@/protocols/buds";
import type { PanelSwitchItem } from "@/protocols/buds/panel";
import { useBudsStore, useDeviceStore } from "@/store";

import { findBuds } from "../../../modules/qcy-native";

import { ControlEngine, type ControlCommand } from "./controlEngine";
import { eqSelectionFrom, type EqSelection } from "./eqMath";
import { FIND_SECONDS } from "./findDevice";
import { IN_EAR_CMD_ID } from "./panelView";
import { useBudsPrefs } from "./prefs";

const useOverlay = create<{ overlay: Readonly<Record<string, unknown>> }>(() => ({ overlay: {} }));

const engine = new ControlEngine({
  onChange: (overlay) => useOverlay.setState({ overlay }),
  onRefused: () => {
    haptic.warning();
    toast("The buds refused that change");
  },
  onUnresponsive: () => toast("The buds are slow to answer"),
});

useBudsStore.subscribe(() => engine.observe());
useDeviceStore.subscribe((state, previous) => {
  if (previous.buds.phase === "connected" && state.buds.phase !== "connected") engine.clear();
});

export const snapshot = (): BudsSnapshot | null => useBudsStore.getState().snapshot;

async function client(): Promise<BudsClient> {
  const buds = (await getDeviceManager()).buds;
  if (!buds) throw new BudsDisconnectedError("Buds not connected");
  return buds;
}

/** The value to show: pending intent first, then what the device last reported. */
export function useBudsValue<T>(key: string, read: (state: BudsSnapshot | null) => T): T {
  // `read` runs outside the store selector: it may build a new object, which zustand would loop on.
  const state = useBudsStore((store) => store.snapshot);
  const pending = useOverlay((store) => store.overlay[key]);
  return pending === undefined ? read(state) : (pending as T);
}

function submit<T>(
  command: Omit<ControlCommand<T>, "observe">,
  read: (s: BudsSnapshot) => unknown,
) {
  engine.submit({
    ...command,
    observe: () => {
      const state = snapshot();
      return state ? read(state) : null;
    },
  });
}

export const CONTROL = {
  anc: "anc",
  env: "env",
  eq: "eq",
  balance: "balance",
  name: "name",
  toneVolume: "toneVolume",
  standby: "standby",
  key: (event: number) => `key:${event}`,
  switch: (cmdId: number) => `switch:${cmdId}`,
} as const;

/** A drag sends at most this often, and only the latest curve. */
const EQ_MIN_GAP_MS = 250;

export function setAnc(composite: number): void {
  submit(
    {
      key: CONTROL.anc,
      value: composite,
      send: async () => (await client()).setAncCommand(composite),
      reconcile: async () => (await client()).readAnc(),
    },
    (s) => s.anc?.state.composite ?? null,
  );
}

export function setEnvAdaptation(on: boolean): void {
  submit(
    {
      key: CONTROL.env,
      value: on ? 1 : 0,
      send: async () => (await client()).setEnvAdaptation(on),
      reconcile: async () => (await client()).readEnvAdaptation(),
    },
    (s) => s.envAdaptation,
  );
}

export const readEqSelection = (
  state: BudsSnapshot | null,
  eq: Parameters<typeof eqSelectionFrom>[1],
): EqSelection | null => eqSelectionFrom(state?.eq ?? null, eq);

const eqObserved = (s: BudsSnapshot) =>
  s.eq ? [s.eq.index, s.eq.bands.map((band) => band.gainDb)] : null;

function submitEq(value: EqSelection, send: (buds: BudsClient) => Promise<unknown>): void {
  submit(
    {
      key: CONTROL.eq,
      value,
      send: async () => send(await client()),
      reconcile: async () => (await client()).readEq(),
      minGapMs: EQ_MIN_GAP_MS,
    },
    eqObserved,
  );
}

export const applyEqPreset = (id: number): void =>
  submitEq({ kind: "preset", id }, (buds) => buds.applyEqPreset(id));

/** A curve under the finger. Never confirmed and never saved: `applyCustomEq` does that on release. */
export function previewCustomEq(gains: number[]): void {
  submit(
    {
      key: CONTROL.eq,
      value: { kind: "custom", gains } satisfies EqSelection,
      send: async () => {
        await (await client()).previewCustomEq(gains).catch(() => undefined);
      },
      minGapMs: EQ_MIN_GAP_MS,
    },
    eqObserved,
  );
}

export function applyCustomEq(gains: number[]): void {
  useBudsPrefs.getState().setLastCustom(gains);
  submitEq({ kind: "custom", gains }, (buds) => buds.setCustomEq(gains));
}

export function setKeyFunction(event: number, functionId: number): void {
  submit(
    {
      key: CONTROL.key(event),
      value: functionId,
      send: async () => (await client()).setKeyFunction(event, functionId),
      reconcile: async () => (await client()).readKeyFunctions(),
    },
    (s) => s.keyFunctions.get(event) ?? null,
  );
}

export function setBalance(value: number): void {
  submit(
    {
      key: CONTROL.balance,
      value,
      send: async () => (await client()).setBalance(value),
      reconcile: async () => (await client()).readBalance(),
    },
    (s) => s.balance,
  );
}

/** Cmd ids whose state the snapshot carries, panel `cmdid` on switch rows. */
export const switchValue = (state: BudsSnapshot | null, cmdId: number): boolean | null => {
  if (cmdId === 9) return state?.gameMode ?? null;
  if (cmdId === 16) return state?.sleepMode ?? null;
  if (cmdId === 36) return state?.dualDevice ?? null;
  if (cmdId === IN_EAR_CMD_ID) return state?.inEar ?? null;
  return null;
};

/** `useBudsValue` over a list, which a hook cannot loop on. Null until the buds have reported it. */
export function useSwitchStates(items: readonly PanelSwitchItem[]): (boolean | null)[] {
  const state = useBudsStore((store) => store.snapshot);
  const overlay = useOverlay((store) => store.overlay);
  return items.map((item) => {
    const pending = overlay[CONTROL.switch(item.cmdId)];
    return pending === undefined ? switchValue(state, item.cmdId) : (pending as boolean);
  });
}

export function setSwitch(item: PanelSwitchItem, on: boolean): void {
  submit(
    {
      key: CONTROL.switch(item.cmdId),
      value: on,
      send: async () => (await client()).setPanelSwitch(item, on),
      reconcile: async () => {
        const buds = await client();
        if (item.cmdId === 9) await buds.readGameMode();
        else if (item.cmdId === 16) await buds.readSleepMode();
        else if (item.cmdId === 36) await buds.readDualDevice();
        else if (item.cmdId === IN_EAR_CMD_ID) await buds.readInEar();
      },
    },
    (s) => switchValue(s, item.cmdId),
  );
}

export function setToneVolume(value: number): void {
  submit(
    {
      key: CONTROL.toneVolume,
      value,
      send: async () => (await client()).setToneVolume(value),
      reconcile: async () => (await client()).readToneVolume(),
    },
    (s) => s.toneVolume,
  );
}

export function setStandby(key: string): void {
  submit(
    {
      key: CONTROL.standby,
      value: key.toUpperCase(),
      send: async () => (await client()).setDisconnectPowerOff(key),
      reconcile: async () => (await client()).readDisconnectPowerOff(),
    },
    (s) => s.standby?.key ?? null,
  );
}

export function renameBuds(name: string): void {
  submit(
    {
      key: CONTROL.name,
      value: name,
      send: async () => {
        await (await client()).rename(name);
        // Only once the buds took it: a refused rename must not stay on this phone.
        await (await getDeviceManager()).updateBudsDetails({ name });
      },
      reconcile: async () => (await client()).readName(),
    },
    (s) => s.name,
  );
}

/** Power timer and one-shot commands are not optimistic: the sheet reads the state back. */
export async function setPowerTimer(minutes: number | null): Promise<void> {
  const buds = await client();
  await (minutes === null ? buds.disablePowerOffTimer() : buds.setPowerOffTimer(minutes));
  await buds.readPowerManager();
}

export async function readPowerTimer(): Promise<void> {
  await (await client()).readPowerManager();
}

export async function powerOffNow(): Promise<void> {
  await (await client()).powerOffNow();
}

/** Pull to refresh waits on this, and a spinner must stop even if the buds never answer. */
export async function refreshBuds(): Promise<void> {
  await withTimeout(
    client().then((buds) => buds.refreshAll()),
    REFRESH_DEADLINE_MS,
  );
}

const AFTER_RESET_MS = 2500;
const REFRESH_DEADLINE_MS = 30_000;
const START_DEADLINE_MS = 20_000;
const noAnswer = () => new BudsTimeoutError("The buds did not answer");

/** Runs a panel action row. Reset keeps the link, so its values are read again afterwards. */
export async function runBudsAction(item: Parameters<BudsClient["runPanelAction"]>[0]) {
  const buds = await client();
  const result = await buds.runPanelAction(item);
  const action = typeof item === "string" ? item : item.action;
  if (action === "restoreDefaults") {
    setTimeout(() => void buds.refreshAll().catch(() => {}), AFTER_RESET_MS);
  }
  return result;
}

export async function readPairedPhones(): Promise<void> {
  await (await client()).readPairedPhones();
}

/** True when the tone is playing through the buds. False when they have no audio link. */
export function startFindTone(way: RingWay, addresses: string[]): Promise<boolean> {
  return withTimeout(
    findBuds.startTone(way, addresses, FIND_SECONDS * 1000),
    START_DEADLINE_MS,
    noAnswer,
  );
}

export function stopFindTone(): Promise<void> {
  return findBuds.stopTone();
}

/** Resolves only once the buds accepted. Never optimistic: a ring must not be faked. */
export async function startFindDevice(way: RingWay): Promise<void> {
  await withTimeout(
    client().then((buds) => buds.startFindDevice(way, FIND_SECONDS)),
    START_DEADLINE_MS,
    noAnswer,
  );
}

export async function stopFindDevice(): Promise<void> {
  await (await client()).stopFindDevice();
}

export async function setProductColor(colorIndex: number): Promise<void> {
  await (await getDeviceManager()).updateBudsDetails({ colorIndex });
}

export async function reconnectBuds(): Promise<void> {
  (await getDeviceManager()).reconnect("buds");
}
