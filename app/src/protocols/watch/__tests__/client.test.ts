import { encodeFaceBin } from "../faceBin";
import { describe, expect, test } from "bun:test";

import { concat, fromHex, hex } from "../../../lib/bytes";
import { WatchClient } from "../client";
import type { InboundMessage } from "../framing";
import { GATT } from "../constants";
import {
  WatchBindError,
  WatchDisconnectedError,
  WatchFileError,
  WatchParameterError,
  WatchTimeoutError,
} from "../errors";
import { fragment } from "../framing";
import { UPLOAD_KIND, uploadFile } from "../files";
import { sleep, WatchTransport } from "../transport";
import { ackAll, FAST_TIMING, FakeLink, MemoryLog, S7_GATT, scriptHandshake } from "./fake-link";

const USER = "12345";

function setup(account = 0, options: Partial<ConstructorParameters<typeof WatchClient>[1]> = {}) {
  const link = new FakeLink();
  const log = new MemoryLog();
  const handshake = scriptHandshake(link, account);
  link.onWrite = (packet) => {
    if (!handshake(packet)) ackAll(link, packet);
  };
  const client = new WatchClient(link, {
    userId: USER,
    wireLog: log,
    timing: FAST_TIMING,
    autoReconnect: false,
    now: () => 1_700_000_000_000,
    zone: () => 6 * 3600,
    ...options,
  });
  return { link, log, client };
}

describe("connect", () => {
  test("full handshake: exact write order, MTU, subscriptions", async () => {
    const { link, client } = setup();
    const states: string[] = [];
    client.on("connectionState", (s) => states.push(s));
    let prompted = 0;
    client.on("awaitingConfirm", () => prompted++);
    const result = await client.connect();
    expect(result).toEqual({ accountStatus: 0, restarted: false });
    expect(client.isReady).toBe(true);
    expect(link.subscribed).toEqual([GATT.notifyA, GATT.notifyB]);
    expect(link.mtuRequests).toBe(2);
    expect(client.maxPacket).toBe(244);
    expect(link.writtenHex).toEqual([
      "01 E7 AB 02 01 01",
      "01 E7 AB 01 05 31 32 33 34 35",
      // setTimeClock at 2023-11-14T22:13:20Z, UTC+6, the first command after state 2.
      "01 A3 01 04 65 53 F1 00 10 02 86 00",
    ]);
    expect(states).toEqual(["connecting", "pairing", "awaiting-confirm", "ready"]);
    expect(prompted).toBe(1);
  });

  test("status 2 (no account stored) also connects", async () => {
    const { client } = setup(2);
    expect((await client.connect()).accountStatus).toBe(2);
  });

  test("commands are refused before the handshake finishes", async () => {
    const { client } = setup();
    expect(client.getBatteryInfo()).rejects.toThrow(WatchDisconnectedError);
  });

  test("the second MTU pass clamps the 34F1 value", async () => {
    const { link, client } = setup();
    link.negotiatedMtu = 100;
    await client.connect();
    expect(client.maxPacket).toBe(97);
  });

  test("uses write-without-response only when that is all 34F1 has", async () => {
    const { link, client } = setup();
    link.characteristics = S7_GATT.map((c) =>
      c.uuid === GATT.commandChar
        ? { ...c, isWritableWithResponse: false, isWritableWithoutResponse: true }
        : c,
    );
    await client.connect();
    expect(link.writes[0]!.withResponse).toBe(false);
  });

  test("prefers with-response when both are advertised (UNVERIFIED default)", async () => {
    const { link, client } = setup();
    link.characteristics = S7_GATT.map((c) =>
      c.uuid === GATT.commandChar ? { ...c, isWritableWithoutResponse: true } : c,
    );
    await client.connect();
    expect(link.writes[0]!.withResponse).toBe(true);
  });

  test("AE02 is subscribed but not dispatched", async () => {
    const { link, client, log } = setup();
    const ae02 = { ...S7_GATT[1]!, serviceUuid: GATT.jlService, uuid: GATT.jlNotify };
    link.characteristics = [...S7_GATT, ae02];
    await client.connect();
    expect(link.subscribed).toContain(GATT.jlNotify);
    link.notify("01 A5 AC 02 01 01", GATT.jlNotify);
    expect(log.notes).toContain("not dispatched");
  });

  test("both notify characteristics feed one stream", async () => {
    const { link, client } = setup();
    await client.connect();
    const seen: boolean[] = [];
    client.on("findMyPhone", (e) => seen.push(e.ring));
    link.notify("01 A5 AC 02 01 01", GATT.notifyA);
    link.notify("01 A5 AC 02 01 00", GATT.notifyB);
    expect(seen).toEqual([true, false]);
  });

  test("pairing request is retried once, then fails", async () => {
    const { link, client } = setup();
    link.onWrite = () => {};
    await expect(client.connect()).rejects.toMatchObject({ reason: "pairing-no-response" });
    expect(link.writtenHex).toEqual(["01 E7 AB 02 01 01", "01 E7 AB 02 01 01"]);
    expect(link.state).toBe("disconnected");
    expect(client.state).toBe("disconnected");
  });

  test("cancel on the watch fails the bind and sends no user ID", async () => {
    const { link, client } = setup();
    link.onWrite = (packet) => {
      if (hex(packet, "") === "01E7AB020101") {
        link.notify("01 E7 AB 02 01 00");
        link.notify("01 E7 AC 02 01 00");
      }
    };
    await expect(client.bind()).rejects.toMatchObject({ reason: "cancelled-on-watch" });
    expect(link.writtenHex.some((w) => w.startsWith("01 E7 AB 01"))).toBe(false);
  });

  test("no confirmation times out", async () => {
    const { link, client } = setup();
    link.onWrite = (packet) => {
      if (hex(packet, "") === "01E7AB020101") link.notify("01 E7 AB 02 01 00");
    };
    await expect(client.connect()).rejects.toMatchObject({ reason: "confirm-timeout" });
  });

  test("confirmation arriving late still works", async () => {
    const { link, client } = setup();
    const handshake = scriptHandshake(link, 0);
    link.onWrite = (packet) => {
      if (hex(packet, "") === "01E7AB020101") {
        link.notify("01 E7 AB 02 01 00");
        setTimeout(() => link.notify("01 E7 AC 02 01 01"), 15);
      } else if (!handshake(packet)) ackAll(link, packet);
    };
    expect((await client.connect()).accountStatus).toBe(0);
  });

  test("a missing command characteristic fails setup", async () => {
    const { link, client } = setup();
    link.characteristics = S7_GATT.filter((c) => c.uuid !== GATT.commandChar);
    await expect(client.connect()).rejects.toBeInstanceOf(WatchBindError);
  });

  test("a non-numeric user ID is refused", () => {
    expect(() => new WatchClient(new FakeLink(), { userId: "abc" })).toThrow(WatchParameterError);
  });

  test("concurrent connect calls share one attempt", async () => {
    const { link, client } = setup();
    const [a, b] = await Promise.all([client.connect(), client.connect()]);
    expect(a).toEqual(b);
    expect(link.connects).toBe(1);
  });
});

