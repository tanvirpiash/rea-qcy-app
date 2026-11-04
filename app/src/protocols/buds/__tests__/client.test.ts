import { describe, expect, test } from "bun:test";

import { concat, fromHex, hex } from "@/lib/bytes";

import { AUTH_PASS, isAuthPass, jlAuthResponse } from "../auth";
import { BudsClient, type BudsClientOptions } from "../client";
import { BUDS_NOTIFY_UUID, OP, QCY } from "../constants";
import {
  BudsAuthError,
  BudsDisconnectedError,
  BudsFindDeviceRefusedError,
  BudsServiceMissingError,
  BudsStatusError,
  BudsTimeoutError,
} from "../errors";
import { encodeCommand, encodeFrame, encodeResponse, type RcspFrame } from "../rcsp";
import { BUDS_GATT_TABLE, FakeLink, MemoryWireLog, ok, type Responder } from "./fake-link";

const FAST = {
  responseTimeoutMs: 15,
  busyRetryMs: 1,
  readGapMs: 0,
  groupGapMs: 0,
  ancMinIntervalMs: 0,
  ancEchoWindowMs: 0,
  batteryPollMs: 0,
};

/** Values a healthy device reports, as data after `[id][len]`. */
const DEVICE_VALUES: Record<number, string> = {
  [QCY.Battery]: "B2 3C 46",
  [QCY.Version]: "02 00 05",
  [QCY.Anc]: "01 01 02",
  [QCY.EnvAdaptation]: "02",
  [QCY.KeyFunction]: "01 00 02 00 03 01 04 01 05 04 06 03",
  [QCY.PairName]: "51 43 59 00",
  [QCY.ToneVolume]: "05",
  [QCY.PowerManager]: "1E 00 05 00",
  [QCY.Standby]: "05 00",
  [QCY.SleepMode]: "02",
  [QCY.GameMode]: "01",
  [QCY.DualDevice]: "00",
  [QCY.Balance]: "32",
  [QCY.MultiEq2]: "01 A8 FD 14 00 A2 FE 78 00 02",
};

const TARGET_INFO = fromHex("03 05 20 50 04 08 00 00 01 07 0A 05 D6 00 01 00 02");

function healthyDevice(frame: RcspFrame): Uint8Array {
  if (frame.opcode === OP.GetTargetInfo) return ok(frame, TARGET_INFO);
  if (frame.opcode === OP.QcyCustom && frame.payload[0] === 0xfe) {
    const id = frame.payload[2]!;
    const value = DEVICE_VALUES[id];
    if (value === undefined) return encodeResponse(frame.opcode, frame.sn!, 2);
    const data = fromHex(value);
    return ok(frame, concat([id, data.length], data));
  }
  return ok(frame, frame.opcode === OP.SetAdvInfo ? [0] : []);
}

function setup(
  responder: Responder = healthyDevice,
  options: BudsClientOptions = {},
): { link: FakeLink; client: BudsClient; log: MemoryWireLog } {
  const link = new FakeLink();
  link.responder = responder;
  const log = new MemoryWireLog();
  const client = new BudsClient(link, {
    wireLog: log,
    now: () => 1_700_000_000_000,
    ...options,
    timing: { ...FAST, ...options.timing },
  });
  return { link, client, log };
}

async function connected(responder?: Responder, options?: BudsClientOptions) {
  const context = setup(responder, options);
  await context.client.connect({ refresh: false });
  return context;
}

