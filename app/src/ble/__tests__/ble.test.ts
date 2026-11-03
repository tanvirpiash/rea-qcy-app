import { describe, expect, test } from "bun:test";

import { WIRE_LOG_SCHEMA, WireLogRepository } from "../../db/repositories/wireLog";
import { createRawDb } from "../../db/__tests__/bunDb";
import { parseManufacturerData, splitManufacturerValue } from "../advertisement";
import { base64ToBytes, bytesToBase64 } from "../base64";
import { describeBleError } from "../describeError";
import { PlxCentral, type PlxManager } from "../plxCentral";
import { RingWireLog } from "../wireLog";

async function wireStore() {
  const db = createRawDb();
  await db.execAsync(WIRE_LOG_SCHEMA);
  return new WireLogRepository(db);
}

describe("base64", () => {
  test("matches Buffer for every padding length", () => {
    for (const length of [0, 1, 2, 3, 4, 5, 255, 256]) {
      const data = Uint8Array.from({ length }, (_, i) => (i * 37) & 0xff);
      expect(bytesToBase64(data)).toBe(Buffer.from(data).toString("base64"));
      expect([...base64ToBytes(Buffer.from(data).toString("base64"))]).toEqual([...data]);
    }
  });
});

describe("advertisement", () => {
  test("keeps every manufacturer structure and stops at padding", () => {
    const record = Uint8Array.from([
      0x02,
      0x01,
      0x06, // flags
      0x05,
      0xff,
      0x1c,
      0x52,
      0xaa,
      0xbb, // first company
      0x04,
      0xff,
      0x34,
      0x12,
      0xcc, // second company
      0x00,
      0x00,
      0x00,
    ]);
    const parsed = parseManufacturerData(record);
    expect([...parsed.keys()]).toEqual([0x521c, 0x1234]);
    expect([...parsed.get(0x521c)!]).toEqual([0xaa, 0xbb]);
  });

  test("truncated structure is ignored", () => {
    expect(parseManufacturerData(Uint8Array.from([0x09, 0xff, 0x1c, 0x52])).size).toBe(0);
  });

  test("ble-plx value strips the company id", () => {
    expect([...splitManufacturerValue(Uint8Array.from([0x1c, 0x52, 1])).get(0x521c)!]).toEqual([1]);
  });
});

describe("RingWireLog", () => {
  const entry = (n: number) => ({
    at: n,
    device: "watch" as const,
    direction: "tx" as const,
    data: Uint8Array.of(n),
  });

  test("memory ring keeps the newest in order", () => {
    const log = new RingWireLog({ memoryCapacity: 3 });
    for (let i = 1; i <= 5; i++) log.record(entry(i));
    expect(log.recent().map((e) => e.at)).toEqual([3, 4, 5]);
  });

  test("persists to sqlite, caps at capacity, exports oldest first", async () => {
    const store = await wireStore();
    const log = new RingWireLog({ store, capacity: 3, flushMs: 100_000 });
    for (let i = 1; i <= 5; i++) log.record(entry(i));
    await log.flush();
    const lines = (await log.exportText()).split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain(" 03");
    expect(lines[2]).toContain(" 05");
    await log.clear();
    expect(await log.exportText()).toBe("");
  });

  test("a failed flush keeps the batch", async () => {
    let fail = true;
    const seen: number[] = [];
    const log = new RingWireLog({
      flushMs: 100_000,
      store: {
        append: async (entries) => {
          if (fail) throw new Error("disk");
          seen.push(...entries.map((e) => e.at));
        },
        read: async () => [],
        clear: async () => {},
      },
    });
    log.record(entry(1));
    await log.flush();
    fail = false;
    await log.flush();
    expect(seen).toEqual([1]);
  });

  test("entries before the store attaches are not lost", async () => {
    const log = new RingWireLog({ flushMs: 100_000 });
    log.record(entry(1));
    const store = await wireStore();
    log.attachStore(store);
    await log.flush();
    expect(await store.read(10)).toHaveLength(1);
  });
});