describe("S7 restart on a different account", () => {
  test("status 1 then a disconnect: reconnect and redo the handshake", async () => {
    const { link, client } = setup();
    let accounts = 0;
    link.onWrite = (packet, l) => {
      const text = hex(packet, "");
      if (text === "01E7AB020101") {
        l.notify("01 E7 AB 02 01 00");
        l.notify("01 E7 AC 02 01 01");
      } else if (text.startsWith("01E7AB01")) {
        accounts++;
        l.notify(`01 E7 AB 01 01 ${accounts === 1 ? "01" : "00"}`);
        if (accounts === 1) setTimeout(() => l.drop(), 2);
      } else ackAll(l, packet);
    };
    const states: string[] = [];
    client.on("connectionState", (s) => states.push(s));
    const result = await client.bind();
    expect(result).toEqual({ accountStatus: 0, restarted: true });
    expect(link.connects).toBe(2);
    expect(states).toContain("restarting");
  });

  test("a disconnect instead of the status also counts as the restart", async () => {
    const { link, client } = setup();
    let accounts = 0;
    link.onWrite = (packet, l) => {
      const text = hex(packet, "");
      if (text === "01E7AB020101") {
        l.notify("01 E7 AB 02 01 00");
        l.notify("01 E7 AC 02 01 01");
      } else if (text.startsWith("01E7AB01")) {
        accounts++;
        if (accounts === 1) l.drop();
        else l.notify("01 E7 AB 01 01 00");
      } else ackAll(l, packet);
    };
    expect((await client.connect()).restarted).toBe(true);
  });

  test("status 1 with no restart fails", async () => {
    const { client } = setup(1);
    await expect(client.connect()).rejects.toMatchObject({
      reason: "no-restart-after-account-change",
    });
  });
});

describe("reconnect policy", () => {
  const auto = () => setup(0, { autoReconnect: true });

  test("an unexpected disconnect reconnects, twice at most, and resets on success", async () => {
    const { link, client } = auto();
    await client.connect();
    const lost: boolean[] = [];
    client.on("connectionLost", (e) => lost.push(e.willReconnect));
    link.drop();
    await sleep(15);
    expect(client.isReady).toBe(true);
    expect(link.connects).toBe(2);
    expect(lost).toEqual([true]);
  });

  test("stops after two failed attempts", async () => {
    const { link, client } = auto();
    await client.connect();
    const lost: boolean[] = [];
    client.on("connectionLost", (e) => lost.push(e.willReconnect));
    link.onWrite = () => {};
    link.drop();
    await sleep(250);
    expect(client.isReady).toBe(false);
    expect(lost).toEqual([true]);
    expect(link.connects).toBe(3);
    expect(link.connects).toBe(3);
  });

  test("user disconnect does not reconnect", async () => {
    const { link, client } = auto();
    await client.connect();
    await client.disconnect();
    await sleep(10);
    expect(link.connects).toBe(1);
    expect(client.state).toBe("disconnected");
  });

  test("a watch reset reconnects after its own delay", async () => {
    const { link, client } = auto();
    await client.connect();
    const events: boolean[] = [];
    client.on("deviceReset", (e) => events.push(e.success));
    link.notify("01 E7 AC 01 01 00");
    link.drop();
    await sleep(15);
    expect(events).toEqual([true]);
    expect(link.connects).toBe(2);
  });

  test("unbind sends nothing", async () => {
    const { link, client } = setup();
    await client.connect();
    const before = link.writes.length;
    await client.unbind();
    expect(link.writes.length).toBe(before);
    expect(link.state).toBe("disconnected");
  });

  test("reconnect() runs a fresh session", async () => {
    const { link, client } = setup();
    await client.connect();
    await client.reconnect();
    expect(link.connects).toBe(2);
    expect(client.isReady).toBe(true);
  });

  test("a disconnect rejects pending requests", async () => {
    const { link, client } = setup();
    await client.connect();
    link.onWrite = () => {};
    const pending = client.getBatteryInfo();
    await sleep(1);
    link.drop();
    await expect(pending).rejects.toBeInstanceOf(WatchDisconnectedError);
  });
});

