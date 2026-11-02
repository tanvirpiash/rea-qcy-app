import { describe, expect, test } from "bun:test";

import { hex } from "@/lib/bytes";

import { BudsDisconnectedError, BudsTimeoutError } from "../errors";
import { encodeCommand, encodeResponse, FrameParser, type RcspFrame } from "../rcsp";
import { RcspSession } from "../session";

function setup(options: { mtu?: number; responseTimeoutMs?: number } = {}) {
  const writes: Uint8Array[] = [];
  const commands: RcspFrame[] = [];
  const session = new RcspSession({
    writeChunk: async (chunk) => {
      writes.push(chunk);
    },
    getMtu: () => options.mtu ?? 512,
    chunkOversizeFrames: true,
    onDeviceCommand: (frame) => commands.push(frame),
    responseTimeoutMs: options.responseTimeoutMs ?? 2000,
  });
  return { session, writes, commands };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("no reply wanted", () => {
  test("writes the frame and leaves nothing pending", async () => {
    const { session, writes } = setup();
    await session.sendWithoutReply(0xff, [1]);
    expect(hex(writes[0]!)).toBe("FE DC BA C0 FF 00 02 00 01 EF");
    expect(session.inFlight).toBe(0);
  });
});

describe("correlation", () => {
  test("resolves on matching opcode and sn", async () => {
    const { session, writes } = setup();
    const promise = session.request(0xff, [1]);
    await flush();
    expect(hex(writes[0]!)).toBe("FE DC BA C0 FF 00 02 00 01 EF");
    session.feed(encodeResponse(0xff, 0, 0, [9]));
    expect(hex((await promise).payload)).toBe("09");
    expect(session.inFlight).toBe(0);
  });

  test("sequence numbers increment", async () => {
    const { session, writes } = setup();
    session.request(0xff).catch(() => undefined);
    session.request(0xff).catch(() => undefined);
    await flush();
    expect(writes.map((w) => w[7])).toEqual([0, 1]);
    session.failAll();
  });

  test("sequence numbers wrap at 255", async () => {
    const { session, writes } = setup();
    for (let i = 0; i < 257; i++) {
      const promise = session.request(0x07);
      await flush();
      session.feed(encodeResponse(0x07, writes[i]![7]!, 0));
      await promise;
    }
    expect(writes[255]![7]).toBe(255);
    expect(writes[256]![7]).toBe(0);
  });

  test("wrong sn or opcode does not match", async () => {
    const { session } = setup();
    const promise = session.request(0xff);
    await flush();
    session.feed(encodeResponse(0xff, 7, 0));
    session.feed(encodeResponse(0xc0, 0, 0));
    expect(session.inFlight).toBe(1);
    session.feed(encodeResponse(0xff, 0, 0));
    await promise;
  });

  test("out of order responses", async () => {
    const { session } = setup();
    const a = session.request(0xff, [1]);
    const b = session.request(0xff, [2]);
    await flush();
    session.feed(encodeResponse(0xff, 1, 0, [0xbb]));
    session.feed(encodeResponse(0xff, 0, 0, [0xaa]));
    expect(hex((await a).payload)).toBe("AA");
    expect(hex((await b).payload)).toBe("BB");
  });

  test("status is passed through", async () => {
    const { session } = setup();
    const promise = session.request(0xff);
    await flush();
    session.feed(encodeResponse(0xff, 0, 2));
    expect((await promise).status).toBe(2);
  });

  test("a device command asking for a response is delivered and answered", async () => {
    const { session, writes, commands } = setup();
    session.feed(encodeCommand(0xff, 4, [0x2f, 0x03, 1, 2, 3]));
    await flush();
    expect(commands).toHaveLength(1);
    expect(writes).toEqual([encodeResponse(0xff, 4, 0)]);
  });

  test("a response split across notifications", async () => {
    const { session } = setup();
    const promise = session.request(0xff);
    await flush();
    const raw = encodeResponse(0xff, 0, 0, [1, 2, 3]);
    session.feed(raw.subarray(0, 4));
    session.feed(raw.subarray(4));
    expect(hex((await promise).payload)).toBe("01 02 03");
  });
});

describe("timeouts", () => {
  test("resends three times with the same sn, then fails", async () => {
    const { session, writes } = setup({ responseTimeoutMs: 5 });
    await expect(session.request(0xff, [1])).rejects.toBeInstanceOf(BudsTimeoutError);
    expect(writes).toHaveLength(4);
    expect(new Set(writes.map((w) => hex(w))).size).toBe(1);
  });

  test("a resend can still be answered", async () => {
    const { session, writes } = setup({ responseTimeoutMs: 5 });
    const promise = session.request(0xff);
    await new Promise((resolve) => setTimeout(resolve, 8));
    session.feed(encodeResponse(0xff, 0, 0));
    await promise;
    expect(writes.length).toBeGreaterThanOrEqual(2);
  });

  test("resends can be disabled", async () => {
    const { session, writes } = setup({ responseTimeoutMs: 5 });
    await expect(session.request(0xff, [], { resends: 0 })).rejects.toBeInstanceOf(
      BudsTimeoutError,
    );
    expect(writes).toHaveLength(1);
  });

  test("failAll rejects everything in flight", async () => {
    const { session } = setup();
    const promise = session.request(0xff);
    await flush();
    session.failAll();
    await expect(promise).rejects.toBeInstanceOf(BudsDisconnectedError);
  });
});

describe("writes", () => {
  test("are serialised, the next one waits for the previous", async () => {
    const order: string[] = [];
    let release!: () => void;
    const first = new Promise<void>((resolve) => {
      release = resolve;
    });
    let count = 0;
    const session = new RcspSession({
      writeChunk: async () => {
        const index = count++;
        order.push(`start${index}`);
        if (index === 0) await first;
        order.push(`end${index}`);
      },
      getMtu: () => 512,
      chunkOversizeFrames: true,
      onDeviceCommand: () => undefined,
    });
    session.request(0xff).catch(() => undefined);
    session.request(0xff).catch(() => undefined);
    await flush();
    expect(order).toEqual(["start0"]);
    release();
    await flush();
    expect(order).toEqual(["start0", "end0", "start1", "end1"]);
    session.failAll();
  });

  test("oversize frames are chunked to the MTU, in order", async () => {
    const { session, writes } = setup({ mtu: 23 });
    session.request(0xff, new Uint8Array(75)).catch(() => undefined);
    await flush();
    expect(writes.length).toBeGreaterThan(1);
    expect(writes.every((w) => w.length <= 20)).toBe(true);
    const parser = new FrameParser();
    expect(writes.flatMap((w) => parser.push(w))).toHaveLength(1);
    session.failAll();
  });

  test("a failed write rejects the request", async () => {
    const session = new RcspSession({
      writeChunk: () => Promise.reject(new Error("gatt")),
      getMtu: () => 512,
      chunkOversizeFrames: true,
      onDeviceCommand: () => undefined,
    });
    await expect(session.request(0xff)).rejects.toThrow("gatt");
    expect(session.inFlight).toBe(0);
  });
});
