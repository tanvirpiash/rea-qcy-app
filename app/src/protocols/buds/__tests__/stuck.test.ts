/** Sessions that must not wedge: every test here is a state the app could not leave on its own. */

import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "@/lib/bytes";

import { BudsClient, type BudsPhase } from "../client";
import { OP, QCY } from "../constants";
import { BudsDisconnectedError, BudsTimeoutError } from "../errors";
import { encodeCommand, encodeFrame, encodeResponse, type RcspFrame } from "../rcsp";
import { RcspSession } from "../session";
import { FakeLink, MemoryWireLog, ok } from "./fake-link";

const TARGET_INFO = fromHex("03 05 20 50 04 08 00 00 01 07 0A 05 D6 00 01 00 02");
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const FAST = {
  responseTimeoutMs: 10,
  busyRetryMs: 1,
  readGapMs: 0,
  groupGapMs: 0,
  ancMinIntervalMs: 0,
  ancEchoWindowMs: 0,
  batteryPollMs: 0,
};

class GatedLink extends FakeLink {
  mtuGate: Promise<void> | null = null;
  failWrites = 0;
  override async requestMtu(mtu: number): Promise<number> {
    await this.mtuGate;
    return super.requestMtu(mtu);
  }
  override async write(
    service: string,
    characteristic: string,
    value: Uint8Array,
    options?: { withResponse?: boolean },
  ): Promise<void> {
    if (this.failWrites > 0) {
      this.failWrites--;
      throw new Error("write failed");
    }
    await super.write(service, characteristic, value, options);
  }
}

const healthy = (frame: RcspFrame): Uint8Array =>
  frame.opcode === OP.GetTargetInfo
    ? ok(frame, TARGET_INFO)
    : ok(frame, frame.opcode === OP.SetAdvInfo ? [0] : []);

function setup(timing: Partial<typeof FAST> = {}) {
  const link = new GatedLink();
  link.responder = healthy;
  const log = new MemoryWireLog();
  const client = new BudsClient(link, { wireLog: log, timing: { ...FAST, ...timing } });
  const phases: BudsPhase[] = [];
  client.on("phase", (phase) => phases.push(phase));
  return { link, client, phases, log };
}

const gate = () => {
  let open = () => {};
  const closed = new Promise<void>((resolve) => (open = resolve));
  return { closed, open };
};

describe("session state", () => {
  test("a drop during the time sync never reports ready", async () => {
    const { link, client, phases } = setup();
    link.responder = (frame, l) => {
      if (frame.opcode === OP.SetAdvInfo) {
        l.setState("disconnected");
        return null;
      }
      return healthy(frame);
    };
    await client.connect({ refresh: false }).catch(() => {});
    expect(phases).not.toContain("ready");
    expect(client.snapshot().phase).toBe("disconnected");
  });

  test("user disconnect during connect stops it", async () => {
    const { link, client, phases } = setup();
    const mtu = gate();
    link.mtuGate = mtu.closed;
    const connecting = client.connect({ refresh: false }).catch((error: unknown) => error);
    await tick(1);
    await client.disconnect();
    mtu.open();
    expect(await connecting).toBeInstanceOf(BudsDisconnectedError);
    expect(link.calls).not.toContain("discover");
    expect(phases).not.toContain("ready");
    expect(link.state).toBe("disconnected");
  });

  test("writes that keep failing end the session, with no drop event from the stack", async () => {
    const { link, client } = setup();
    await client.connect({ refresh: false });
    link.failWrites = 2;
    await expect(client.setSleepMode(true)).rejects.toThrow(BudsDisconnectedError);
    expect(client.snapshot().phase).toBe("disconnected");
    expect(link.calls).toContain("disconnect");
  });

  test("one failed write is retried", async () => {
    const { link, client } = setup();
    await client.connect({ refresh: false });
    link.failWrites = 1;
    await client.setSleepMode(true);
    expect(client.snapshot().phase).toBe("ready");
  });

  test("buds that go silent on a live link are dropped by the battery poll", async () => {
    const { link, client } = setup({ batteryPollMs: 15, responseTimeoutMs: 2 });
    await client.connect({ refresh: false });
    link.responder = () => null;
    await client.refreshAll().catch(() => {});
    await tick(120);
    expect(client.snapshot().phase).toBe("disconnected");
    expect(link.calls).toContain("disconnect");
  });
});

describe("a disposed client", () => {
  test("stays off a link the next client took over", async () => {
    const { link, client } = setup();
    const mtu = gate();
    link.mtuGate = mtu.closed;
    const connecting = client.connect({ refresh: false }).catch((error: unknown) => error);
    await tick(1);
    await client.dispose();
    const after: BudsPhase[] = [];
    client.on("phase", (phase) => after.push(phase));

    await link.connect();
    link.calls.length = 0;
    mtu.open();
    await connecting;
    await tick(5);

    expect(link.state).toBe("connected");
    expect(link.calls).toEqual(expect.not.arrayContaining(["disconnect", "discover"]));
    expect(after).toEqual([]);
  });

  test("reports disconnected once, and is silent after", async () => {
    const { client, phases } = setup();
    await client.connect({ refresh: false });
    await client.dispose();
    await client.dispose();
    expect(phases.filter((p) => p === "disconnected")).toHaveLength(1);
  });

  test("refuses to connect again", async () => {
    const { client } = setup();
    await client.dispose();
    await expect(client.connect()).rejects.toThrow(BudsDisconnectedError);
  });
});