describe("cancelling", () => {
  test("a user disconnect after the ID was sent is not read as a restart", async () => {
    const { link, client } = setup();
    link.onWrite = (packet, l) => {
      if (hex(packet, "") === "01E7AB020101") {
        l.notify("01 E7 AB 02 01 00");
        l.notify("01 E7 AC 02 01 01");
      }
    };
    const attempt = client.connect();
    await sleep(5);
    await client.disconnect();
    await expect(attempt).rejects.toBeInstanceOf(WatchDisconnectedError);
    expect(link.connects).toBe(1);
    expect(client.state).toBe("disconnected");
  });
});

test("a message nothing asked for and nothing reads is logged as unhandled", async () => {
  const { link, client, log } = setup();
  await client.connect();
  // Another app's account reply, as at 15:15 in the 2026-11-03 log.
  link.notify("01 E7 AB 01 01 01");
  // A device event has a decoder, so it is not unhandled.
  link.notify("01 D1 AC 01 04");
  await sleep(1);
  expect(log.notes.filter((n) => n.startsWith("unhandled message"))).toEqual([
    "unhandled message 01E7AB01",
  ]);
});

test("fragment acks and face upload status are not unhandled", async () => {
  const { link, client, log } = setup();
  await client.connect();
  // As in the 2026-11-04 log: a goal write's fragment ack, then an upload 'continue'.
  link.notify("01 C2 AB AB 00");
  link.notify("01 E3 AC 02 01 07");
  await sleep(1);
  expect(log.notes.some((n) => n.startsWith("unhandled message"))).toBe(false);
});

test("a reply to our own command is not unhandled", async () => {
  const { client, log } = setup();
  await client.connect();
  expect(log.notes.some((n) => n.startsWith("unhandled message"))).toBe(false);
});

test("a drop is logged with the link's reason", async () => {
  const { link, client, log } = setup();
  await client.connect();
  link.dropReason = "BleError: gone, gatt 8 supervision timeout";
  link.drop();
  expect(log.notes).toContain("link down: BleError: gone, gatt 8 supervision timeout");
});

describe("capabilities", () => {
  test("logged once per client, in a few lines", async () => {
    const { link, client, log } = setup();
    link.reads[GATT.capabilityChar] = fromHex("40 00 000006 000005 000004 000003 020000 800003");
    await client.connect();
    const caps = log.notes.filter((n) => n.startsWith("caps:"));
    expect(caps).toHaveLength(4);
    expect(caps[0]).toContain("writes with response");
    expect(caps[0]).toContain("motion AA04");
    expect(caps[0]).toContain("face record 18");
    expect(caps[1]).toContain("2=020000");
    expect(caps[2]).toContain("IS_SUPPORT_HEALTH_DATA_EXPANSION");
    expect(caps[2]).toContain("IS_PLATFORM_JLAC701");
    expect(log.notes.some((n) => n.startsWith("unknown:"))).toBe(false);
    await client.reconnect();
    expect(log.notes.filter((n) => n.startsWith("caps:"))).toHaveLength(4);
  });

  test("all traffic goes through the log", async () => {
    const { client, log } = setup();
    await client.connect();
    expect(log.entries.some((e) => e.direction === "tx")).toBe(true);
    expect(log.entries.some((e) => e.direction === "rx")).toBe(true);
  });
});

