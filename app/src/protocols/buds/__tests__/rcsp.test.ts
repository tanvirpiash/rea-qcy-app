import { describe, expect, test } from "bun:test";

import { concat, fromHex, hex } from "@/lib/bytes";

import { OP } from "../constants";
import {
  attPayloadSize,
  decodeFrame,
  encodeCommand,
  encodeResponse,
  FrameParser,
  fragmentFrame,
} from "../rcsp";
import { qcyRead } from "../qcy";

const READ_BATTERY = "FE DC BA C0 FF 00 04 05 FE 01 2F EF";
const BATTERY_REPLY = "FE DC BA 00 FF 00 07 00 05 2F 03 B2 3C 46 EF";

describe("frames", () => {
  test("section 3.6: read battery, sn 5", () => {
    expect(hex(encodeCommand(OP.QcyCustom, 5, qcyRead(0x2f)))).toBe(READ_BATTERY);
  });

  test("section 3.6: decode the reply", () => {
    const frame = decodeFrame(fromHex(BATTERY_REPLY));
    expect(frame.isCommand).toBe(false);
    expect(frame.opcode).toBe(0xff);
    expect(frame.status).toBe(0);
    expect(frame.sn).toBe(5);
    expect(hex(frame.payload)).toBe("2F 03 B2 3C 46");
  });

  test("response round trip", () => {
    const raw = encodeResponse(0xff, 5, 0, fromHex("2F 03 B2 3C 46"));
    expect(hex(raw)).toBe(BATTERY_REPLY);
  });

  test("command flags", () => {
    const frame = decodeFrame(encodeCommand(0xff, 9, [1, 2]));
    expect(frame.isCommand).toBe(true);
    expect(frame.expectsResponse).toBe(true);
    expect(frame.sn).toBe(9);
    expect(frame.status).toBeNull();
    expect(hex(frame.payload)).toBe("01 02");
  });

  test("opcode 0x01 carries xmOpcode in both directions", () => {
    const command = decodeFrame(encodeCommand(0x01, 3, [0x77, 0x10]));
    expect(command.xmOpcode).toBe(0x77);
    expect(hex(command.payload)).toBe("10");
    const response = decodeFrame(fromHex("FE DC BA 00 01 00 04 00 03 77 10 EF"));
    expect(response.xmOpcode).toBe(0x77);
    expect(hex(response.payload)).toBe("10");
  });

  test("empty body has no sn", () => {
    const frame = decodeFrame(fromHex("FE DC BA 80 09 00 00 EF"));
    expect(frame.sn).toBeNull();
    expect(frame.payload.length).toBe(0);
  });

  test("oversize body is refused", () => {
    expect(() => encodeCommand(0xff, 0, new Uint8Array(530))).toThrow(RangeError);
  });
});

describe("reassembly", () => {
  test("whole frame", () => {
    expect(new FrameParser().push(fromHex(BATTERY_REPLY))).toHaveLength(1);
  });

  test("split at every position", () => {
    const raw = fromHex(BATTERY_REPLY);
    for (let cut = 1; cut < raw.length; cut++) {
      const parser = new FrameParser();
      expect(parser.push(raw.subarray(0, cut))).toHaveLength(0);
      const frames = parser.push(raw.subarray(cut));
      expect(frames).toHaveLength(1);
      expect(frames[0]!.sn).toBe(5);
      expect(parser.pendingBytes).toBe(0);
    }
  });

  test("byte by byte", () => {
    const parser = new FrameParser();
    const frames = Array.from(fromHex(BATTERY_REPLY)).flatMap((b) => parser.push(Uint8Array.of(b)));
    expect(frames).toHaveLength(1);
  });

  test("several frames in one notification", () => {
    const raw = fromHex(BATTERY_REPLY);
    expect(new FrameParser().push(concat(raw, raw, raw))).toHaveLength(3);
  });

  test("skips leading noise", () => {
    const parser = new FrameParser();
    expect(parser.push(concat([0x00, 0x11, 0xfe, 0x22], fromHex(BATTERY_REPLY)))).toHaveLength(1);
  });

  test("bad terminator advances to the next frame", () => {
    const bad = fromHex("FE DC BA 00 FF 00 02 00 05 00");
    expect(new FrameParser().push(concat(bad, fromHex(BATTERY_REPLY)))).toHaveLength(1);
  });

  test("length above 530 is rejected", () => {
    const bad = fromHex("FE DC BA 00 FF 02 13");
    expect(new FrameParser().push(concat(bad, fromHex(BATTERY_REPLY)))).toHaveLength(1);
  });

  test("a body of exactly 530 is accepted", () => {
    const raw = concat(fromHex("FE DC BA 00 FF 02 12"), new Uint8Array(530), [0xef]);
    expect(new FrameParser().push(raw)).toHaveLength(1);
  });

  test("a body containing a prefix does not confuse the parser", () => {
    const raw = encodeResponse(0xff, 1, 0, fromHex("FE DC BA 00 FF"));
    const frames = new FrameParser().push(raw);
    expect(hex(frames[0]!.payload)).toBe("FE DC BA 00 FF");
  });

  test("reset drops partial data", () => {
    const parser = new FrameParser();
    parser.push(fromHex("FE DC BA"));
    parser.reset();
    expect(parser.pendingBytes).toBe(0);
  });
});

describe("fragmentation", () => {
  test("payload size is max(mtu - 3, 20)", () => {
    expect(attPayloadSize(512)).toBe(509);
    expect(attPayloadSize(23)).toBe(20);
    expect(attPayloadSize(10)).toBe(20);
  });

  test("a frame that fits stays whole", () => {
    const frame = new Uint8Array(20);
    expect(fragmentFrame(frame, 23)).toEqual([frame]);
  });

  test("a long frame splits and reassembles", () => {
    const frame = encodeResponse(
      0xff,
      2,
      0,
      new Uint8Array(75).map((_, i) => i),
    );
    const chunks = fragmentFrame(frame, 23);
    expect(chunks).toHaveLength(5);
    expect(chunks.every((chunk) => chunk.length <= 20)).toBe(true);
    expect(hex(concat(...chunks))).toBe(hex(frame));
    const parser = new FrameParser();
    expect(chunks.flatMap((chunk) => parser.push(chunk))).toHaveLength(1);
  });
});
