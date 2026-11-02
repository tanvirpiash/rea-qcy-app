import { describe, expect, test } from "bun:test";

import { fromHex } from "@/lib/bytes";

import { parseBudBattery, parseBudsAdvert, parseBudsAncScan, parseScanAdvert } from "../advert";
import { COMPANY_ID_JL, COMPANY_ID_QCY, COMPANY_ID_QCY_ALT } from "../constants";

// model 80 72, ?, colour byte, ?, L 50 charging, R 60, box 70, 3 unparsed, classic MAC (section 1.2).
const ADVERT = fromHex("80 72 00 06 00 B2 3C 46 00 00 00 AC 84 60 2C 8D DA 00 00 00 00 00 00 00");

describe("normal advert", () => {
  test("spec MAC example: AC 84 60 2C 8D DA is 84:AC:60:DA:8D:2C", () => {
    expect(parseBudsAdvert(ADVERT)?.classicMac).toBe("84:AC:60:DA:8D:2C");
  });

  test("parses model, colour and batteries", () => {
    const advert = parseBudsAdvert(ADVERT)!;
    expect(advert.modelId).toBe(0x8072);
    expect(advert.isBudsAnc).toBe(true);
    expect(advert.colorIndex).toBe(3);
    expect(advert.left).toEqual({ percent: 50, charging: true, available: true });
    expect(advert.right).toEqual({ percent: 60, charging: false, available: true });
    expect(advert.box).toEqual({ percent: 70, charging: false, available: true });
    expect(advert.noBattery).toBe(false);
  });

  test("other MAC falls back to classic when all zero", () => {
    expect(parseBudsAdvert(ADVERT)?.otherMac).toBe("84:AC:60:DA:8D:2C");
  });

  test("other MAC uses the same byte order", () => {
    const data = Uint8Array.from(ADVERT);
    data.set(fromHex("22 11 33 66 55 44"), 18);
    expect(parseBudsAdvert(data)?.otherMac).toBe("11:22:33:44:55:66");
  });

  test("records of 20..23 bytes are zero padded for MACs", () => {
    const advert = parseBudsAdvert(ADVERT.subarray(0, 20));
    expect(advert?.classicMac).toBe("84:AC:60:DA:8D:2C");
    expect(advert?.otherMac).toBe("84:AC:60:DA:8D:2C");
  });

  test("short records are rejected", () => {
    expect(parseBudsAdvert(ADVERT.subarray(0, 19))).toBeNull();
  });

  test("charging is forced false outside 1..100", () => {
    expect(parseBudBattery(0x80)).toEqual({ percent: 0, charging: false, available: false });
    expect(parseBudBattery(0xff)).toEqual({ percent: 127, charging: false, available: false });
  });

  test("no battery when both buds are out of range", () => {
    const data = Uint8Array.from(ADVERT);
    data[5] = 0;
    data[6] = 0x7f;
    expect(parseBudsAdvert(data)?.noBattery).toBe(true);
  });

  test("other models parse but are flagged", () => {
    const data = Uint8Array.from(ADVERT);
    data[1] = 0x73;
    expect(parseBudsAdvert(data)?.isBudsAnc).toBe(false);
    expect(parseBudsAncScan({ manufacturerData: new Map([[COMPANY_ID_QCY, data]]) })).toBeNull();
  });
});

test("a long JL record stops processing, as the vendor scan does", () => {
  const data = new Map([
    [COMPANY_ID_JL, fromHex("41 54 4F 4C 4A 00 2C 8D DA 60 AC 84")],
    [COMPANY_ID_QCY, fromHex("80 72 00 00 00 40 40 40 00 00 00 00 00 00 00 00 00 00 00 00")],
  ]);
  expect(parseScanAdvert(data)).toBeNull();
});

test("falls back to the 0x522C company data", () => {
  expect(parseScanAdvert(new Map([[COMPANY_ID_QCY_ALT, ADVERT]]))?.kind).toBe("normal");
});

test("no known company data", () => {
  expect(parseScanAdvert(new Map())).toBeNull();
});
