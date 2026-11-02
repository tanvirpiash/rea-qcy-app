import { describe, expect, test } from "bun:test";

import { fromHex, hex, utf8 } from "@/lib/bytes";

import { OP, QCY } from "../constants";
import {
  ancComposite,
  decodeAnc,
  decodeBattery,
  decodeKeyFunctions,
  decodeNulString,
  decodePairedPhones,
  decodePhoneStatus,
  decodePowerManager,
  decodeSingleValue,
  decodeVersion,
  encodeAnc,
  encodeAncComposite,
  encodeBalance,
  encodeEnvAdaptation,
  encodeKeyFunction,
  encodeOnTwo,
  encodePairName,
  encodePhoneAction,
  encodePowerManager,
  encodeToneVolume,
  parseQcyMessage,
  qcyRead,
  qcyWrite,
} from "../qcy";
import { encodeCommand } from "../rcsp";

describe("QCY envelope", () => {
  test("read", () => {
    expect(hex(qcyRead(0x2f))).toBe("FE 01 2F");
  });

  test("write", () => {
    expect(hex(qcyWrite(0x16, [50]))).toBe("16 01 32");
    expect(hex(qcyWrite(0x02))).toBe("02 00");
  });

  test("parse requires length == len + 2", () => {
    expect(parseQcyMessage(fromHex("2F 03 B2 3C 46"))?.id).toBe(0x2f);
    expect(parseQcyMessage(fromHex("2F 03 B2 3C"))).toBeNull();
    expect(parseQcyMessage(fromHex("2F"))).toBeNull();
  });
});

describe("section 5.6 ANC", () => {
  test("frame shape", () => {
    expect(hex(encodeCommand(OP.QcyCustom, 0x21, encodeAnc(1, 5, 0)))).toBe(
      "FE DC BA C0 FF 00 06 21 17 03 01 05 00 EF",
    );
  });

  test("read", () => {
    expect(hex(qcyRead(QCY.Anc))).toBe("FE 01 17");
  });

  test("composite splits into mode, sub, value", () => {
    expect(hex(encodeAncComposite(66816))).toBe("17 03 01 05 00");
    expect(hex(encodeAncComposite(65794))).toBe("17 03 01 01 02");
    expect(hex(encodeAncComposite(196868))).toBe("17 03 03 01 04");
    expect(hex(encodeAncComposite(131072))).toBe("17 03 02 00 00");
  });

  test("0x030100 is sent as (3, 2, 0)", () => {
    expect(hex(encodeAncComposite(0x030100))).toBe("17 03 03 02 00");
  });

  test("(3, 2, x) is received as 0x030100", () => {
    expect(decodeAnc(fromHex("03 02 07"))?.composite).toBe(196864);
    expect(ancComposite(3, 2, 7)).toBe(196864);
  });

  test("small IDs are refused: setNoiseMode only sends above 255", () => {
    expect(() => encodeAncComposite(255)).toThrow(RangeError);
  });

  test("decode", () => {
    expect(decodeAnc(fromHex("01 02 01"))).toEqual({
      mode: 1,
      sub: 2,
      value: 1,
      composite: 0x010201,
    });
    expect(decodeAnc(fromHex("01 02"))).toBeNull();
  });

  test("environment adaptation", () => {
    expect(hex(encodeEnvAdaptation(true))).toBe("32 01 01");
    expect(hex(encodeEnvAdaptation(false))).toBe("32 01 00");
  });
});

describe("sections 5.4, 5.5", () => {
  test("battery", () => {
    const battery = decodeBattery(fromHex("B2 3C 46"))!;
    expect(battery.left).toEqual({ percent: 50, charging: true, available: true });
    expect(battery.right.percent).toBe(60);
    expect(battery.box.percent).toBe(70);
    expect(decodeBattery(fromHex("B2 3C"))).toBeNull();
  });

  test("version", () => {
    expect(decodeVersion(fromHex("02 00 05"))).toEqual({ left: "2.0.5", right: "" });
    expect(decodeVersion(fromHex("02 00 05 02 00 06"))).toEqual({ left: "2.0.5", right: "2.0.6" });
  });
});