describe("commands through the fake link", () => {
  test("fragmented write: every fragment held for its ack, then the FD ack", async () => {
    const { link, client } = setup();
    await client.connect();
    link.reads = {};
    link.writes = [];
    await client.setAlarmList([]);
    const packets = link.writtenHex;
    expect(packets.length).toBe(2);
    expect(packets[0]!.startsWith("01 C7 AB AB 00")).toBe(true);
    expect(packets[1]!.startsWith("01 C7 AB AB FD")).toBe(true);
  });

  test("fragmented reply across packets reaches the decoder", async () => {
    const { link, client } = setup();
    await client.connect();
    const payload = "AA 15 07 56 30 30 32 34 36 34 AA 0D 07 57 41 32 33 53 37 41";
    link.onWrite = (packet, l) => {
      if (hex(packet, "") === "01A4AAAA") {
        for (const p of fragment(0x01a4, 0xaaaa, fromHex(payload), 12)) l.notify(p);
      }
    };
    const info = await client.getDeviceInfo();
    expect(info.systemVersion).toBe("V002464");
    expect(info.model).toBe("WA23S7A");
  });

  test("a slow stream is kept alive by each packet", async () => {
    const { link, client } = setup();
    await client.connect();
    link.onWrite = (_, l) => {
      setTimeout(() => l.notify("01 E1 AA 02 00 00 08 69 00 00 00 02 D0 00"), 25);
      setTimeout(() => l.notify("01 E1 AA 02 01 2A"), 50);
      setTimeout(() => l.notify("01 E1 AA 02 FD 00"), 75);
    };
    const result = await client.syncStress(0x69000000);
    expect(result.samples.length).toBe(1);
  });

  test("timeouts surface as a rejected promise, with no retransmit", async () => {
    const { link, client } = setup();
    await client.connect();
    link.onWrite = () => {};
    link.writes = [];
    await expect(client.getBatteryInfo()).rejects.toBeInstanceOf(WatchTimeoutError);
    expect(link.writes.length).toBe(1);
  });

  test("requests run one at a time, in order", async () => {
    const { link, client } = setup();
    await client.connect();
    const order: string[] = [];
    link.onWrite = (packet, l) => {
      order.push(hex(packet.subarray(0, 4)));
      setTimeout(() => ackAll(l, packet), 2);
    };
    await Promise.all([
      client.setScreenAutoLight(true),
      client.setLengthUnits(1),
      client.setLanguage(2),
    ]);
    expect(order).toEqual(["01 A5 AB 01", "01 A5 AB 07", "01 A5 AB 06"]);
  });

  test("identical rapid sets are not lost to the dedupe (UNVERIFIED reset)", async () => {
    const { client } = setup();
    await client.connect();
    await client.setScreenAutoLight(true);
    await client.setScreenAutoLight(true);
  });

  test("camera sequence, spec 5d.7", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    await client.setCameraMode(true);
    expect(link.writtenHex).toEqual([
      "01 A5 AB 0B 01 01",
      "01 A5 AB 03 01 01",
      "01 A5 AB 03 01 00",
    ]);
  });

  test("BT call sends the notification config first, spec 5d.12", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    await client.setBluetoothCall(false);
    expect(link.writtenHex[0]!.startsWith("01 B2 AB AB 00")).toBe(true);
    expect(link.writtenHex[2]).toBe("01 EB AB 02 01 00");
  });

  test("weather order, spec 5d.8", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    await client.pushWeather(
      {
        unit: 0,
        aqi: 1,
        city: "X",
        current: 1,
        highest: 1,
        lowest: 1,
        code: 1,
        pm25: 1,
        publishTime: 1,
        humidity: 1,
      },
      { updateTime: 1, hours: [], days: [] },
    );
    const heads = link.writtenHex.map((w) => w.slice(0, 14));
    expect(heads).toEqual([
      "01 E0 AB AB 00",
      "01 E0 AB AB FD",
      "01 E0 AB 02 01",
      "01 E0 AB AB 00",
      "01 E0 AB AB FD",
    ]);
    link.writes = [];
    await client.pushWeather(
      {
        unit: 0,
        aqi: 1,
        city: "X",
        current: 1,
        highest: 1,
        lowest: 1,
        code: 1,
        pm25: 1,
        publishTime: 1,
        humidity: 1,
      },
      { updateTime: 1, hours: [], days: [] },
    );
    expect(link.writtenHex.some((w) => w.startsWith("01 E0 AB 02"))).toBe(false);
  });

  test("stress switch order, spec 5d.7", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    await client.setStressMonitoring(true, 60);
    expect(link.writtenHex.map((w) => w.slice(0, 11))).toEqual([
      "01 E1 AB AB",
      "01 E1 AB AB",
      "01 E1 AB 0E",
      "01 E1 AB 0F",
    ]);
  });

  test("menstrual order, spec 5d.7", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    await client.setMenstrual(1700000000, 5, 28, true);
    expect(link.writtenHex[2]).toBe("01 E6 AB 01 06 01 01 01 02 01 01");
  });

  test("workout start and stop keep the start time", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    const started = await client.startWorkout(1, { goalDistance: 5000 });
    expect(started).toBe(1_700_000_000);
    await client.pauseWorkout(started);
    await client.stopWorkout(1, started);
    expect(link.writes.length).toBe(6);
  });

  test("firmware check uses the system version", async () => {
    const { link, client } = setup();
    await client.connect();
    link.onWrite = (_, l) => {
      for (const p of fragment(0x01a4, 0xaaaa, fromHex("AA 15 07 56 30 30 32 34 36 34"), 64))
        l.notify(p);
    };
    const check = await client.checkFirmware({
      firmwareUrl: "u",
      currentVersion: "V002470",
      remarks: "",
    });
    expect(check.updateAvailable).toBe(true);
  });

  test("fitness sync is debounced, force overrides", async () => {
    let now = 1_700_000_000_000;
    const { link, client } = setup(0, { now: () => now });
    await client.connect();
    link.onWrite = (packet, l) => {
      if (packet[1] === 0xc5) l.notify("01 C5 AA 01 01 00");
    };
    expect((await client.syncFitness(null))?.frameCount).toBe(0);
    expect(await client.syncFitness(null)).toBeNull();
    now += 2;
    expect((await client.syncFitness(null, { force: true }))?.complete).toBe(true);
  });

  test("watch face record size follows list 7", async () => {
    const { link, client } = setup();
    link.reads[GATT.capabilityChar] = fromHex("40 00 000000 000000 000000 000000 000000 000000");
    await client.connect();
    link.onWrite = (_, l) => {
      for (const p of fragment(
        0x01e3,
        0xaa0b,
        fromHex("01 00 00 04 D2 31 2E 30 2E 30 05 2F 61 00 00 00 00 00 00"),
        244,
      ))
        l.notify(p);
    };
    expect((await client.getWatchFaceInfo())[0]).toEqual({
      id: "1234",
      version: "1.0.0",
      type: 5,
      watchPath: "/a",
    });
  });
});

