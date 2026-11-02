import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "@/lib/bytes";

import { QCY } from "../constants";
import {
  computeMasterGain,
  decodeEqParams,
  encodeEqParams,
  encodeEqParamsTyped,
  type EqBand,
} from "../eq";

const band = (frequencyHz: number, gainDb: number, q = 0.7, type = 2): EqBand => ({
  frequencyHz,
  gainDb,
  q,
  type,
});

describe("encoding", () => {
  test("0x20: 6-byte bands", () => {
    expect(hex(encodeEqParams(1, -6, [band(1000, 3.5, 1)]))).toBe(
      "20 09 01 A8 FD E8 03 5E 01 64 00",
    );
  });

  test("0x22: 7-byte bands", () => {
    expect(hex(encodeEqParamsTyped(1, -6, [band(1000, 3.5, 1)]))).toBe(
      "22 0A 01 A8 FD E8 03 5E 01 64 00 02",
    );
  });

  test("negative gain is s16 LE", () => {
    const payload = encodeEqParamsTyped(1, 0, [band(220, -2.5, 1.2)]);
    expect(hex(payload.subarray(7, 9))).toBe("06 FF");
  });

  test("master gain truncates, band gain rounds", () => {
    const payload = encodeEqParamsTyped(1, -6.019, [band(100, 1.006, 0.7)]);
    expect(hex(payload.subarray(3, 5))).toBe("A7 FD"); // -601.9 truncates to -601
    expect(hex(payload.subarray(7, 9))).toBe("65 00"); // 101
  });

  test("over 10 bands is refused", () => {
    expect(() =>
      encodeEqParamsTyped(
        1,
        0,
        Array.from({ length: 11 }, () => band(100, 0)),
      ),
    ).toThrow(RangeError);
  });
});

describe("decoding", () => {
  test("0x22 round trip", () => {
    const bands = [band(35, 4, 0.5), band(220, -2.5, 1.2)];
    const payload = encodeEqParamsTyped(6, -6, bands);
    const eq = decodeEqParams(QCY.MultiEq2, payload.subarray(2))!;
    expect(eq.index).toBe(6);
    expect(eq.masterGainDb).toBe(-6);
    expect(eq.bands).toEqual(bands);
  });

  test("0x20 has type 255", () => {
    const bands = [band(1000, 3.5, 1, 255), band(2000, -1, 2, 255)];
    const payload = encodeEqParams(1, -6, bands);
    expect(decodeEqParams(QCY.MultiEq, payload.subarray(2))?.bands).toEqual(bands);
  });

  test("needs more than 9 bytes", () => {
    expect(decodeEqParams(QCY.MultiEq, fromHex("01 02 03 04 05 06 07 08 09"))).toBeNull();
  });
});

describe("master gain", () => {
  test("flat curve keeps the base", () => {
    expect(computeMasterGain([band(1000, 0)], 3, -6)).toBe(-6);
  });

  test("below the volume level keeps the base", () => {
    expect(computeMasterGain([band(1000, 2)], 3, -10)).toBe(-10);
  });

  test("low peak is pulled down to the volume level", () => {
    // Peak about 8 dB at 250 Hz: -10 + (3 - 8.5).
    expect(computeMasterGain([band(250, 8)], 3, -10)).toBeCloseTo(-15.5, 1);
  });

  test("peak at or above 1.5 kHz offset gets 4 dB of allowance", () => {
    // Peak about 8 dB at 8 kHz: -10 + (3 + 4 - 8.5).
    expect(computeMasterGain([band(8000, 8)], 3, -10)).toBeCloseTo(-11.5, 1);
  });

  test("a high peak within the allowance keeps the base", () => {
    expect(computeMasterGain([band(8000, 5)], 3, -10)).toBe(-10);
  });

  test("zero frequency bands are ignored", () => {
    expect(computeMasterGain([band(0, 8)], 3, -10)).toBe(-10);
  });

  test("overlapping bands add", () => {
    const single = computeMasterGain([band(250, 4)], 3, -10);
    const double = computeMasterGain([band(250, 4), band(250, 4)], 3, -10);
    expect(double).toBeLessThan(single);
  });
});
