/** Sessions that must not wedge: every test here is a state the app could not leave on its own. */

import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "../../../lib/bytes";
import type { GattCharacteristic } from "../../../ble/types";
import { WatchClient } from "../client";
import { short } from "../command";
import { GATT, SYNC_BAD_CURSOR_SECONDS, SYNC_OVERLAP_SECONDS } from "../constants";
import { WatchDisconnectedError, WatchFileError, WatchTimeoutError } from "../errors";
import { UPLOAD_KIND, uploadFile } from "../files";
import { computeSyncRange, syncFitness } from "../sync";
import { sleep, WatchTransport } from "../transport";
import { ackAll, FAST_TIMING, FakeLink, MemoryLog, scriptHandshake } from "./fake-link";

class GatedLink extends FakeLink {
  gates: Partial<Record<"connect" | "discover", Promise<void>>> = {};
  discovers = 0;
  disconnects = 0;
  override async connect(): Promise<void> {
    await this.gates.connect;
    await super.connect();
  }
  override async discover(): Promise<GattCharacteristic[]> {
    this.discovers++;
    await this.gates.discover;
    return super.discover();
  }
  override async disconnect(): Promise<void> {
    this.disconnects++;
    await super.disconnect();
  }
}

function setup(timing = FAST_TIMING) {
  const link = new GatedLink();
  const handshake = scriptHandshake(link);
  link.onWrite = (packet) => {
    if (!handshake(packet)) ackAll(link, packet);
  };
  const client = new WatchClient(link, {
    userId: "12345",
    wireLog: new MemoryLog(),
    timing,
    autoReconnect: false,
  });
  return { link, client };
}

const gate = () => {
  let open = () => {};
  const closed = new Promise<void>((resolve) => (open = resolve));
  return { closed, open };
};

describe("session state", () => {
  test("a drop during the time sync right after ready is not ignored", async () => {
    const { link, client } = setup();
    const handshake = scriptHandshake(link);
    link.onWrite = (packet) => {
      if (handshake(packet)) return;
      if (hex(packet, "").startsWith("01A3")) link.drop();
    };
    await client.connect();
    expect(client.state).toBe("disconnected");
    expect(client.isReady).toBe(false);
  });

  test("writes that keep failing end the session, with no drop event from the stack", async () => {
    const { link, client } = setup();
    await client.connect();
    link.failNextWrites = 2;
    await expect(client.getBatteryInfo()).rejects.toThrow(WatchDisconnectedError);
    expect(client.state).toBe("disconnected");
    expect(link.state).toBe("disconnected");
  });

  test("one failed write is retried and the session lives", async () => {
    const { link, client } = setup();
    await client.connect();
    link.failNextWrites = 1;
    await client.setScreenAutoLight(true).catch(() => {});
    expect(client.state).toBe("ready");
  });

  test("checkAlive ends a session the watch has gone silent on", async () => {
    const { link, client } = setup();
    await client.connect();
    link.onWrite = () => {};
    await client.checkAlive();
    expect(client.state).toBe("disconnected");
    expect(link.state).toBe("disconnected");
  });

  test("checkAlive leaves a healthy session alone", async () => {
    const { client } = setup();
    await client.connect();
    await client.checkAlive();
    expect(client.state).toBe("ready");
  });
});

describe("MTU", () => {
  test("a watch that refuses it still connects, at the default packet size", async () => {
    const { link, client } = setup();
    link.requestMtu = async () => {
      throw new Error("refused");
    };
    await client.connect();
    expect(client.isReady).toBe(true);
    expect(client.maxPacket).toBe(20);
  });
});

describe("a disposed client", () => {
  test("stays off a link the next client took over", async () => {
    const { link, client } = setup();
    const discover = gate();
    link.gates.discover = discover.closed;
    const states: string[] = [];
    const connecting = client.connect().catch((error: unknown) => error);
    await sleep(5);
    await client.dispose();
    client.on("connectionState", (s) => states.push(s));
    link.gates = {};

    await link.connect();
    const disconnectsBefore = link.disconnects;
    discover.open();
    await connecting;
    await sleep(10);

    expect(link.state).toBe("connected");
    expect(link.disconnects).toBe(disconnectsBefore);
    expect(states).toEqual([]);
  });

  test("reports disconnected once, before it goes quiet", async () => {
    const { client } = setup();
    await client.connect();
    const states: string[] = [];
    client.on("connectionState", (s) => states.push(s));
    await client.dispose();
    await client.dispose();
    expect(states).toEqual(["disconnected"]);
  });

  test("refuses to connect again", async () => {
    const { client } = setup();
    await client.dispose();
    await expect(client.connect()).rejects.toThrow(WatchDisconnectedError);
  });
});