describe("section 5.9 settings", () => {
  test("key function", () => {
    expect(hex(encodeKeyFunction(3, 0x0b))).toBe("2B 02 03 0B");
  });

  test("key function reply", () => {
    const functions = decodeKeyFunctions(fromHex("01 00 02 00 03 01 04 01 05 04 06 03"));
    expect(functions.get(5)).toBe(4);
    expect(functions.size).toBe(6);
  });

  test("name", () => {
    expect(hex(encodePairName("Hi"))).toBe("18 02 48 69");
    expect(decodeNulString(fromHex("48 69 00 41"))).toBe("Hi");
    expect(decodeNulString(utf8("Buds"))).toBe("Buds");
  });

  test("name limits", () => {
    expect(() => encodePairName("")).toThrow(RangeError);
    expect(() => encodePairName("x".repeat(33))).toThrow(RangeError);
    expect(encodePairName("x".repeat(32))).toHaveLength(34);
  });

  test("balance", () => {
    expect(hex(encodeBalance(50))).toBe("16 01 32");
    expect(() => encodeBalance(101)).toThrow(RangeError);
  });

  test("game and sleep: off is 2", () => {
    expect(hex(encodeOnTwo(QCY.GameMode, true))).toBe("09 01 01");
    expect(hex(encodeOnTwo(QCY.GameMode, false))).toBe("09 01 02");
    expect(hex(encodeOnTwo(QCY.SleepMode, false))).toBe("10 01 02");
  });

  test("auto power off", () => {
    expect(hex(encodePowerManager(30))).toBe("14 04 1E 00 00 00");
    expect(hex(encodePowerManager(0xffff))).toBe("14 04 FF FF 00 00");
    expect(hex(encodePowerManager(0))).toBe("14 04 00 00 00 00");
  });

  test("auto power off reply", () => {
    expect(decodePowerManager(fromHex("1E 00 05 00"))).toEqual({
      powerMinutes: 30,
      currentMinutes: 5,
    });
    expect(decodePowerManager(fromHex("1E 00 00 00"))?.currentMinutes).toBe(1);
    expect(decodePowerManager(fromHex("FF FF 00 00"))?.currentMinutes).toBe(0);
    expect(decodePowerManager(fromHex("1E 00"))).toBeNull();
  });

  test("tone volume", () => {
    expect(hex(encodeToneVolume(5))).toBe("1D 02 05 00");
  });

  test("generic single value", () => {
    expect(decodeSingleValue(fromHex("05"))).toBe(5);
    expect(decodeSingleValue(fromHex("05 01"))).toBe(0x0105);
    expect(decodeSingleValue(new Uint8Array(0))).toBeNull();
  });

  test("reset family", () => {
    expect(hex(qcyWrite(QCY.ResetDefault))).toBe("01 00");
    expect(hex(qcyWrite(QCY.ClearPairing))).toBe("02 00");
    expect(hex(qcyWrite(QCY.FactoryReset))).toBe("03 00");
  });
});

describe("paired phones", () => {
  test("list", () => {
    // count 2, then { n status mac name NUL }.
    const data = fromHex(
      "02" + "0A 02 AA BB CC DD EE FF 50 31 00" + "09 01 11 22 33 44 55 66 58 00",
    );
    const list = decodePairedPhones(data)!;
    expect(list.count).toBe(2);
    expect(list.phones[0]).toEqual({
      status: 2,
      connected: true,
      mac: "AA:BB:CC:DD:EE:FF",
      name: "P1",
    });
    expect(list.phones[1]).toEqual({
      status: 1,
      connected: false,
      mac: "11:22:33:44:55:66",
      name: "X",
    });
  });

  test("status 3 counts as connected", () => {
    const list = decodePairedPhones(fromHex("01 08 03 AA BB CC DD EE FF 00"))!;
    expect(list.phones[0]!.connected).toBe(true);
  });

  test("truncated entry stops parsing", () => {
    expect(decodePairedPhones(fromHex("01 20 03 AA"))?.phones).toEqual([]);
  });

  test("action", () => {
    expect(hex(encodePhoneAction(2, "AA:BB:CC:DD:EE:FF"))).toBe("4D 07 02 AA BB CC DD EE FF");
    expect(() => encodePhoneAction(2, "nope")).toThrow(RangeError);
  });

  test("status", () => {
    expect(decodePhoneStatus(fromHex("AA BB CC DD EE FF 06"))).toEqual({
      mac: "AA:BB:CC:DD:EE:FF",
      status: 6,
    });
    expect(decodePhoneStatus(fromHex("AA BB"))).toBeNull();
  });
});