describe("connect", () => {
  test("sequence: MTU, enumerate, subscribe, GetTargetInfo, time", async () => {
    const { link, client } = setup();
    await client.connect();
    expect(link.calls.slice(0, 5)).toEqual([
      "connect",
      "mtu:512",
      "discover",
      `subscribe:${BUDS_NOTIFY_UUID}`,
      "write:0001",
    ]);
    expect(link.frames[0]!.opcode).toBe(OP.GetTargetInfo);
    expect(hex(link.frames[0]!.payload)).toBe("FF FF FF FF 00");
    expect(link.frames[1]!.opcode).toBe(OP.SetAdvInfo);
    expect(hex(link.frames[1]!.payload)).toBe("05 07 65 53 F1 00");
    expect(client.snapshot().phase).toBe("ready");
    expect(client.snapshot().mtu).toBe(512);
    await client.disconnect();
  });

  test("sends no auth bytes", async () => {
    const { link, client } = setup();
    await client.connect();
    expect(link.framesFor(OP.ResetAuthFlag)).toHaveLength(0);
    expect(link.writes.every((w) => w.data[0] === 0xfe)).toBe(true);
    expect(client.snapshot().authenticated).toBe(false);
  });

  test("writes with response", async () => {
    const { link } = await connected();
    expect(link.writes.every((w) => w.withResponse === true)).toBe(true);
  });

  test("logs the GATT table and every byte through the WireLog", async () => {
    const { client, log, link } = await connected();
    const notes = log.notes().filter((note) => note.startsWith("gatt "));
    expect(notes).toHaveLength(BUDS_GATT_TABLE.length);
    expect(notes[1]).toContain("0000a002");
    expect(notes[1]).toContain("[write]");
    expect(log.entries.filter((e) => e.direction === "tx")).toHaveLength(link.writes.length);
    expect(log.entries.filter((e) => e.direction === "rx").length).toBeGreaterThan(0);
    expect(log.entries.every((e) => e.device === "buds")).toBe(true);
    expect(client.snapshot().gatt).toHaveLength(BUDS_GATT_TABLE.length);
  });

  test("turns the music info pushes off once ready", async () => {
    const { link } = await connected();
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(link.framesFor(OP.Function).map((f) => hex(f.payload))).toEqual(["00 04 00"]);
  });

  test("a firmware that refuses the push switch still connects, and the log says so", async () => {
    const { client, log } = await connected((frame) =>
      frame.opcode === OP.Function
        ? encodeResponse(frame.opcode, frame.sn!, 2)
        : healthyDevice(frame),
    );
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(client.snapshot().phase).toBe("ready");
    expect(log.notes().some((n) => n.startsWith("music info push off failed"))).toBe(true);
  });

  test("target info lands in the snapshot", async () => {
    const { client } = await connected();
    expect(client.snapshot().targetInfo).toMatchObject({ versionName: "V_2.0.5.0", vid: 0x05d6 });
  });

  test("refresh reads every panel value, in vendor order", async () => {
    const { link, client } = setup();
    await client.connect();
    const reads = link.qcyPayloads().map((p) => Number.parseInt(p.slice(6), 16));
    expect(reads).toEqual([
      QCY.Battery,
      QCY.MultiEq2,
      QCY.KeyFunction,
      QCY.PairName,
      QCY.Version,
      ...client.panel.readCmdIds,
      QCY.Balance,
    ]);
    const state = client.snapshot();
    expect(state.battery?.left.percent).toBe(50);
    expect(state.bothBudsAvailable).toBe(true);
    expect(state.firmware?.left).toBe("2.0.5");
    expect(state.anc?.selection?.scene?.key).toBe("noisy");
    expect(state.anc?.selection?.level).toBe(2);
    expect(state.envAdaptation).toBe(2);
    expect(state.eq?.index).toBe(1);
    expect(state.eq?.bands[0]).toEqual({ frequencyHz: 20, gainDb: -3.5, q: 1.2, type: 2 });
    expect(state.keyFunctions.get(5)).toBe(4);
    expect(state.name).toBe("QCY");
    expect(state.toneVolume).toBe(5);
    expect(state.powerManager?.powerMinutes).toBe(30);
    expect(state.standby).toEqual({ value: 5, key: "0500" });
    expect(state.sleepMode).toBe(false);
    expect(state.gameMode).toBe(true);
    expect(state.dualDevice).toBe(false);
    expect(state.balance).toBe(50);
  });

  test("a clean refresh marks nothing unavailable", async () => {
    const { client } = setup();
    await client.connect();
    expect(client.snapshot().unavailableCmdIds).toEqual([]);
    expect(client.snapshot().phase).toBe("ready");
  });

  test("silent commands fail softly during refresh", async () => {
    const { client } = setup((frame) =>
      frame.opcode === OP.QcyCustom && frame.payload[2] === QCY.Balance
        ? null
        : healthyDevice(frame),
    );
    await client.connect();
    expect(client.snapshot().unavailableCmdIds).toContain(QCY.Balance);
  });

  test("retries GetTargetInfo on busy", async () => {
    let attempts = 0;
    const { client } = setup((frame) => {
      if (frame.opcode === OP.GetTargetInfo && attempts++ < 2) {
        return encodeResponse(frame.opcode, frame.sn!, 3);
      }
      return healthyDevice(frame);
    });
    await client.connect({ refresh: false });
    expect(attempts).toBe(3);
  });

  test("gives up after 3 busy retries", async () => {
    const { client, link } = setup((frame) => encodeResponse(frame.opcode, frame.sn!, 3));
    await expect(client.connect({ refresh: false })).rejects.toBeInstanceOf(BudsStatusError);
    expect(link.framesFor(OP.GetTargetInfo)).toHaveLength(4);
    expect(client.snapshot().phase).toBe("disconnected");
  });

  test("missing A002 fails clearly and lists what exists", async () => {
    const { link, client } = setup();
    link.table = BUDS_GATT_TABLE.slice(0, 1);
    const error = await client.connect().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BudsServiceMissingError);
    expect((error as Error).message).toContain("00001800");
    expect(link.calls).toContain("disconnect");
    expect(link.writes).toHaveLength(0);
  });

  test("a silent device times out with no auth attempt by default", async () => {
    const { client, link } = setup(() => null);
    await expect(client.connect()).rejects.toBeInstanceOf(BudsTimeoutError);
    expect(link.writes.every((w) => w.data[0] === 0xfe && w.data[4] === OP.GetTargetInfo)).toBe(
      true,
    );
  });

  test("a refused MTU is not fatal", async () => {
    const { link, client } = setup();
    link.requestMtu = () => Promise.reject(new Error("nope"));
    await client.connect({ refresh: false });
    expect(client.snapshot().mtu).toBe(23);
  });

  test("concurrent connect calls share one attempt", async () => {
    const { link, client } = setup();
    await Promise.all([client.connect(), client.connect()]);
    expect(link.calls.filter((c) => c === "connect")).toHaveLength(1);
  });

  test("phase events", async () => {
    const { client } = setup();
    const phases: string[] = [];
    client.on("phase", (phase) => phases.push(phase));
    await client.connect({ refresh: false });
    await client.disconnect();
    expect(phases).toEqual(["connecting", "ready", "disconnected"]);
  });

  test("link loss fails pending requests and can reconnect", async () => {
    const { link, client } = await connected((frame) =>
      frame.opcode === OP.QcyCustom ? null : healthyDevice(frame),
    );
    const pending = client.readBattery();
    await new Promise((resolve) => setTimeout(resolve, 1));
    link.setState("disconnected");
    await expect(pending).rejects.toBeInstanceOf(BudsDisconnectedError);
    expect(client.snapshot().phase).toBe("disconnected");

    link.responder = healthyDevice;
    await client.connect({ refresh: false });
    expect((await client.readBattery()).left.percent).toBe(50);
  });

  test("commands before connect are refused", async () => {
    const { client } = setup();
    await expect(client.readBattery()).rejects.toBeInstanceOf(BudsDisconnectedError);
  });

  test("battery polling", async () => {
    const { link, client } = await connected(undefined, { timing: { batteryPollMs: 2 } });
    await new Promise((resolve) => setTimeout(resolve, 12));
    await client.disconnect();
    expect(link.qcyPayloads().filter((p) => p === "FE 01 2F").length).toBeGreaterThan(0);
  });
});