/** Just enough of ble-plx: connection, CCCD barrier and base64 at the edge. */
function fakeManager() {
  const state = {
    connected: false,
    dropped: null as null | ((error?: unknown) => void),
    monitor: null as null | ((error: Error | null, c: { value: string } | null) => void),
    cccdReads: 0,
    removed: 0,
    writes: [] as { value: string; withResponse: boolean }[],
  };
  const manager = {
    state: async () => "PoweredOn",
    isDeviceConnected: async () => state.connected,
    connectToDevice: async () => {
      state.connected = true;
      return { mtu: 23 };
    },
    cancelDeviceConnection: async () => {
      state.connected = false;
    },
    onDeviceDisconnected: (_: string, listener: (error?: unknown) => void) => {
      state.dropped = listener;
      return { remove() {} };
    },
    monitorCharacteristicForDevice: (
      _d: string,
      _s: string,
      _c: string,
      listener: typeof state.monitor,
    ) => {
      state.monitor = listener;
      return {
        remove() {
          state.removed++;
        },
      };
    },
    readDescriptorForDevice: async () => {
      state.cccdReads++;
      return { value: state.cccdReads >= 2 ? "AQA=" : "AAA=" };
    },
    requestMTUForDevice: async () => ({ mtu: 247 }),
    readCharacteristicForDevice: async () => ({ value: "AQI=" }),
    writeCharacteristicWithResponseForDevice: async (
      _d: string,
      _s: string,
      _c: string,
      value: string,
    ) => {
      state.writes.push({ value, withResponse: true });
    },
    writeCharacteristicWithoutResponseForDevice: async (
      _d: string,
      _s: string,
      _c: string,
      value: string,
    ) => {
      state.writes.push({ value, withResponse: false });
    },
    discoverAllServicesAndCharacteristicsForDevice: async () => {},
    servicesForDevice: async () => [{ uuid: "S1" }],
    characteristicsForDevice: async () => [
      {
        serviceUUID: "S1",
        uuid: "C1",
        isWritableWithResponse: true,
        isWritableWithoutResponse: false,
        isNotifiable: true,
        isIndicatable: false,
        isReadable: false,
      },
    ],
  };
  return { state, manager: manager as unknown as PlxManager };
}

describe("PlxCentral", () => {
  test("link is cached and reports its life cycle", async () => {
    const { manager, state } = fakeManager();
    const central = new PlxCentral(manager);
    const link = central.link("AA");
    expect(central.link("AA")).toBe(link);
    const seen: string[] = [];
    link.onStateChange((s) => seen.push(s));
    await link.connect();
    state.dropped?.();
    expect(seen).toEqual(["connecting", "connected", "disconnected"]);
  });

  test("a drop carries its GATT status, read when listeners hear of it", async () => {
    const { manager, state } = fakeManager();
    const link = new PlxCentral(manager).link("AA");
    const reasons: (string | null | undefined)[] = [];
    link.onStateChange((s) => {
      if (s === "disconnected") reasons.push(link.dropReason);
    });
    await link.connect();
    const error = Object.assign(new Error("Device AA was disconnected"), {
      name: "BleError",
      errorCode: 201,
      androidErrorCode: 8,
    });
    state.dropped?.(error);
    await link.connect();
    await link.disconnect();
    expect(reasons).toEqual([
      "BleError: Device AA was disconnected, code 201, gatt 8 supervision timeout, out of range or stopped answering",
      "closed by the app",
    ]);
  });

  test("a link that never came up has no drop reason", async () => {
    const { manager } = fakeManager();
    (manager as unknown as { connectToDevice: () => Promise<never> }).connectToDevice =
      async () => {
        throw new Error("timeout");
      };
    const link = new PlxCentral(manager).link("AA");
    await expect(link.connect()).rejects.toThrow("timeout");
    expect(link.dropReason).toBeNull();
  });

  test("a connect failure ends disconnected", async () => {
    const { manager } = fakeManager();
    (manager as unknown as { connectToDevice: () => Promise<never> }).connectToDevice =
      async () => {
        throw new Error("timeout");
      };
    const link = new PlxCentral(manager).link("AA");
    await expect(link.connect()).rejects.toThrow("timeout");
    expect(link.state).toBe("disconnected");
  });

  test("subscribe waits for the CCCD and decodes values", async () => {
    const { manager, state } = fakeManager();
    const link = new PlxCentral(manager).link("AA");
    await link.connect();
    const values: number[][] = [];
    const off = await link.subscribe("s", "c", (v) => values.push([...v]));
    expect(state.cccdReads).toBe(2);
    state.monitor?.(null, { value: "AQI=" });
    expect(values).toEqual([[1, 2]]);
    off();
    expect(state.removed).toBe(1);
  });

  test("subscribe rejects when the monitor reports an error", async () => {
    const { manager, state } = fakeManager();
    const link = new PlxCentral(manager).link("AA");
    await link.connect();
    (
      manager as unknown as { readDescriptorForDevice: () => Promise<unknown> }
    ).readDescriptorForDevice = async () => {
      state.monitor?.(new Error("no char"), null);
      return { value: "AAA=" };
    };
    await expect(link.subscribe("s", "c", () => {})).rejects.toThrow("no char");
  });

  test("write picks the mode, discover lowercases, mtu updates", async () => {
    const { manager, state } = fakeManager();
    const link = new PlxCentral(manager).link("AA");
    await link.connect();
    await link.write("s", "c", Uint8Array.of(1, 2));
    await link.write("s", "c", Uint8Array.of(1, 2), { withResponse: false });
    expect(state.writes).toEqual([
      { value: "AQI=", withResponse: true },
      { value: "AQI=", withResponse: false },
    ]);
    expect((await link.discover())[0]?.uuid).toBe("c1");
    expect(await link.requestMtu(247)).toBe(247);
    expect(link.mtu).toBe(247);
    expect([...(await link.read("s", "c"))]).toEqual([1, 2]);
  });
});