describe("user disconnect during connect", () => {
  test("stops the setup at the next step", async () => {
    const { link, client } = setup();
    const connect = gate();
    link.gates.connect = connect.closed;
    const connecting = client.connect().catch((error: unknown) => error);
    await sleep(1);
    await client.disconnect();
    connect.open();
    expect(await connecting).toBeInstanceOf(WatchDisconnectedError);
    expect(link.discovers).toBe(0);
    expect(link.state).toBe("disconnected");
    expect(client.state).toBe("disconnected");
  });
});

describe("transport", () => {
  test("traffic with the same head and another flag does not keep a request alive", async () => {
    const link = new FakeLink();
    const transport = new WatchTransport(link, new MemoryLog(), {
      ...FAST_TIMING,
      requestTimeout: 30,
      requestTimeoutLowMtu: 30,
      gateTimeout: 1,
    });
    transport.attach([]);
    const request = transport.request({
      out: short(0x01, 0xe9, 0xaa, 0x05),
      expect: { head: 0x01e9, flag: 0xaa05 },
      decode: () => "answer",
    });
    let value = 0;
    const chatter = setInterval(() => {
      transport.onNotification(GATT.notifyB, Uint8Array.of(0x01, 0xe9, 0xac, 0x01, 1, value++));
    }, 5);
    await sleep(2);
    const outcome = await Promise.race([
      request.catch((error: unknown) => error),
      sleep(300).then(() => "still waiting"),
    ]);
    clearInterval(chatter);
    transport.close("test over");
    expect(outcome).toBeInstanceOf(WatchTimeoutError);
  });

  test("fragments of the awaited message still extend the wait", async () => {
    const link = new FakeLink();
    const transport = new WatchTransport(link, new MemoryLog(), {
      ...FAST_TIMING,
      requestTimeout: 30,
      requestTimeoutLowMtu: 30,
      gateTimeout: 1,
    });
    transport.attach([]);
    const request = transport.request({
      out: short(0x01, 0xc6, 0xaa, 0x01),
      expect: { head: 0x01c6, flag: 0xaa01 },
      decode: (m) => m.payload.length,
    });
    await sleep(2);
    for (let i = 0; i < 6; i++) {
      await sleep(10);
      transport.onNotification(GATT.notifyB, Uint8Array.of(0x01, 0xc6, 0xaa, 0x01, i, 7));
    }
    transport.onNotification(GATT.notifyB, fromHex("01 C6 AA 01 FD 00"));
    expect(await request).toBe(6);
  });
});