describe("RcspSession", () => {
  const session = (overrides: Partial<ConstructorParameters<typeof RcspSession>[0]> = {}) => {
    const writes: Uint8Array[] = [];
    const s = new RcspSession({
      writeChunk: async (chunk) => void writes.push(chunk),
      getMtu: () => 512,
      chunkOversizeFrames: true,
      onDeviceCommand: () => {},
      responseTimeoutMs: 5,
      ...overrides,
    });
    return { s, writes };
  };

  test("a truncated frame cannot swallow the replies that follow it", async () => {
    const replied = { done: false };
    const { s } = session({
      writeChunk: async (chunk) => {
        if (replied.done) return;
        if (chunk[7] === 0 && chunk[4] === OP.QcyCustom) {
          const resend = (globalThis as { sawFirst?: boolean }).sawFirst;
          (globalThis as { sawFirst?: boolean }).sawFirst = true;
          if (resend) {
            replied.done = true;
            queueMicrotask(() => s.feed(encodeResponse(OP.QcyCustom, 0, 0)));
          }
        }
      },
    });
    // Header promises 256 bytes of body. The rest never comes.
    s.feed(fromHex("FE DC BA 00 FF 01 00"));
    const frame = await s.request(OP.QcyCustom, [1]);
    expect(frame.status).toBe(0);
    delete (globalThis as { sawFirst?: boolean }).sawFirst;
  });

  test("a frame that makes a handler throw does not lose the frames behind it", async () => {
    const errors: string[] = [];
    const { s } = session({
      onDeviceCommand: () => {
        throw new Error("bad payload");
      },
      onDeviceCommandError: (_frame, error) => errors.push(String(error)),
    });
    const pending = s.request(OP.QcyCustom, [1]);
    const push = encodeFrame(0x80, OP.SysInfoUpdate, [1, 2]);
    const reply = encodeResponse(OP.QcyCustom, 0, 0);
    const both = new Uint8Array(push.length + reply.length);
    both.set(push);
    both.set(reply, push.length);
    s.feed(both);
    expect((await pending).status).toBe(0);
    expect(errors).toHaveLength(1);
  });

  test("a device command that expects a response gets one", async () => {
    const { s, writes } = session();
    s.feed(fromHex("FE DC BA C0 C4 00 02 09 04 EF"));
    await tick();
    expect(writes.map((w) => hex(w))).toEqual(["FE DC BA 00 C4 00 02 00 09 EF"]);
  });

  test("a push is not answered", async () => {
    const { s, writes } = session();
    s.feed(fromHex("FE DC BA 80 09 00 05 0B 00 02 07 00 EF"));
    await tick();
    expect(writes).toEqual([]);
  });

  test("a failed ack write is not an unhandled rejection", async () => {
    const { s } = session({
      writeChunk: async () => {
        throw new Error("gone");
      },
    });
    s.feed(fromHex("FE DC BA C0 C4 00 02 09 04 EF"));
    await tick();
  });

  test("a request still times out when nothing answers", async () => {
    const { s } = session();
    await expect(s.request(OP.QcyCustom, [1], { resends: 0 })).rejects.toThrow(BudsTimeoutError);
  });
});

describe("garbage from the device", () => {
  test("no payload on any opcode or QCY id reaches the notification callback as a throw", async () => {
    const { client, link } = setup();
    await client.connect({ refresh: false });
    const onNotify = (client as unknown as { onNotify(v: Uint8Array): void }).onNotify.bind(client);
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) & 0xff;
    const opcodes = [...Object.values(OP), 0x04, 0xc4, 0xe5, 0xee];
    const ids = [...Object.values(QCY), 0xfe, 0x00];
    for (let round = 0; round < 40; round++) {
      for (const opcode of opcodes) {
        const params = Array.from({ length: round % 12 }, random);
        onNotify(encodeCommand(opcode, round, params));
        onNotify(encodeFrame(0x80, opcode, []));
        onNotify(encodeFrame(0x80, opcode, [round]));
      }
      for (const id of ids) {
        const data = Array.from({ length: round % 9 }, random);
        onNotify(encodeFrame(0x80, OP.QcyCustom, [round, id, data.length + (round % 3), ...data]));
      }
    }
    expect(link.state).toBe("connected");
  });
});

describe("ANC reports", () => {
  test("a change on the device right after our own set is kept, our echo is not", async () => {
    let now = 1000;
    const link = new GatedLink();
    link.responder = healthy;
    const client = new BudsClient(link, {
      wireLog: new MemoryWireLog(),
      now: () => now,
      timing: { ...FAST, ancEchoWindowMs: 1000 },
    });
    await client.connect({ refresh: false });
    await client.setAncCommand(0x010102);
    const report = (composite: number) => {
      const bytes = [composite >> 16, (composite >> 8) & 255, composite & 255];
      link.deliver(encodeFrame(0x80, OP.QcyCustom, [9, QCY.Anc, 3, ...bytes]));
    };
    now += 100;
    report(0x030104);
    await tick(1);
    expect(client.snapshot().anc?.state.composite).toBe(0x030104);
    report(0x010102);
    await tick(1);
    expect(client.snapshot().anc?.state.composite).toBe(0x030104);
  });
});