describe("PlxLink when the stack misbehaves", () => {
  const FAST = {
    operationMs: 10,
    discoveryMs: 10,
    connectGraceMs: 10,
    cancelMs: 10,
    subscribeMs: 30,
  };
  const never = () => new Promise<never>(() => {});
  const patch = (manager: PlxManager, changes: Record<string, unknown>) =>
    Object.assign(manager as unknown as Record<string, unknown>, changes);

  test("a native call that never settles is rejected", async () => {
    const { manager } = fakeManager();
    const link = new PlxCentral(manager, FAST).link("AA");
    await link.connect();
    patch(manager, {
      writeCharacteristicWithResponseForDevice: never,
      readCharacteristicForDevice: never,
      requestMTUForDevice: never,
      discoverAllServicesAndCharacteristicsForDevice: never,
    });
    await expect(link.write("s", "c", Uint8Array.of(1))).rejects.toThrow("write");
    await expect(link.read("s", "c")).rejects.toThrow("read");
    await expect(link.requestMtu(247)).rejects.toThrow("mtu");
    await expect(link.discover()).rejects.toThrow("discover");
  });

  test("a connect that never settles ends disconnected and cancels the native attempt", async () => {
    const { manager } = fakeManager();
    let cancels = 0;
    patch(manager, {
      connectToDevice: never,
      cancelDeviceConnection: async () => {
        cancels++;
      },
    });
    const link = new PlxCentral(manager, FAST).link("AA");
    await expect(link.connect({ timeoutMs: 5 })).rejects.toThrow("connect");
    expect(link.state).toBe("disconnected");
    expect(cancels).toBe(1);
  });

  test("disconnect finishes even when the cancel never settles", async () => {
    const { manager } = fakeManager();
    const link = new PlxCentral(manager, FAST).link("AA");
    await link.connect();
    patch(manager, { cancelDeviceConnection: never });
    await link.disconnect();
    expect(link.state).toBe("disconnected");
  });

  test("a slow cancel does not take down the connection made after it", async () => {
    const { manager, state } = fakeManager();
    const link = new PlxCentral(manager, { ...FAST, cancelMs: 1000 }).link("AA");
    await link.connect();
    await link.subscribe("s", "c", () => {});
    let finishCancel = () => {};
    patch(manager, {
      cancelDeviceConnection: () => new Promise<void>((resolve) => (finishCancel = resolve)),
    });
    const closing = link.disconnect();
    state.connected = false;
    await link.connect();
    await link.subscribe("s", "c", () => {});
    const removed = state.removed;
    finishCancel();
    await closing;
    expect(link.state).toBe("connected");
    expect(state.removed).toBe(removed);
  });

  test("a notify stream that dies on a live link ends the session", async () => {
    const { manager, state } = fakeManager();
    const link = new PlxCentral(manager, FAST).link("AA");
    await link.connect();
    await link.subscribe("s", "c", () => {});
    const seen: string[] = [];
    link.onStateChange((s) => seen.push(s));
    state.monitor?.(new Error("notify gone"), null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(seen.at(-1)).toBe("disconnected");
  });

  test("our own unsubscribe is not a dead stream", async () => {
    const { manager, state } = fakeManager();
    const link = new PlxCentral(manager, FAST).link("AA");
    await link.connect();
    const off = await link.subscribe("s", "c", () => {});
    off();
    state.monitor?.(new Error("Operation was cancelled"), null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(link.state).toBe("connected");
  });

  test("subscribe stays inside its budget when the CCCD read hangs", async () => {
    const { manager } = fakeManager();
    patch(manager, { readDescriptorForDevice: never });
    const link = new PlxCentral(manager, FAST).link("AA");
    await link.connect();
    const started = Date.now();
    await link.subscribe("s", "c", () => {});
    expect(Date.now() - started).toBeLessThan(200);
  });

  test("a scan that fails to start is reported", async () => {
    const { manager } = fakeManager();
    patch(manager, {
      startDeviceScan: async () => {
        throw new Error("BluetoothPoweredOff");
      },
    });
    const errors: string[] = [];
    new PlxCentral(manager, FAST).startScan(
      () => {},
      (error) => errors.push(error.message),
    );
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(errors).toEqual(["BluetoothPoweredOff"]);
  });
});

describe("describeBleError", () => {
  test("keeps every field ble-plx gives, and names the status", () => {
    const error = Object.assign(new Error("Operation was cancelled"), {
      name: "BleError",
      errorCode: 2,
      androidErrorCode: 133,
      attErrorCode: null,
      reason: "GATT_ERROR",
    });
    expect(describeBleError(error)).toBe(
      "BleError: Operation was cancelled, code 2, gatt 133 GATT error, the stack's catch-all, reason GATT_ERROR",
    );
  });

  test("plain errors and other values stay readable", () => {
    expect(describeBleError(new Error("x"))).toBe("Error: x");
    expect(describeBleError("y")).toBe("y");
    expect(describeBleError(Object.assign(new Error("z"), { androidErrorCode: 300 }))).toBe(
      "Error: z, gatt 300 unnamed",
    );
  });
});