describe("ANC and EQ end to end", () => {
  test("connect, change ANC, change EQ", async () => {
    const { link, client } = setup();
    const ancEvents: number[] = [];
    client.on("anc", (report) => ancEvents.push(report.state.composite));
    await client.connect();
    link.frames.length = 0;

    const report = await client.setAncScene("adaptive");
    expect(report.selection?.scene?.key).toBe("adaptive");
    await client.setAncScene("commuting", 2);
    await client.setAncMode("transparency");
    await client.setAncMode("normal");

    const eq = await client.applyEqPreset(6);
    await client.setCustomEq([1, 2, 3, 4, 5, 6, 7, 8, 0, 0]);

    expect(link.frames.slice(0, 4).map((f) => hex(f.payload))).toEqual([
      "17 03 01 05 00",
      "17 03 01 02 02",
      "17 03 03 01 04",
      "17 03 02 00 00",
    ]);
    expect(link.frames.slice(0, 4).map((f) => hex(f.raw).slice(0, 20))).toEqual(
      Array.from({ length: 4 }, () => "FE DC BA C0 FF 00 06"),
    );

    expect(eq.index).toBe(6);
    expect(hex(link.frames[4]!.payload)).toBe(
      "22 2D 06 A8 FD " +
        "23 00 90 01 32 00 02 " +
        "DC 00 06 FF 78 00 02 " +
        "38 09 90 01 64 00 02 " +
        "B4 14 2C 01 2C 01 02 " +
        "9C 18 A2 FE C8 00 02 " +
        "40 1F 58 02 90 01 02",
    );

    const custom = link.frames[5]!.payload;
    expect(custom[0]).toBe(0x22);
    expect(custom[1]).toBe(73);
    expect(custom[2]).toBe(128);
    expect(custom).toHaveLength(75);
    // Band 3: 125 Hz, +3 dB, Q 0.7, vendor type 255.
    expect(hex(custom.subarray(5 + 14, 5 + 21))).toBe("7D 00 2C 01 46 00 FF");

    expect(ancEvents).toEqual([65794, 66816, 66050, 196868, 131072]);
    expect(client.snapshot().anc?.selection?.mode?.key).toBe("normal");
    expect(client.snapshot().eq?.index).toBe(128);
    expect(client.lastBaseMasterGainDb).toBe(-6);
    await client.disconnect();
  });

  test("a preview writes but neither waits nor changes state", async () => {
    const { link, client } = await connected();
    const before = link.writes.length;
    const eq = client.snapshot().eq;
    await client.previewCustomEq(Array.from({ length: 10 }, () => 2));
    expect(link.writes.length).toBe(before + 1);
    expect(client.snapshot().eq).toBe(eq);
  });

  test("first custom EQ with no history uses index 255", async () => {
    const { link, client } = await connected();
    await client.setCustomEq(Array.from({ length: 10 }, () => 0));
    const payload = link.framesFor(0xff)[0]!.payload;
    expect(payload[2]).toBe(255);
    // Default base -10 dB.
    expect(hex(payload.subarray(3, 5))).toBe("18 FC");
  });

  test("custom master gain drops for a loud curve", async () => {
    const { link, client } = await connected(undefined, { baseMasterGainDb: -6 });
    await client.setCustomEq([0, 0, 0, 8, 0, 0, 0, 0, 0, 0]);
    const payload = link.framesFor(0xff)[0]!.payload;
    const raw = (payload[3]! | (payload[4]! << 8)) - 0x10000;
    expect(raw).toBeLessThan(-1100);
    expect(raw).toBeGreaterThan(-1200);
  });

  test("a 75-byte EQ payload is chunked at a small MTU", async () => {
    const { link, client } = setup();
    link.negotiatedMtu = 23;
    link.maxWrite = 20;
    await client.connect({ refresh: false });
    await client.applyEqPreset(2);
    expect(link.framesFor(0xff)[0]!.payload).toHaveLength(61);
    expect(link.writes.some((w) => w.data[0] !== 0xfe)).toBe(true);
  });

  test("unknown preset", async () => {
    const { client } = await connected();
    await expect(client.applyEqPreset(9)).rejects.toThrow(RangeError);
  });

  test("ANC level inside the current scene", async () => {
    const { link, client } = await connected();
    await client.readAnc();
    link.frames.length = 0;
    await client.setAncLevel(1);
    expect(hex(link.frames[0]!.payload)).toBe("17 03 01 01 01");
    expect(() => client.setAncLevel(3)).toThrow(RangeError);
  });

  test("ANC level with no scene", async () => {
    const { client } = await connected();
    expect(() => client.setAncLevel(0)).toThrow("No active ANC scene");
  });

  test("scene keeps the current level when it fits", async () => {
    const { link, client } = await connected();
    await client.readAnc();
    link.frames.length = 0;
    await client.setAncScene("indoor");
    expect(hex(link.frames[0]!.payload)).toBe("17 03 01 03 02");
  });

  test("ANC sets are spaced by the minimum interval", async () => {
    const { link, client } = await connected(undefined, {
      now: () => Date.now(),
      timing: { ancMinIntervalMs: 25 },
    });
    const start = Date.now();
    await Promise.all([client.setAncMode("normal"), client.setAncMode("transparency")]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(20);
    expect(link.frames.filter((f) => f.payload[0] === 0x17)).toHaveLength(2);
  });

  test("the echo of our own ANC set is ignored, later reports apply", async () => {
    let now = 1000;
    const { link, client } = await connected(undefined, {
      now: () => now,
      timing: { ancEchoWindowMs: 1000 },
    });
    const events: number[] = [];
    await client.setAncMode("normal");
    client.on("anc", (report) => events.push(report.state.composite));

    link.deliver(encodeCommand(0xff, 1, fromHex(link.qcyPayloads().at(-1)!)));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(events).toEqual([]);

    now += 1000;
    link.deliver(encodeCommand(0xff, 2, fromHex("17 03 03 01 04")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(events).toEqual([196868]);

    link.deliver(encodeCommand(0xff, 3, fromHex("17 03 03 01 04")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(events).toEqual([196868]);
  });

  test("environmental adaptation", async () => {
    const { link, client } = await connected();
    await client.setEnvAdaptation(true);
    expect(link.qcyPayloads()).toEqual(["32 01 01"]);
    expect(await client.readEnvAdaptation()).toBe(2);
  });
});

describe("commands", () => {
  const cases: [string, (client: BudsClient) => Promise<unknown>, string][] = [
    ["key function by name", (c) => c.setKeyFunction("rightDouble", 0x0b), "2B 02 04 0B"],
    ["long press", (c) => c.setKeyFunction("leftLong", 1), "2B 02 09 01"],
    ["right long press", (c) => c.setKeyFunction(10, 0x0b), "2B 02 0A 0B"],
    ["quad tap", (c) => c.setKeyFunction("leftQuad", 5), "2B 02 07 05"],
    ["in-call event", (c) => c.setKeyFunction(21, 8), "2B 02 15 08"],
    ["balance", (c) => c.setBalance(40), "16 01 28"],
    ["rename", (c) => c.rename("Hi"), "18 02 48 69"],
    ["beep volume", (c) => c.setToneVolume(8), "1D 02 08 00"],
    ["timing power-off", (c) => c.setPowerOffTimer(60), "14 04 3C 00 00 00"],
    ["disable timer", (c) => c.disablePowerOffTimer(), "14 04 FF FF 00 00"],
    ["power off now", (c) => c.powerOffNow(), "14 04 00 00 00 00"],
    ["disconnect power off", (c) => c.setDisconnectPowerOff("0A00"), "1F 02 0A 00"],
    ["never shut down", (c) => c.setDisconnectPowerOff("FFFF"), "1F 02 FF FF"],
    ["sleep on", (c) => c.setSleepMode(true), "10 01 01"],
    ["sleep off", (c) => c.setSleepMode(false), "10 01 02"],
    ["game on", (c) => c.setGameMode(true), "09 01 01"],
    ["game off", (c) => c.setGameMode(false), "09 01 02"],
    ["dual on", (c) => c.setDualDevice(true), "24 01 01"],
    ["dual off", (c) => c.setDualDevice(false), "24 01 00"],
    ["restore defaults", (c) => c.restoreDefaults(), "01 00"],
    ["delete pairing", (c) => c.clearPairing(), "02 00"],
    ["factory reset", (c) => c.factoryReset(), "03 00"],
    [
      "forget phone",
      (c) => c.phoneAction("forget", "AA:BB:CC:DD:EE:FF"),
      "4D 07 02 AA BB CC DD EE FF",
    ],
  ];

  for (const [name, run, bytes] of cases) {
    test(name, async () => {
      const { link, client } = await connected();
      await run(client);
      expect(link.qcyPayloads()).toEqual([bytes]);
    });
  }

  test("in-ear uses the JL native path", async () => {
    const { link, client } = await connected();
    link.frames.length = 0;
    await client.setInEar(true);
    expect(link.frames[0]!.opcode).toBe(OP.SetAdvInfo);
    expect(hex(link.frames[0]!.payload)).toBe("02 08 01");
  });

  test("in-ear read", async () => {
    const { client } = await connected((frame) =>
      frame.opcode === OP.GetAdvInfo ? ok(frame, [0x02, 0x08, 0x01]) : healthyDevice(frame),
    );
    expect(await client.readInEar()).toBe(true);
  });

  test("in-ear read refuses a value that is neither on nor off", async () => {
    const { client } = await connected((frame) =>
      frame.opcode === OP.GetAdvInfo ? ok(frame, [0x02, 0x08, 0x00]) : healthyDevice(frame),
    );
    await expect(client.readInEar()).rejects.toThrow("No in-ear attribute");
    expect(client.snapshot().inEar).toBeNull();
  });

  test("ADV set result is checked", async () => {
    const { client } = await connected((frame) =>
      frame.opcode === OP.SetAdvInfo && frame.payload[1] === 8
        ? ok(frame, [1])
        : healthyDevice(frame),
    );
    await expect(client.setInEar(true)).rejects.toThrow("result 1");
  });

  test("state follows commands and events fire", async () => {
    const { client } = await connected();
    const seen: number[] = [];
    client.on("balance", (value) => seen.push(value));
    await client.setBalance(40);
    expect(client.snapshot().balance).toBe(40);
    expect(seen).toEqual([40]);
  });

  test("timer range", async () => {
    const { client } = await connected();
    await expect(client.setPowerOffTimer(0)).rejects.toThrow(RangeError);
    await expect(client.setPowerOffTimer(241)).rejects.toThrow(RangeError);
  });

  test("status 2 rejects outside refresh", async () => {
    const { client } = await connected();
    const error = await client.readPairedPhones().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BudsStatusError);
    expect((error as BudsStatusError).status).toBe(2);
  });

  test("resets tolerate a link that goes away", async () => {
    const { link, client } = await connected((frame) =>
      frame.opcode === OP.QcyCustom ? null : healthyDevice(frame),
    );
    const result = await client.clearPairing();
    expect(result.acknowledged).toBe(false);
    expect(link.framesFor(0xff)).toHaveLength(1);
  });

  test("panel switches dispatch like the vendor view", async () => {
    const { link, client } = await connected();
    for (const item of client.panel.items) {
      if (item.kind === "switch") await client.setPanelSwitch(item, true);
    }
    // Sleeping and Gaming ignore the panel's FF03100101 wrappers.
    expect(link.qcyPayloads()).toEqual(["10 01 01", "09 01 01", "24 01 01"]);
  });

  test("panel actions dispatch", async () => {
    const { link, client } = await connected();
    for (const item of client.panel.items) {
      if (item.kind === "action") await client.runPanelAction(item);
    }
    expect(link.qcyPayloads()).toEqual(["01 00", "02 00", "03 00"]);
  });
});

describe("reads", () => {
  test("answer through the RCSP response", async () => {
    const { client } = await connected();
    expect((await client.readBattery()).right.percent).toBe(60);
    expect((await client.readFirmwareVersion()).left).toBe("2.0.5");
    expect(await client.readBalance()).toBe(50);
    expect(await client.readName()).toBe("QCY");
    expect(await client.readToneVolume()).toBe(5);
    expect((await client.readPowerManager()).currentMinutes).toBe(5);
    expect((await client.readDisconnectPowerOff()).key).toBe("0500");
    expect(await client.readSleepMode()).toBe(false);
    expect(await client.readGameMode()).toBe(true);
    expect(await client.readDualDevice()).toBe(false);
    expect((await client.readKeyFunctions()).get(1)).toBe(0);
  });

  test("answer through a device command after an empty response", async () => {
    const { client } = await connected((frame, link) => {
      if (frame.opcode === OP.QcyCustom && frame.payload[2] === QCY.Battery) {
        queueMicrotask(() => link.deliver(encodeCommand(0xff, 9, fromHex("2F 03 B2 3C 46"))));
        return ok(frame);
      }
      return healthyDevice(frame);
    });
    expect((await client.readBattery()).left.percent).toBe(50);
  });

  test("empty response and no data times out", async () => {
    const { client } = await connected((frame) => ok(frame));
    await expect(client.readBattery()).rejects.toBeInstanceOf(BudsTimeoutError);
  });

  test("EQ read", async () => {
    const { client } = await connected();
    expect((await client.readEq())?.cmdId).toBe(QCY.MultiEq2);
  });

  test("paired phones", async () => {
    const data = fromHex("01 0A 02 AA BB CC DD EE FF 50 31 00");
    const { client } = await connected((frame) =>
      frame.opcode === OP.QcyCustom && frame.payload[2] === QCY.PhoneInfo
        ? ok(frame, concat([QCY.PhoneInfo, data.length], data))
        : healthyDevice(frame),
    );
    expect((await client.readPairedPhones()).phones[0]?.name).toBe("P1");
  });
});

describe("device notifications", () => {
  test("battery", async () => {
    const { link, client } = await connected();
    const levels: number[] = [];
    client.on("battery", (battery) => levels.push(battery.left.percent));
    link.deliver(encodeCommand(0xff, 1, fromHex("2F 03 64 3C 46")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(levels).toEqual([100]);
    expect(client.snapshot().battery?.left.percent).toBe(100);
  });

  test("are answered only when the frame asks for it", async () => {
    const { link } = await connected();
    const before = link.writes.length;
    link.deliver(encodeFrame(0x80, 0xff, fromHex("01 2F 03 64 3C 46")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(link.writes).toHaveLength(before);
    link.deliver(encodeCommand(0xff, 1, fromHex("2F 03 64 3C 46")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(hex(link.writes.at(-1)!.data)).toBe("FE DC BA 00 FF 00 02 00 01 EF");
  });

  test("raw and typed events", async () => {
    const { link, client } = await connected();
    const types: string[] = [];
    client.on("device", (event) => types.push(event.type));
    link.deliver(encodeCommand(OP.QcyCustom, 1, fromHex("4F 07 AA BB CC DD EE FF 06")));
    link.deliver(encodeCommand(OP.SysInfoUpdate, 2, fromHex("FF 02 01 07")));
    link.deliver(
      encodeCommand(
        OP.AdvNotify,
        3,
        fromHex("05 D6 00 01 00 02 13 84 AC 60 DA 8D 2C 01 B2 3C 46 09"),
      ),
    );
    link.deliver(encodeCommand(0x0b, 4, [1]));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(types).toEqual(["qcy", "sysInfo", "advNotify", "other"]);
  });

  test("phone status event", async () => {
    const { link, client } = await connected();
    const statuses: number[] = [];
    client.on("phoneStatus", (status) => statuses.push(status.status));
    link.deliver(encodeCommand(OP.QcyCustom, 1, fromHex("4F 07 AA BB CC DD EE FF 06")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(statuses).toEqual([6]);
  });

  test("op 0xC4 value 2 syncs the time", async () => {
    const { link } = await connected();
    link.frames.length = 0;
    link.deliver(encodeCommand(OP.AdvDeviceRequest, 1, [2]));
    await new Promise((resolve) => setTimeout(resolve, 1));
    const set = link.frames.find((frame) => frame.opcode === OP.SetAdvInfo)!;
    expect(hex(set.payload)).toBe("05 07 65 53 F1 00");
  });

  test("a throwing listener does not break others", async () => {
    const { link, client } = await connected();
    const seen: number[] = [];
    client.on("battery", () => {
      throw new Error("listener");
    });
    client.on("battery", (battery) => seen.push(battery.box.percent));
    link.deliver(encodeCommand(0xff, 1, fromHex("2F 03 64 3C 46")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(seen).toEqual([70]);
  });

  test("unsubscribe", async () => {
    const { link, client } = await connected();
    const seen: number[] = [];
    client.on("battery", (battery) => seen.push(battery.box.percent))();
    link.deliver(encodeCommand(0xff, 1, fromHex("2F 03 64 3C 46")));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(seen).toEqual([]);
  });
});

describe("auth on demand", () => {
  const R2 = fromHex("00112233445566778899AABBCCDDEEFF");

  /** Stays silent on GetTargetInfo until auth has finished. */
  function authDevice(link: FakeLink, onAuthDone: () => void, corrupt = false) {
    link.rawHandler = (value) => {
      if (value.length === 17 && value[0] === 0) {
        const reply = jlAuthResponse(value.subarray(1));
        if (corrupt) reply[3]! ^= 1;
        link.deliver(concat([0x01], reply));
      } else if (isAuthPass(value)) {
        link.deliver(concat([0x00], R2));
      } else if (value.length === 17 && value[0] === 1) {
        if (hex(value.subarray(1)) === hex(jlAuthResponse(R2))) {
          onAuthDone();
          link.deliver(AUTH_PASS);
        }
      }
    };
  }

  test("an unsolicited challenge runs auth, then GetTargetInfo again", async () => {
    let authed = false;
    let challenged = false;
    const { link, client } = setup(
      (frame, fake) => {
        if (frame.opcode === OP.ResetAuthFlag) return null;
        if (authed) return healthyDevice(frame);
        if (frame.opcode === OP.GetTargetInfo && !challenged) {
          challenged = true;
          fake.deliver(concat([0x00], R2));
        }
        return null;
      },
      { randomBytes: (n) => new Uint8Array(n).fill(7), timing: { responseTimeoutMs: 40 } },
    );
    authDevice(link, () => {
      authed = true;
    });
    await client.connect({ refresh: false });
    expect(client.snapshot().authenticated).toBe(true);
    expect(client.snapshot().phase).toBe("ready");
    expect(hex(link.writes[1]!.data)).toBe("FE DC BA C0 06 00 02 00 01 EF");
    expect(link.framesFor(OP.GetTargetInfo).length).toBeGreaterThanOrEqual(2);
  });

  test("a wrong device answer fails the connect", async () => {
    let challenged = false;
    const { link, client } = setup(
      (frame, fake) => {
        if (frame.opcode === OP.GetTargetInfo && !challenged) {
          challenged = true;
          fake.deliver(concat([0x00], R2));
        }
        return null;
      },
      { randomBytes: (n) => new Uint8Array(n).fill(7) },
    );
    authDevice(link, () => undefined, true);
    await expect(client.connect()).rejects.toBeInstanceOf(BudsAuthError);
    expect(client.snapshot().phase).toBe("disconnected");
  });

  test("authOnTimeout opts in to section 4.1 behaviour", async () => {
    let authed = false;
    const { link, client } = setup((frame) => (authed ? healthyDevice(frame) : null), {
      authOnTimeout: true,
      randomBytes: (n) => new Uint8Array(n).fill(7),
      timing: { responseTimeoutMs: 3 },
    });
    authDevice(link, () => {
      authed = true;
    });
    await client.connect({ refresh: false });
    expect(client.snapshot().authenticated).toBe(true);
  });
});

describe("firmware", () => {
  test("lookup request from the device version", async () => {
    const { client } = await connected();
    const request = await client.firmwareLookupRequest();
    expect(request?.body).toBe('{"firmwareVersion":"2.0.5","modelId":32882}');
  });
});

describe("find device", () => {
  const ringReply = (status: number, result: number[]) => (frame: RcspFrame) => {
    if (frame.opcode !== OP.SearchDevice) return healthyDevice(frame);
    return status === 0 ? ok(frame, result) : encodeResponse(frame.opcode, frame.sn!, status);
  };
  test("start on both for 60 s sends the exact vendor params", async () => {
    let params = "";
    const { client } = await connected((frame) => {
      if (frame.opcode === OP.SearchDevice) params = hex(frame.payload);
      return ringReply(0, [0])(frame);
    });
    await client.startFindDevice();
    expect(params.replaceAll(" ", "")).toBe("0101003C0001");
  });

  test("left and right select the way byte", async () => {
    const seen: number[] = [];
    const { client } = await connected((frame) => {
      if (frame.opcode === OP.SearchDevice) seen.push(frame.payload[4]!);
      return ringReply(0, [0])(frame);
    });
    await client.startFindDevice("left", 30);
    await client.startFindDevice("right", 30);
    expect(seen).toEqual([1, 2]);
  });

  test("stop sends the exact vendor params", async () => {
    let params = "";
    const { client } = await connected((frame) => {
      if (frame.opcode === OP.SearchDevice) params = hex(frame.payload);
      return ringReply(0, [0])(frame);
    });
    await client.stopFindDevice();
    expect(params.replaceAll(" ", "")).toBe("010000000001");
  });

  test("an empty reply counts as accepted, like the vendor's default result", async () => {
    const { client } = await connected(ringReply(0, []));
    await client.startFindDevice();
  });

  test("a status rejection is not success", async () => {
    const { client } = await connected(ringReply(2, []));
    await expect(client.startFindDevice()).rejects.toBeInstanceOf(BudsStatusError);
  });

  test("a non-zero result byte is not success", async () => {
    const { client } = await connected(ringReply(0, [1]));
    await expect(client.startFindDevice()).rejects.toBeInstanceOf(BudsFindDeviceRefusedError);
  });

  test("a device-sent 0x19 is decoded and emitted, whatever its length", async () => {
    const { client, link } = await connected();
    const seen: unknown[] = [];
    client.on("findDevice", (notice) => seen.push(notice));
    link.deliver(encodeCommand(OP.SearchDevice, 7, fromHex("01 00 00 3C 02 01")));
    link.deliver(encodeCommand(OP.SearchDevice, 8, []));
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(seen).toEqual([
      { type: 1, op: 0, timeoutSeconds: 60, way: 2, player: 1 },
      { type: 0, op: 0, timeoutSeconds: 0, way: 0, player: 0 },
    ]);
    expect(client.snapshot().findDevice).toEqual({
      type: 0,
      op: 0,
      timeoutSeconds: 0,
      way: 0,
      player: 0,
    });
  });

  test("attr 19 sets the support flag, keeps its old fields and reaches the wire log", async () => {
    const info = fromHex("02 13 05"); // Bits 0 and 2.
    const { client, log } = await connected((frame) =>
      frame.opcode === OP.GetTargetInfo ? ok(frame, info) : healthyDevice(frame),
    );
    const target = client.snapshot().targetInfo!;
    expect(target.supportsFindDevice).toBe(true);
    expect(target.supportsMd5).toBe(true);
    expect(target.gameMode).toBe(false);
    expect(log.entries.some((e) => e.note === "target attr 19 05, find device true")).toBe(true);
  });

  test("bit 6 alone is ANC, not find device", async () => {
    const { client } = await connected((frame) =>
      frame.opcode === OP.GetTargetInfo ? ok(frame, fromHex("02 13 40")) : healthyDevice(frame),
    );
    expect(client.snapshot().targetInfo!.supportsFindDevice).toBe(false);
  });

  test("no attr 19 leaves support unknown", async () => {
    const { client, log } = await connected();
    expect(client.snapshot().targetInfo!.supportsFindDevice).toBeUndefined();
    expect(log.entries.some((e) => e.note === "target attr 19 absent, find device unknown")).toBe(
      true,
    );
  });
});

describe("ADV info", () => {
  const withAdv = (reply: number[] | null) => (frame: RcspFrame) =>
    frame.opcode === OP.GetAdvInfo ? (reply ? ok(frame, reply) : null) : healthyDevice(frame);

  test("refresh ends with one read of every ADV attribute", async () => {
    const { link, client } = setup();
    await client.connect();
    const reads = link.framesFor(OP.GetAdvInfo);
    expect(reads.map((frame) => hex(frame.payload))).toEqual(["FF FF FF FF"]);
    expect(link.frames.at(-1)!.opcode).toBe(OP.GetAdvInfo);
    expect(client.snapshot().inEar).toBeNull();
  });

  test("a valid attr 8 proves in-ear detection, and the log names the attributes", async () => {
    const { client, log } = setup(withAdv([0x03, 0x00, 0x32, 0x3c, 0x02, 0x08, 0x02]));
    const seen: (boolean | null)[] = [];
    client.on("inEar", (value) => seen.push(value));
    await client.connect();
    expect(client.snapshot().inEar).toBe(false);
    expect(seen).toEqual([false]);
    expect(log.notes()).toContain("adv info attrs 0, 8, in-ear off");
  });

  test("silence hides it again, once, without resends", async () => {
    let answer: number[] | null = [0x02, 0x08, 0x01];
    const { link, client, log } = setup((frame) => withAdv(answer)(frame));
    await client.connect();
    expect(client.snapshot().inEar).toBe(true);
    answer = null;
    link.frames.length = 0;
    await client.refreshAll();
    expect(link.framesFor(OP.GetAdvInfo)).toHaveLength(1);
    expect(client.snapshot().inEar).toBeNull();
    expect(log.notes().some((note) => note.startsWith("adv info read failed"))).toBe(true);
  });

  test("a reply without attr 8 hides it", async () => {
    let answer = [0x02, 0x08, 0x01];
    const { client } = setup((frame) => withAdv(answer)(frame));
    await client.connect();
    answer = [0x03, 0x00, 0x32, 0x3c];
    await client.refreshAll();
    expect(client.snapshot().inEar).toBeNull();
  });

  test("the buds' sync request (op 0xC4 value 4) reads ADV info again", async () => {
    let answer = [0x02, 0x08, 0x01];
    const { link, client } = await connected((frame) => withAdv(answer)(frame));
    answer = [0x02, 0x08, 0x02];
    link.frames.length = 0;
    link.deliver(encodeCommand(OP.AdvDeviceRequest, 1, [4]));
    link.deliver(encodeCommand(OP.AdvDeviceRequest, 2, [4]));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(link.framesFor(OP.GetAdvInfo).map((frame) => hex(frame.payload))).toEqual([
      "FF FF FF FF",
    ]);
    expect(client.snapshot().inEar).toBe(false);
  });

  test("a failed sync read keeps the last value", async () => {
    let answer: number[] | null = [0x02, 0x08, 0x01];
    const { link, client } = setup((frame) => withAdv(answer)(frame));
    await client.connect();
    answer = null;
    link.deliver(encodeCommand(OP.AdvDeviceRequest, 1, [4]));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(client.snapshot().inEar).toBe(true);
  });
});
