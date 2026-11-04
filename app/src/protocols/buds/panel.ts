/**
 * Typed control panel model (section 7.3), parsed from the real capture panel-32882.json.
 * `info` strings are kept as raw HTML-ish text. Rendering them is up to the UI.
 */

import { fromHex } from "@/lib/bytes";

import {
  ANC_MODE_BYTE,
  ANC_SCENE_SUB,
  CUSTOM_EQ_BAND_TYPE,
  DEFAULT_EQ_BAND_TYPE,
  PAIR_NAME_MAX_LENGTH,
  QCY,
  type AncModeKey,
  type AncSceneKey,
} from "./constants";
import type { EqBand } from "./eq";
import panelJson from "./panel-32882.json";
import type { AncState } from "./qcy";

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function int(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

function float(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(text(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Comma list of numbers. Unparsable entries are skipped, like the vendor parser. */
function numberList(value: unknown): number[] {
  return text(value)
    .split(",")
    .map((part) => Number.parseFloat(part.trim()))
    .filter((n) => Number.isFinite(n));
}

export interface PanelImages {
  img: string;
  imgCheck: string;
  imgBlack: string;
  imgWhite: string;
}

function images(json: Json): PanelImages {
  return {
    img: text(json.img),
    imgCheck: text(json.imgcheck),
    imgBlack: text(json.img_black),
    imgWhite: text(json.img_white),
  };
}

/** `quad` has no panel field: the app adds it when the buds' key table carries the event. */
export type KeyGesture = "single" | "double" | "triple" | "quad" | "long";

export interface PanelKeyFunction {
  id: number;
  name: string;
}

export interface PanelKeyRow {
  side: "left" | "right";
  gesture: KeyGesture;
  name: string;
  /** QCY key event, derived from `character` like `EarphoneKey.getEventIDFromUUIDV1`. */
  event: number;
  /** Raw panel value. Not a GATT target on JL. */
  character: string;
  /** Default function, by name, from panel `music`. */
  defaultFunctionName: string;
  defaultFunctionId: number | null;
  /** Fixed in-call behaviour label, panel `voice`. Not configurable. */
  callFunctionName: string | null;
  functions: PanelKeyFunction[];
}

export interface PanelKeySide {
  image: string;
  rows: PanelKeyRow[];
}

export interface PanelKeysLayout {
  kind: "keys";
  type: 1;
  name: string;
  info: string;
  left: PanelKeySide;
  right: PanelKeySide;
}

export interface PanelEqPreset {
  id: number;
  name: string;
  masterGainDb: number;
  bands: EqBand[];
}

/** `typed` = cmd 0x22, `plain` = cmd 0x20, `legacy` = op 0x08 (section 5.8). */
export type EqBandFormat = "typed" | "plain" | "legacy";

export interface PanelEqLayout {
  kind: "eq";
  type: 2;
  name: string;
  info: string;
  bandFormat: EqBandFormat;
  bandCount: number;
  /** Negative lower limit. The panel stores a magnitude. */
  minDb: number;
  maxDb: number;
  baseDb: number;
  volumeLevel: number;
  character: string;
  frequencies: number[];
  qs: number[];
  /** Panel `iitType`. */
  bandTypes: number[];
  defaultGains: number[];
  presets: PanelEqPreset[];
}

export interface PanelAncScene {
  key: AncSceneKey | null;
  name: string;
  describe: string;
  startCmd: number;
  endCmd: number;
  /** Number of levels: `endCmd - startCmd + 1`. */
  levels: number;
  images: PanelImages;
}

export interface PanelEnvAdaptation {
  name: string;
  /** Index is the 0x32 read value. */
  labels: string[];
}

export interface PanelAncMode {
  key: AncModeKey | null;
  name: string;
  /** 1 scene pager, 2 level seek bar, 3 plain mode, 4 ruler. */
  viewType: number;
  startCmd: number;
  endCmd: number;
  defaultCmd: number;
  images: PanelImages;
  scenes: PanelAncScene[];
  envAdaptation: PanelEnvAdaptation | null;
}

export interface PanelAncLayout {
  kind: "anc";
  type: 9;
  name: string;
  info: string;
  modes: PanelAncMode[];
}

export interface PanelFindHeadsetLayout {
  kind: "findHeadset";
  type: 3;
  name: string;
  info: string;
  /** Default map position, not the device's location. */
  latitude: number;
  longitude: number;
}

export interface PanelBalanceLayout {
  kind: "balance";
  type: 8;
  name: string;
  info: string;
  cmdId: number;
}

export interface PanelRenameLayout {
  kind: "rename";
  type: 101;
  name: string;
  msg: string;
  cmdId: number;
  maxLength: number;
}

export interface PanelOption {
  name: string;
  /** Wire value. */
  value: number;
}

export interface PanelBeepVolumeLayout {
  kind: "beepVolume";
  type: 103;
  name: string;
  cmdId: number;
  options: PanelOption[];
}

export interface PanelTimingPowerOffLayout {
  kind: "timingPowerOff";
  type: 102;
  name: string;
  msg: string;
  cmdId: number;
  /** Panel `repeat`. No reader in the vendor code. */
  repeat: number;
}

export interface PanelHexOption {
  name: string;
  /** Hex as in the panel, sent as bytes after `[cmdId][len]`. */
  key: string;
}

/** Type 1000: "Disconnect and power off". */
export interface PanelHexMapLayout {
  kind: "hexMap";
  type: 1000;
  name: string;
  cmdId: number;
  icon: string;
  options: PanelHexOption[];
}

export interface PanelSwitchItem {
  kind: "switch";
  itemType: number;
  /** Vendor puts `jump: 1` rows on the "more settings" page. */
  inMoreSettings: boolean;
  title: string;
  msg: string;
  cmdId: number;
  character: string;
  /** Raw `sub_items[].cmd`. Ignored for types 201, 204, 206. */
  onCmd: string;
  offCmd: string;
}

export interface PanelFirmwareItem {
  kind: "firmware";
  itemType: 1;
  inMoreSettings: boolean;
  title: string;
  manufacturers: number;
}

export type PanelActionName = "restoreDefaults" | "clearPairing" | "factoryReset";

export interface PanelActionItem {
  kind: "action";
  itemType: number;
  inMoreSettings: boolean;
  title: string;
  msg: string;
  cmd: string;
  character: string;
  action: PanelActionName | null;
}

export interface PanelUnknownItem {
  kind: "unknown";
  itemType: number;
  title: string;
  raw: Json;
}

export type PanelItem = PanelSwitchItem | PanelFirmwareItem | PanelActionItem | PanelUnknownItem;

export interface PanelItemsLayout {
  kind: "items";
  type: 4;
  items: PanelItem[];
}

export interface PanelUnknownLayout {
  kind: "unknown";
  type: number;
  name: string;
  raw: Json;
}

export type PanelLayout =
  | PanelKeysLayout
  | PanelEqLayout
  | PanelAncLayout
  | PanelFindHeadsetLayout
  | PanelBalanceLayout
  | PanelRenameLayout
  | PanelBeepVolumeLayout
  | PanelTimingPowerOffLayout
  | PanelHexMapLayout
  | PanelItemsLayout
  | PanelUnknownLayout;

export interface PanelModel {
  firmwareVersion: string;
  /** In server order. This is the order the vendor UI uses. */
  layouts: PanelLayout[];
  keys: PanelKeysLayout | null;
  eq: PanelEqLayout | null;
  anc: PanelAncLayout | null;
  findHeadset: PanelFindHeadsetLayout | null;
  balance: PanelBalanceLayout | null;
  rename: PanelRenameLayout | null;
  beepVolume: PanelBeepVolumeLayout | null;
  timingPowerOff: PanelTimingPowerOffLayout | null;
  disconnectPowerOff: PanelHexMapLayout | null;
  items: PanelItem[];
  /** Same IDs and order as `readCmdIndexList`. Read after connecting. */
  readCmdIds: number[];
  otaType: number | null;
}

/** `EarphoneKey.getEventIDFromUUIDV1`: first 8 hex digits of `character` to event ID. */
const KEY_EVENT_BY_CHARACTER: Record<string, number> = {
  "00000001": 1,
  "00000002": 2,
  "00000003": 3,
  "00000004": 4,
  "00000005": 5,
  "00000006": 6,
  "00000007": 7,
  "00000008": 8,
  "00000009": 9,
  "0000000a": 10,
};

function parseKeyFunctions(list: unknown): PanelKeyFunction[] {
  return objects(list).map((entry) => ({
    id: fromHex(text(entry.cmd))[0] ?? 0,
    name: text(entry.name),
  }));
}

function parseKeyRow(side: "left" | "right", gesture: KeyGesture, json: Json): PanelKeyRow {
  const character = text(json.character);
  const functions = parseKeyFunctions(json.list);
  const defaultFunctionName = text(json.music);
  return {
    side,
    gesture,
    name: text(json.name),
    event: KEY_EVENT_BY_CHARACTER[character.slice(0, 8).toLowerCase()] ?? 0,
    character,
    defaultFunctionName,
    defaultFunctionId: functions.find((f) => f.name === defaultFunctionName)?.id ?? null,
    callFunctionName: optText(json.voice),
    functions,
  };
}

function parseKeySide(side: "left" | "right", json: unknown): PanelKeySide {
  const source = isObject(json) ? json : {};
  const gestures: [KeyGesture, unknown][] = [
    ["single", source.single_click],
    ["double", source.double_click],
    ["triple", source.three_click],
    ["long", source.long_press],
  ];
  return {
    image: text(source.image),
    rows: gestures.flatMap(([gesture, row]) =>
      isObject(row) ? [parseKeyRow(side, gesture, row)] : [],
    ),
  };
}

function parseEqPreset(json: Json, index: number): PanelEqPreset {
  const frequencies = numberList(json.freq);
  const gains = numberList(json.eqs);
  const qs = numberList(json.q);
  const types = numberList(json.iitType);
  const count = Math.min(frequencies.length, gains.length, qs.length);
  return {
    id: int(json.id, index + 1),
    name: text(json.name),
    masterGainDb: float(json.mastergain),
    bands: Array.from({ length: count }, (_, i) => ({
      frequencyHz: frequencies[i]!,
      gainDb: gains[i]!,
      q: qs[i]!,
      type: types[i] ?? DEFAULT_EQ_BAND_TYPE,
    })),
  };
}

function parseEq(json: Json): PanelEqLayout {
  const frequencies = numberList(json.freq);
  const qs = numberList(json.q);
  const bandTypes = numberList(json.iitType);
  let bandFormat: EqBandFormat = "legacy";
  if (frequencies.length > 0 && qs.length > 0) {
    bandFormat = bandTypes.length > 0 ? "typed" : "plain";
  }
  return {
    kind: "eq",
    type: 2,
    name: text(json.name),
    info: text(json.info),
    bandFormat,
    bandCount: int(json.count, frequencies.length),
    minDb: -Math.abs(int(json.mindb)),
    maxDb: Math.abs(int(json.maxdb)),
    baseDb: int(json.basedb),
    volumeLevel: float(json.volumelevel),
    character: text(json.character),
    frequencies,
    qs,
    bandTypes,
    defaultGains: numberList(json.eqs),
    presets: objects(json.sys_eq).map(parseEqPreset),
  };
}

function sceneKey(startCmd: number): AncSceneKey | null {
  const sub = (startCmd >> 8) & 0xff;
  const entry = Object.entries(ANC_SCENE_SUB).find(([, value]) => value === sub);
  return entry ? (entry[0] as AncSceneKey) : null;
}

function modeKey(startCmd: number): AncModeKey | null {
  const mode = (startCmd >> 16) & 0xff;
  const entry = Object.entries(ANC_MODE_BYTE).find(([, value]) => value === mode);
  return entry ? (entry[0] as AncModeKey) : null;
}

function parseAncScene(json: Json): PanelAncScene {
  const startCmd = int(json.startcmdid);
  const endCmd = int(json.endcmdid, startCmd);
  return {
    key: sceneKey(startCmd),
    name: text(json.name),
    describe: text(json.describe),
    startCmd,
    endCmd,
    levels: endCmd - startCmd + 1,
    images: images(json),
  };
}

function parseAncMode(json: Json): PanelAncMode {
  const startCmd = int(json.startcmdid);
  const labels = Array.isArray(json.envAdaptation) ? json.envAdaptation.map(text) : null;
  const scenes = objects(json.items).map(parseAncScene);
  // The server starts noise cancelling on Noisy level 2, a poor fit for most rooms. Adaptive suits
  // any of them, so a mode that offers it switches on with it.
  const adaptive = scenes.find((scene) => scene.key === "adaptive");
  return {
    key: modeKey(startCmd),
    name: text(json.name),
    viewType: int(json.viewtype),
    startCmd,
    endCmd: int(json.endcmdid, startCmd),
    defaultCmd: adaptive?.startCmd ?? int(json.defaultcmd, startCmd),
    images: images(json),
    scenes,
    envAdaptation: labels ? { name: text(json.envName), labels } : null,
  };
}

function parseSwitch(json: Json, itemType: number): PanelSwitchItem {
  const subItems = objects(json.sub_items);
  return {
    kind: "switch",
    itemType,
    inMoreSettings: int(json.jump) === 1,
    title: text(json.title),
    msg: text(json.msg),
    cmdId: int(json.cmdid),
    character: text(json.character),
    onCmd: text(subItems.find((s) => s.boolVal === true)?.cmd),
    offCmd: text(subItems.find((s) => s.boolVal === false)?.cmd),
  };
}

function actionName(cmd: string): PanelActionName | null {
  const value = cmd ? fromHex(cmd)[0] : undefined;
  if (value === QCY.ResetDefault) return "restoreDefaults";
  if (value === QCY.ClearPairing) return "clearPairing";
  if (value === QCY.FactoryReset) return "factoryReset";
  return null;
}

function parseItem(json: Json): PanelItem {
  const itemType = int(json.type);
  if (itemType === 1) {
    const manufacturers = int(json.manufacturers);
    return {
      kind: "firmware",
      itemType: 1,
      inMoreSettings: int(json.jump) === 1,
      title: text(json.title),
      manufacturers,
    };
  }
  if (itemType >= 200 && itemType < 300) return parseSwitch(json, itemType);
  if (typeof json.cmd === "string") {
    return {
      kind: "action",
      itemType,
      inMoreSettings: int(json.jump) === 1,
      title: text(json.title),
      msg: text(json.msg),
      cmd: json.cmd,
      character: text(json.character),
      action: actionName(json.cmd),
    };
  }
  return { kind: "unknown", itemType, title: text(json.title), raw: json };
}

function parseLayout(json: Json): PanelLayout {
  const type = int(json.type);
  const name = text(json.name);
  const info = text(json.info);
  const cmdId = int(json.cmdid);
  switch (type) {
    case 1:
      return {
        kind: "keys",
        type,
        name,
        info,
        left: parseKeySide("left", json.left),
        right: parseKeySide("right", json.right),
      };
    case 2:
      return parseEq(json);
    case 3:
      return {
        kind: "findHeadset",
        type,
        name,
        info,
        latitude: float(json.latitude),
        longitude: float(json.longitude),
      };
    case 4:
      return { kind: "items", type, items: objects(json.items).map(parseItem) };
    case 8:
      return { kind: "balance", type, name, info, cmdId: QCY.Balance };
    case 9:
      return { kind: "anc", type, name, info, modes: objects(json.modes).map(parseAncMode) };
    case 101:
      return {
        kind: "rename",
        type,
        name,
        msg: text(json.msg),
        cmdId: QCY.PairName,
        maxLength: int(json.maxLength, PAIR_NAME_MAX_LENGTH),
      };
    case 102:
      return {
        kind: "timingPowerOff",
        type,
        name,
        msg: text(json.msg),
        cmdId,
        repeat: int(json.repeat),
      };
    case 103:
      return {
        kind: "beepVolume",
        type,
        name,
        cmdId,
        options: Object.entries(isObject(json.itemName) ? json.itemName : {}).map(
          ([value, label]) => ({ name: text(label), value: Number.parseInt(value, 10) }),
        ),
      };
    case 1000:
      return {
        kind: "hexMap",
        type,
        name,
        cmdId,
        icon: text(json.icon),
        options: Object.entries(isObject(json.itemName) ? json.itemName : {}).map(
          ([key, label]) => ({ name: text(label), key }),
        ),
      };
    default:
      return { kind: "unknown", type, name, raw: json };
  }
}

function buildReadCmdIds(layouts: PanelLayout[]): number[] {
  const ids: number[] = [];
  for (const layout of layouts) {
    switch (layout.kind) {
      case "anc":
        ids.push(QCY.Anc);
        for (const mode of layout.modes) if (mode.envAdaptation) ids.push(QCY.EnvAdaptation);
        break;
      case "beepVolume":
      case "timingPowerOff":
      case "hexMap":
        ids.push(layout.cmdId);
        break;
      case "items":
        for (const item of layout.items) {
          if (item.kind === "switch" && item.cmdId > 0 && !ids.includes(item.cmdId)) {
            ids.push(item.cmdId);
          }
        }
        break;
      default:
        break;
    }
  }
  return ids;
}

function firstOfKind<K extends PanelLayout["kind"]>(
  layouts: PanelLayout[],
  kind: K,
): Extract<PanelLayout, { kind: K }> | null {
  const found = layouts.find((layout) => layout.kind === kind);
  return (found as Extract<PanelLayout, { kind: K }> | undefined) ?? null;
}

/**
 * Rows the server sends that this app leaves out on purpose, so they are not "unsupported" either.
 * 1001 is the buds' voice language: the app is English only and the buds stay on English.
 */
const IGNORED_LAYOUTS: ReadonlySet<number> = new Set([1001]);

/** Accepts the full server response or a bare `{ layouts }` object. */
export function parsePanel(json: unknown): PanelModel {
  const root = isObject(json) ? json : {};
  const data = isObject(root.data) ? root.data : root;
  const panel = isObject(data.controlPanel) ? data.controlPanel : data;
  const layouts = objects(panel.layouts)
    .filter((layout) => !IGNORED_LAYOUTS.has(int(layout.type)))
    .map(parseLayout);
  const items = layouts.flatMap((layout) => (layout.kind === "items" ? layout.items : []));
  const firmware = items.find((item) => item.kind === "firmware");
  return {
    firmwareVersion: text(data.firmwareVersions),
    layouts,
    keys: firstOfKind(layouts, "keys"),
    eq: firstOfKind(layouts, "eq"),
    anc: firstOfKind(layouts, "anc"),
    findHeadset: firstOfKind(layouts, "findHeadset"),
    balance: firstOfKind(layouts, "balance"),
    rename: firstOfKind(layouts, "rename"),
    beepVolume: firstOfKind(layouts, "beepVolume"),
    timingPowerOff: firstOfKind(layouts, "timingPowerOff"),
    disconnectPowerOff: firstOfKind(layouts, "hexMap"),
    items,
    readCmdIds: buildReadCmdIds(layouts),
    otaType: firmware?.manufacturers ?? null,
  };
}

/** The bundled capture for this exact device. */
export function loadBundledPanel(): PanelModel {
  return parsePanel(panelJson);
}

export interface AncSelection {
  mode: PanelAncMode | null;
  scene: PanelAncScene | null;
  /** Offset from the scene start. */
  level: number | null;
}

/**
 * Maps a device ANC report to panel rows. Ranges are tried first, then the mode byte, so a report
 * outside every range such as `(3, 2, x)` still lands on its mode.
 */
export function resolveAncSelection(anc: PanelAncLayout, state: AncState): AncSelection {
  const { composite, mode: modeByte } = state;
  const mode =
    anc.modes.find((row) => composite >= row.startCmd && composite <= row.endCmd) ??
    anc.modes.find((row) => row.startCmd >> 16 === modeByte) ??
    null;
  const scene =
    mode?.scenes.find((row) => composite >= row.startCmd && composite <= row.endCmd) ?? null;
  return { mode, scene, level: scene ? composite - scene.startCmd : null };
}

/** Composite for a level of a scene. Throws when the level is outside the panel's range. */
export function ancSceneCommand(scene: PanelAncScene, level: number): number {
  if (!Number.isInteger(level) || level < 0 || level >= scene.levels) {
    throw new RangeError(`Level ${level} outside 0..${scene.levels - 1} for ${scene.name}`);
  }
  return scene.startCmd + level;
}

/**
 * Custom EQ bands from gains in dB, one per panel frequency. Gains clamp to the panel range
 * (`CustomEQLayout:233-235`).
 * UNVERIFIED: every band is sent, the vendor's null-`changeFlag` form. Its slider screen sends only
 * changed bands and merges the last-used set from a local database (QCM:492-508), which this layer
 * does not keep.
 */
export function customEqBands(eq: PanelEqLayout, gainsDb: number[]): EqBand[] {
  if (gainsDb.length !== eq.frequencies.length) {
    throw new RangeError(`Expected ${eq.frequencies.length} gains, got ${gainsDb.length}`);
  }
  return gainsDb.map((gain, i) => ({
    frequencyHz: eq.frequencies[i]!,
    gainDb: Math.min(eq.maxDb, Math.max(eq.minDb, gain)),
    q: eq.qs[i]!,
    type: CUSTOM_EQ_BAND_TYPE,
  }));
}