describe("device event replies", () => {
  test("music control: reply first, spec 7.2", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    const order: string[] = [];
    client.on("musicDeviceControl", (e) => order.push(`event ${e.control}`));
    link.onWrite = (packet, l) => {
      order.push(hex(packet));
      ackAll(l, packet);
    };
    link.notify("01 E2 AC 01 01 01");
    await sleep(2);
    expect(order).toEqual(["event 1", "01 E2 AB 07 01 01"]);
    expect(link.writtenHex).toEqual(["01 E2 AB 07 01 01"]);
  });

  test("music status gets the fixed reply", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    link.notify("01 E2 AC 03 01 01");
    await sleep(2);
    expect(link.writtenHex).toEqual(["01 E2 AB 06 01 01"]);
  });

  test("realtime report is echoed with 122 bytes", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    const reports: unknown[] = [];
    client.on("workoutRealTimeReport", (r) => reports.push(r));
    link.notify("01 E8 AC 02 00 01 04 00 00 0E 10 02 01 5A");
    link.notify("01 E8 AC 02 FD 05");
    await sleep(2);
    expect(reports).toEqual([{ duration: 3600, heartRate: 90 }]);
    expect(link.writes[0]!.packet.length).toBe(5 + 122);
  });

  test("echo can be turned off", async () => {
    const { link, client } = setup(0, { echoWorkoutRealtime: false });
    await client.connect();
    link.writes = [];
    link.notify("01 E8 AC 02 00 01 04 00 00 0E 10");
    link.notify("01 E8 AC 02 FD 05");
    await sleep(2);
    expect(link.writes).toEqual([]);
  });

  test("a throwing listener does not break the stream", async () => {
    const { link, client, log } = setup();
    await client.connect();
    const seen: boolean[] = [];
    client.on("findMyPhone", () => {
      throw new Error("boom");
    });
    client.on("findMyPhone", (e) => seen.push(e.ring));
    link.notify("01 A5 AC 02 01 01");
    expect(seen).toEqual([true]);
    expect(log.notes.some((n) => n.includes("listener threw"))).toBe(true);
  });

  test("a malformed event is dropped", async () => {
    const { link, client, log } = setup();
    await client.connect();
    link.notify("01 C6 AC 01 00 00");
    link.notify("01 C6 AC 01 FD 00");
    expect(log.notes.some((n) => n.includes("event decode failed"))).toBe(true);
  });

  test("any and once", async () => {
    const { link, client } = setup();
    await client.connect();
    const all: string[] = [];
    let onceCalls = 0;
    client.on("any", (e) => all.push(e.type));
    client.once("findWearState", () => onceCalls++);
    link.notify("01 A5 AC 05 01 01");
    link.notify("01 A5 AC 05 01 02");
    expect(all).toEqual(["findWearState", "findWearState"]);
    expect(onceCalls).toBe(1);
  });
});