describe("upload", () => {
  function uploader(onPacket: (packet: Uint8Array, link: FakeLink) => void) {
    const link = new FakeLink();
    const transport = new WatchTransport(link, new MemoryLog(), {
      ...FAST_TIMING,
      gateTimeout: 1,
      uploadResultTimeout: 5000,
      uploadWindowTimeout: 1,
    });
    transport.attach([]);
    transport.maxPacket = 26;
    void link.subscribe("", GATT.notifyB, (value) => transport.onNotification(GATT.notifyB, value));
    link.onWrite = (packet) => onPacket(packet, link);
    return transport;
  }

  test("a result that beats the end packet's write does not stall the queue", async () => {
    const transport = uploader((packet, link) => {
      const text = hex(packet, "");
      if (text.startsWith("01E3AB03")) link.notify("01 E3 AC 02 01 02");
      if (text.startsWith("01E3AB04")) link.notify("01 E3 AC 02 01 01");
    });
    const started = Date.now();
    await uploadFile(transport, { kind: UPLOAD_KIND.watchFace, data: new Uint8Array(40) });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("a watch that rewinds for ever cannot hold the queue", async () => {
    const transport = uploader((packet, link) => {
      const text = hex(packet, "");
      if (text.startsWith("01E3AB03")) link.notify("01 E3 AC 02 01 02");
      if (text.startsWith("01E4AB01")) link.notify("01 E3 AC 02 03 06 00 00");
    });
    const outcome = await Promise.race([
      uploadFile(transport, {
        kind: UPLOAD_KIND.watchFace,
        data: new Uint8Array(4000),
      }).catch((error: unknown) => error),
      sleep(3000).then(() => "still uploading"),
    ]);
    transport.close("test over");
    expect(outcome).toBeInstanceOf(WatchFileError);
  });
});

describe("sync", () => {
  test("a watch that stopped answering ends the frame loop early", async () => {
    let calls = 0;
    const run = async <T>(): Promise<T> => {
      calls++;
      if (calls === 1) return 500 as T;
      throw new WatchTimeoutError("frame");
    };
    const result = await syncFitness(run, { start: 0, end: 10 }, false, 100);
    expect(calls).toBeLessThan(15);
    expect(result.complete).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  test("a cursor from the future does not hide the time since the last sync", () => {
    const now = 1_800_000_000;
    for (const kind of ["fitness", "sleep", "stress", "workout"] as const) {
      const range = computeSyncRange(kind, now + 86400 * 400, now, () => 0);
      expect(range).toEqual({ start: now - SYNC_BAD_CURSOR_SECONDS, end: now });
    }
  });

  test("a cursor just behind the clock is still used", () => {
    const now = 1_800_000_000;
    expect(computeSyncRange("fitness", now - 60, now, () => 0).start).toBe(
      now - 60 - SYNC_OVERLAP_SECONDS,
    );
  });
});

describe("a transfer that hangs", () => {
  class HangingLink extends GatedLink {
    hang = false;
    override async write(
      service: string,
      characteristic: string,
      value: Uint8Array,
      options?: { withResponse?: boolean },
    ): Promise<void> {
      if (this.hang) return new Promise<void>(() => {});
      await super.write(service, characteristic, value, options);
    }
  }

  function install(link: HangingLink) {
    const handshake = scriptHandshake(link);
    link.onWrite = (packet) => {
      if (handshake(packet)) return;
      const text = hex(packet, "");
      if (text.startsWith("01E3AB03")) {
        ackAll(link, packet);
        link.notify("01 E3 AC 02 01 02");
      } else if (!text.startsWith("01E4")) ackAll(link, packet);
    };
    return new WatchClient(link, {
      userId: "12345",
      wireLog: new MemoryLog(),
      timing: { ...FAST_TIMING, transferStallTimeout: 30 },
      autoReconnect: false,
    });
  }

  test("a write that never settles cannot keep the queue, in this session or the next", async () => {
    const link = new HangingLink();
    const client = install(link);
    await client.connect();
    const image = client.installImageFace(new Uint8Array(2), 1, 1);
    image.catch(() => {});
    await sleep(5);
    link.hang = true;
    expect(await image.catch((error: unknown) => error)).toBeInstanceOf(WatchDisconnectedError);
    expect(client.state).toBe("disconnected");

    link.hang = false;
    await client.connect();
    expect(await Promise.race([client.getBatteryInfo().then(() => "answered"), sleep(300)])).toBe(
      "answered",
    );
  });

  test("status chatter after the end packet cannot keep the queue", async () => {
    const link = new HangingLink();
    const client = install(link);
    await client.connect();
    const chatter = setInterval(() => link.notify("01 E3 AC 02 01 07"), 5);
    const outcome = await Promise.race([
      client.installImageFace(new Uint8Array(2), 1, 1).catch((error: unknown) => error),
      sleep(1500).then(() => "still installing"),
    ]);
    clearInterval(chatter);
    expect(outcome).toBeInstanceOf(WatchDisconnectedError);
  });

  test("a healthy transfer that keeps moving outlives the stall limit", async () => {
    const link = new HangingLink();
    const handshake = scriptHandshake(link);
    link.onWrite = (packet) => {
      if (handshake(packet)) return;
      const text = hex(packet, "");
      if (text.startsWith("01E3AB03")) {
        ackAll(link, packet);
        link.notify("01 E3 AC 02 01 02");
      } else if (text.startsWith("01E3AB04")) link.notify("01 E3 AC 02 01 01");
      else if (!text.startsWith("01E4")) ackAll(link, packet);
    };
    const client = new WatchClient(link, {
      userId: "12345",
      wireLog: new MemoryLog(),
      timing: { ...FAST_TIMING, transferStallTimeout: 300, uploadPause: 3 },
      autoReconnect: false,
    });
    await client.connect();
    await client.installImageFace(new Uint8Array(2), 1, 1);
    expect(client.state).toBe("ready");
  });
});

describe("transport close", () => {
  test("frees the queue from work stuck on a promise that never settles", async () => {
    const link = new FakeLink();
    const transport = new WatchTransport(link, new MemoryLog(), FAST_TIMING);
    transport.attach([]);
    const stuck = transport.enqueue(() => new Promise<void>(() => {}));
    const next = transport.enqueue(async () => "ran");
    await sleep(1);
    transport.close("dropped");
    await expect(stuck).rejects.toThrow(WatchDisconnectedError);
    expect(await next).toBe("ran");
  });
});