describe("transport rules", () => {
  function transport(handler: (packet: Uint8Array) => void = () => {}, timing = {}) {
    const link = new FakeLink();
    link.onWrite = handler;
    const log = new MemoryLog();
    let at = 0;
    const t = new WatchTransport(link, log, { ...FAST_TIMING, ...timing }, () => at);
    t.attach([]);
    t.maxPacket = 20;
    return { t, link, log, advance: (ms: number) => (at += ms) };
  }

  const mid = fromHex("01 C7 AA AA 00 11");
  const end = fromHex("01 C7 AA AA FD 00");

  test("the next packet waits for a releasing notification", async () => {
    const { t, link } = transport();
    const sends = t.send({ kind: "frag", head: 0x01c7, flag: 0xabab, data: new Uint8Array(30) });
    await sleep(2);
    expect(link.writes.length).toBe(1);
    t.onNotification("c", fromHex("01 C7 AB AB 00"));
    await sleep(2);
    expect(link.writes.length).toBe(2);
    t.onNotification("c", fromHex("01 C7 AB AB 01"));
    await sleep(2);
    expect(link.writes.length).toBe(3);
    t.onNotification("c", fromHex("01 C7 AB AB FD 00"));
    await sends;
  });

  test("a filtered notification does not release, the 3 s timeout does", async () => {
    const { t, link, log } = transport();
    const sends = t.send({ kind: "frag", head: 0x01c7, flag: 0xabab, data: new Uint8Array(30) });
    await sleep(2);
    t.onNotification("c", mid);
    await sleep(5);
    expect(link.writes.length).toBe(1);
    await sleep(30);
    expect(link.writes.length).toBeGreaterThan(1);
    await sends;
    expect(log.notes.some((n) => n.startsWith("gate timeout"))).toBe(true);
  });

  test("a mid-stream reply does not release, its end does", async () => {
    const { t, link } = transport();
    const sends = t.send({ kind: "short", bytes: fromHex("01 C7 AA AA") });
    await sleep(2);
    t.onNotification("c", mid);
    let done = false;
    void sends.then(() => (done = true));
    await sleep(2);
    expect(done).toBe(false);
    t.onNotification("c", end);
    await sends;
    expect(link.writes.length).toBe(1);
  });

  test("a release that beats the write completion still counts", async () => {
    const { t } = transport();
    const started = Date.now();
    const link = (t as unknown as { link: FakeLink }).link;
    link.onWrite = () => t.onNotification("c", fromHex("01 A5 AB 01 00"));
    await t.send({ kind: "short", bytes: fromHex("01 A5 AB 01 01 01") });
    expect(Date.now() - started).toBeLessThan(15);
  });

  test("bulk sections skip the gate", async () => {
    const { t, link } = transport();
    await t.writeBulk(fromHex("01 E4 AB 01 00 00 11"));
    await t.writeBulk(fromHex("01 E4 AB 01 00 01 22"));
    expect(link.writes.length).toBe(2);
  });

  test("a failed write is retried once, spec 3.5", async () => {
    const { t, link, log } = transport();
    link.failNextWrites = 1;
    await t.writeBulk(fromHex("01 E4 AB 01 00 00 11"));
    expect(link.writes.length).toBe(1);
    expect(log.notes).toContain("retry");
    link.failNextWrites = 2;
    await expect(t.writeBulk(fromHex("01 E4 AB 01 00 01 11"))).rejects.toThrow("write failed");
  });

  describe("dedupe, spec 3.5", () => {
    const count = (t: WatchTransport) => {
      const seen: InboundMessage[] = [];
      t.subscribe((m) => seen.push(m));
      return seen;
    };

    test("identical inside 500 ms is dropped, after 500 ms it is kept", () => {
      const { t, advance } = transport();
      const seen = count(t);
      const packet = fromHex("01 A5 AA 09 01 05");
      t.onNotification("c", packet);
      advance(499);
      t.onNotification("c", packet);
      expect(seen.length).toBe(1);
      advance(1);
      t.onNotification("c", packet);
      expect(seen.length).toBe(2);
    });

    test("a different packet in between is kept", () => {
      const { t } = transport();
      const seen = count(t);
      t.onNotification("c", fromHex("01 A5 AA 09 01 05"));
      t.onNotification("c", fromHex("01 A5 AA 09 01 06"));
      t.onNotification("c", fromHex("01 A5 AA 09 01 05"));
      expect(seen.length).toBe(3);
    });

    test("byte 2 = 0xAC is never deduped", () => {
      const { t } = transport();
      const seen = count(t);
      const packet = fromHex("01 A5 AC 02 01 01");
      t.onNotification("c", packet);
      t.onNotification("c", packet);
      expect(seen.length).toBe(2);
    });

    test("a dropped duplicate still releases the gate", async () => {
      const { t, log } = transport();
      t.onNotification("c", fromHex("01 A5 AB 01 00"));
      const sends = t.send({ kind: "short", bytes: fromHex("01 A5 AB 01 01 01") });
      await sleep(2);
      t.onNotification("c", fromHex("01 A5 AB 01 00"));
      await sends;
      expect(log.notes).toContain("dropped duplicate notification");
    });
  });

  test("other heads are ignored", () => {
    const { t } = transport();
    const seen: InboundMessage[] = [];
    t.subscribe((m) => seen.push(m));
    t.onNotification("c", fromHex("02 A5 AB 01 00"));
    t.onNotification("c", fromHex("01 A1 AB 01 00"));
    t.onNotification("c", fromHex("01 F0 AB 01 00"));
    t.onNotification("c", fromHex("01 A5"));
    expect(seen).toEqual([]);
  });

  test("a bad inbound XOR is logged, not rejected", () => {
    const { t, log } = transport();
    const seen: InboundMessage[] = [];
    t.subscribe((m) => seen.push(m));
    t.onNotification("c", fromHex("01 C7 AA AA 00 11"));
    t.onNotification("c", fromHex("01 C7 AA AA FD 55"));
    expect(seen.length).toBe(1);
    expect(log.notes.some((n) => n.startsWith("inbound XOR mismatch"))).toBe(true);
  });

  test("low MTU uses the longer request wait", () => {
    const { t } = transport(undefined, { requestTimeoutLowMtu: 99 });
    expect(t.defaultRequestTimeout).toBe(99);
    t.maxPacket = 244;
    expect(t.defaultRequestTimeout).toBe(FAST_TIMING.requestTimeout!);
  });
});

describe("multi-step transfers", () => {
  test("ACK-paced image config, spec 5c.2 worked exchange", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    link.onWrite = (packet, l) => {
      l.notify(packet[4] === 0xfd ? "01 E3 AB 06 FD 00" : "01 E3 AB 06 00");
    };
    await client.setImageWatchFace({
      count: 0,
      positionIndex: 1,
      styleIndex: 0,
      transferNum: 0,
      images: [{ index: 0, name: "bgimg" }],
    });
    expect(link.writtenHex).toEqual([
      "01 E3 AB 06 00 15 01 01 00 04 01 01 05 01 00 07 01 00 06 07 00 05 62 67 69 6D 67",
      "01 E3 AB 06 FD 3E",
    ]);
  });

  test("ACK-paced sort, spec 5c.2 worked exchange", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    link.onWrite = (packet, l) => {
      l.notify(packet[4] === 0xfd ? "01 E3 AB 01 FD 00" : "01 E3 AB 01 00");
    };
    await client.sortWatchFaces(["1", "2"]);
    expect(link.writtenHex).toEqual([
      "01 E3 AB 01 00 08 00 00 00 01 00 00 00 02",
      "01 E3 AB 01 FD 43",
    ]);
  });

  test("contact state machine: start, next, resend, past the end", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    const contacts = Array.from({ length: 40 }, (_, i) => ({
      name: "n".repeat(20),
      phone: String(1000 + i),
    }));
    const steps = ["01", "03", "02", "02", "02"];
    link.onWrite = (packet, l) => {
      const text = hex(packet);
      if (packet[4] === 0xfd || text === "01 C0 AB 06 01 00") {
        l.notify(`01 C0 AB 06 01 ${steps.shift()!}`);
      } else {
        l.notify("01 C0 AB 07 00");
      }
    };
    await client.syncContacts(contacts);
    const firsts = link.writtenHex.filter((w) => w.startsWith("01 C0 AB 07 00"));
    expect(link.writtenHex[0]).toBe("01 C0 AB 06 01 00");
    // Segment 0 twice (one resend), then 1 and 2.
    expect(firsts.length).toBe(4);
    expect(firsts[0]).toBe(firsts[1]);
  });

  test("an unknown contact step stops with an error", async () => {
    const { link, client } = setup();
    await client.connect();
    link.onWrite = (_, l) => l.notify("01 C0 AB 06 01 09");
    await expect(client.syncContacts([{ name: "a", phone: "1" }])).rejects.toBeInstanceOf(
      WatchFileError,
    );
  });

  test("empty contacts send nothing", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    await expect(client.syncContacts([])).rejects.toBeInstanceOf(WatchParameterError);
    expect(link.writes).toEqual([]);
  });

  test("SMS replies: each FD ack sends the next segment", async () => {
    const { link, client } = setup();
    await client.connect();
    link.writes = [];
    await client.syncSmsReplies(Array.from({ length: 5 }, () => "a".repeat(122)));
    expect(link.writtenHex.filter((w) => w.startsWith("01 C0 AB 0A 00")).length).toBe(2);
  });

  function uploader(onSection?: (section: number, l: FakeLink) => void) {
    const ctx = setup();
    const { link } = ctx;
    const sections: number[] = [];
    const handshake = scriptHandshake(link, 0);
    link.onWrite = (packet, l) => {
      const text = hex(packet.subarray(0, 4), "");
      if (handshake(packet)) return;
      if (text === "01E3AB03") {
        l.notify("01 E3 AB 03 00");
        l.notify("01 E3 AC 02 01 02");
      } else if (text.startsWith("01E4AB")) {
        const section = (packet[4]! << 8) | packet[5]!;
        sections.push(section);
        onSection?.(section, l);
      } else if (text === "01E3AB04") {
        l.notify("01 E3 AB 04 00");
        l.notify("01 E3 AC 02 01 01");
      } else {
        ackAll(l, packet);
      }
    };
    return { ...ctx, sections };
  }

  test("upload: Start, Ready, sections, End, Result", async () => {
    const { link, client, sections } = uploader();
    await client.connect();
    link.reads = {};
    const start = link.writes.length;
    const file = Uint8Array.from({ length: 1000 }, (_, i) => i & 0xff);
    const progress: number[] = [];
    const t = (client as unknown as { transport: WatchTransport }).transport;
    t.maxPacket = 106;
    await t.enqueue((s) =>
      uploadFile(s, {
        kind: UPLOAD_KIND.watchFace,
        data: file,
        onProgress: (n) => progress.push(n),
      }),
    );
    const out = link.writes.slice(start).map((w) => w.packet);
    expect(hex(out[0]!)).toBe("01 E3 AB 03 01 01");
    expect(hex(out[out.length - 1]!)).toBe("01 E3 AB 04 01 01");
    expect(sections).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const sent = concat(...out.slice(1, -1).map((p) => p.subarray(6)));
    expect([...sent]).toEqual([...file]);
    expect(hex(out[1]!.subarray(0, 6))).toBe("01 E4 AB 01 00 00");
    expect(progress[progress.length - 1]).toBe(10);
  });

  test("upload fails open on a missing continue, and resumes on status 7", async () => {
    const { client, sections, link } = uploader((section, l) => {
      if (section === 40) l.notify("01 E3 AC 02 01 07");
    });
    await client.connect();
    const t = (client as unknown as { transport: WatchTransport }).transport;
    t.maxPacket = 106;
    await t.enqueue((s) =>
      uploadFile(s, { kind: UPLOAD_KIND.imageFace, data: new Uint8Array(5000) }),
    );
    expect(sections.length).toBe(50);
    expect(link.writes.some((w) => hex(w.packet).startsWith("01 E4 AB 02"))).toBe(true);
  });

  test("upload rewind seeks to the requested section", async () => {
    let rewound = false;
    const { client, sections } = uploader((section, l) => {
      if (section === 3 && !rewound) {
        rewound = true;
        l.notify("01 E3 AC 02 04 06 00 01");
      }
    });
    await client.connect();
    const t = (client as unknown as { transport: WatchTransport }).transport;
    t.maxPacket = 106;
    await t.enqueue((s) =>
      uploadFile(s, { kind: UPLOAD_KIND.watchFace, data: new Uint8Array(600) }),
    );
    expect(sections).toEqual([0, 1, 2, 3, 1, 2, 3, 4, 5]);
  });

  for (const [status, text] of [
    [3, "cancelled"],
    [4, "CRC"],
    [5, "too large"],
    [8, "too many"],
  ] as const) {
    test(`upload status ${status} fails`, async () => {
      const { client, link } = uploader();
      await client.connect();
      const handler = link.onWrite;
      link.onWrite = (packet, l) => {
        if (packet[2] === 0xab && packet[3] === 0x03 && packet[1] === 0xe3) {
          l.notify("01 E3 AB 03 00");
          l.notify(Uint8Array.of(0x01, 0xe3, 0xac, 0x02, 0x01, status));
        } else handler(packet, l);
      };
      const t = (client as unknown as { transport: WatchTransport }).transport;
      const attempt = t.enqueue((s) =>
        uploadFile(s, { kind: UPLOAD_KIND.watchFace, data: new Uint8Array(10) }),
      );
      await expect(attempt).rejects.toThrow(text);
      await expect(attempt).rejects.toBeInstanceOf(WatchFileError);
    });
  }

  test("no result after End times out", async () => {
    const { client, link } = uploader();
    await client.connect();
    const handler = link.onWrite;
    link.onWrite = (packet, l) => {
      if (hex(packet.subarray(0, 4), "") !== "01E3AB04") handler(packet, l);
      else l.notify("01 E3 AB 04 00");
    };
    const t = (client as unknown as { transport: WatchTransport }).transport;
    await expect(
      t.enqueue((s) => uploadFile(s, { kind: UPLOAD_KIND.watchFace, data: new Uint8Array(10) })),
    ).rejects.toBeInstanceOf(WatchTimeoutError);
  });

  test("a disconnect during upload rejects", async () => {
    const { client, link } = uploader((section, l) => {
      if (section === 0) l.drop();
    });
    await client.connect();
    const t = (client as unknown as { transport: WatchTransport }).transport;
    t.maxPacket = 106;
    await expect(
      t.enqueue((s) => uploadFile(s, { kind: UPLOAD_KIND.watchFace, data: new Uint8Array(500) })),
    ).rejects.toBeInstanceOf(WatchDisconnectedError);
    expect(link.state).toBe("disconnected");
  });

  test("install: deletes a user face at the limit, then uploads, spec 5c.4", async () => {
    const { link, client } = uploader();
    await client.connect();
    const handler = link.onWrite;
    const records = "00 00 00 00 01 31 2E 30 2E 30 04 00 00 00 02 31 2E 30 2E 30 04";
    link.onWrite = (packet, l) => {
      const text = hex(packet.subarray(0, 4), "");
      if (text === "01E3AAAA") {
        for (const p of fragment(0x01e3, 0xaaaa, fromHex("AA 02 02 02 1C AA 03 02 02 1C"), 64))
          l.notify(p);
      } else if (text === "01E3AA0B") {
        for (const p of fragment(0x01e3, 0xaa0b, fromHex(records), 64)) l.notify(p);
      } else handler(packet, l);
    };
    link.writes = [];
    await client.installWatchFace(new Uint8Array(300), { replaceId: "2" });
    expect(link.writtenHex[2]).toBe("01 E3 AB 05 0A 00 00 00 02 31 2E 30 2E 30 02");
    expect(link.writtenHex[3]).toBe("01 E3 AB 03 01 01");
  });

  test("install again: deletes the same face first, not the one picked to replace", async () => {
    const { link, client } = uploader();
    await client.connect();
    const handler = link.onWrite;
    const records = "00 00 00 00 01 31 2E 30 2E 30 04 00 00 00 02 31 2E 30 2E 30 04";
    link.onWrite = (packet, l) => {
      const text = hex(packet.subarray(0, 4), "");
      if (text === "01E3AAAA") {
        for (const p of fragment(0x01e3, 0xaaaa, fromHex("AA 02 02 02 1C AA 03 02 02 1C"), 64))
          l.notify(p);
      } else if (text === "01E3AA0B") {
        for (const p of fragment(0x01e3, 0xaa0b, fromHex(records), 64)) l.notify(p);
      } else handler(packet, l);
    };
    link.writes = [];
    const file = encodeFaceBin({
      id: 2,
      width: 466,
      height: 466,
      elements: [
        {
          type: 17,
          x: 0,
          y: 0,
          images: [{ width: 2, height: 2, format: 0x0200, pixels: new Uint8Array(8) }],
        },
      ],
    });
    await client.installWatchFace(file, { replaceId: "1" });
    expect(link.writtenHex[2]).toBe("01 E3 AB 05 0A 00 00 00 02 31 2E 30 2E 30 02");
  });

  test("install refuses a file over the watch limit", async () => {
    const { link, client } = uploader();
    await client.connect();
    link.onWrite = (_, l) => {
      for (const p of fragment(
        0x01e3,
        0xaaaa,
        fromHex("AA 02 02 02 1C AA 03 02 02 1C AA 08 01 0A"),
        64,
      ))
        l.notify(p);
    };
    await expect(client.installWatchFace(new Uint8Array(11))).rejects.toBeInstanceOf(
      WatchParameterError,
    );
  });

  test("other commands wait while an upload owns the queue", async () => {
    const { client, link, sections } = uploader();
    await client.connect();
    const t = (client as unknown as { transport: WatchTransport }).transport;
    t.maxPacket = 106;
    const upload = t.enqueue((s) =>
      uploadFile(s, { kind: UPLOAD_KIND.watchFace, data: new Uint8Array(300) }),
    );
    const battery = client.setLanguage(2);
    await upload;
    await battery;
    expect(sections.length).toBe(3);
    expect(link.writtenHex[link.writes.length - 1]).toBe("01 A5 AB 06 01 02");
  });
});
