import { describe, expect, test } from "bun:test";

import { concat, fromHex, hex } from "@/lib/bytes";

import { OP } from "../constants";
import {
  ADV_READ_ALL_MASK,
  advReadParams,
  IN_EAR_READ_MASK,
  inEarParams,
  legacyEqReadParams,
  legacyEqSetParams,
  packLtv,
  parseAdvInfo,
  parseAdvNotify,
  parseLtvs,
  parseSysInfoUpdate,
  parseTargetInfo,
  targetInfoParams,
  timeParams,
} from "../jl";
import { encodeCommand } from "../rcsp";

const SN = 0x11;

describe("section 5 worked examples", () => {
  test("5.2 GetTargetInfo", () => {
    expect(hex(encodeCommand(OP.GetTargetInfo, SN, targetInfoParams()))).toBe(
      "FE DC BA C0 03 00 06 11 FF FF FF FF 00 EF",
    );
  });

  test("5.3 time 1700000000", () => {
    expect(hex(encodeCommand(OP.SetAdvInfo, SN, timeParams(1700000000)))).toBe(
      "FE DC BA C0 C0 00 07 11 05 07 65 53 F1 00 EF",
    );
  });

  test("5.3 in-ear on", () => {
    expect(hex(encodeCommand(OP.SetAdvInfo, SN, inEarParams(true)))).toBe(
      "FE DC BA C0 C0 00 04 11 02 08 01 EF",
    );
  });

  test("5.3 in-ear off", () => {
    expect(hex(encodeCommand(OP.SetAdvInfo, SN, inEarParams(false)))).toBe(
      "FE DC BA C0 C0 00 04 11 02 08 02 EF",
    );
  });

  test("5.3 in-ear read", () => {
    expect(hex(encodeCommand(OP.GetAdvInfo, SN, advReadParams(IN_EAR_READ_MASK)))).toBe(
      "FE DC BA C0 C1 00 05 11 00 00 01 00 EF",
    );
  });

  test("ADV read of every attribute", () => {
    expect(hex(encodeCommand(OP.GetAdvInfo, SN, advReadParams(ADV_READ_ALL_MASK)))).toBe(
      "FE DC BA C0 C1 00 05 11 FF FF FF FF EF",
    );
  });

  test("5.8 legacy EQ read", () => {
    expect(hex(encodeCommand(OP.GetSysInfo, SN, legacyEqReadParams()))).toBe(
      "FE DC BA C0 07 00 06 11 FF 00 00 00 10 EF",
    );
  });

  test("5.8 legacy EQ custom set", () => {
    const gains = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5];
    expect(hex(encodeCommand(OP.SetSysInfo, SN, legacyEqSetParams(0xff, gains)))).toBe(
      "FE DC BA C0 08 00 0F 11 FF 0C 04 FF 01 FF 02 FE 03 FD 04 FC 05 FB EF",
    );
  });

  test("5.8 legacy EQ preset sets all gains to 7F", () => {
    expect(hex(encodeCommand(OP.SetSysInfo, SN, legacyEqSetParams(2)))).toBe(
      "FE DC BA C0 08 00 0F 11 FF 0C 04 02 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F EF",
    );
  });
});

describe("LTV", () => {
  test("len counts the type byte", () => {
    expect(hex(packLtv(8, [1]))).toBe("02 08 01");
  });

  test("sequence", () => {
    const items = parseLtvs(fromHex("02 08 01 03 01 41 42"));
    expect(items.map((item) => item.attr)).toEqual([8, 1]);
    expect(hex(items[1]!.value)).toBe("41 42");
  });

  test("zero length stops", () => {
    expect(parseLtvs(fromHex("00 08 01"))).toEqual([]);
  });

  test("truncated entry stops", () => {
    expect(parseLtvs(fromHex("05 08 01"))).toEqual([]);
  });
});

describe("target info", () => {
  test("parses the attributes this app uses", () => {
    const payload = concat(
      fromHex("02 00 21"), // protocol V_2.1
      fromHex("05 01 50 08 10 01"), // battery, volume, max, sync
      fromHex("07 02 84 AC 60 DA 8D 2C"), // EDR
      fromHex("03 05 20 50"), // version 0x2050
      fromHex("02 06 02"), // SDK
      fromHex("04 08 00 00 01"), // single bank, no bootloader, way 1
      fromHex("03 09 00 00"), // no mandatory upgrade
      fromHex("07 0A 05 D6 00 01 00 02"), // vid pid uid
      fromHex("05 0D 02 12 02 12"), // MTUs
      fromHex("08 11 00 11 22 33 44 55 66"), // BLE only flag and address
      fromHex("02 13 03"), // MD5 + game mode
    );
    const info = parseTargetInfo(payload);
    expect(info.protocolVersion).toBe("V_2.1");
    expect(info.battery).toBe(0x50);
    expect(info.volumeSync).toBe(true);
    expect(info.edrAddress).toBe("84:AC:60:DA:8D:2C");
    expect(info.versionCode).toBe(0x2050);
    expect(info.versionName).toBe("V_2.0.5.0");
    expect(info.sdkType).toBe(2);
    expect(info.doubleBackup).toBe(false);
    expect(info.singleBackupOtaWay).toBe(1);
    expect(info.mandatoryUpgrade).toBe(0);
    expect(info.vid).toBe(0x05d6);
    expect(info.pid).toBe(1);
    expect(info.uid).toBe(2);
    expect(info.sendMtu).toBe(530);
    expect(info.bleOnly).toBe(false);
    expect(info.bleAddress).toBe("11:22:33:44:55:66");
    expect(info.supportsMd5).toBe(true);
    expect(info.gameMode).toBe(true);
  });

  test("attr 1 with 3 bytes has no sync flag", () => {
    const info = parseTargetInfo(fromHex("04 01 50 08 10"));
    expect(info.maxVolume).toBe(0x10);
    expect(info.volumeSync).toBeUndefined();
  });

  test("zero length stops parsing", () => {
    expect(parseTargetInfo(fromHex("00 01 02 06 02"))).toEqual({});
  });

  test("an entry past the end stops parsing", () => {
    expect(parseTargetInfo(fromHex("02 06 02 09 05 20"))).toEqual({ sdkType: 2 });
  });

  test("an empty entry is skipped", () => {
    expect(parseTargetInfo(fromHex("01 06 02 06 02"))).toEqual({ sdkType: 2 });
  });
});

describe("device notifications", () => {
  test("op 0x09 public attrs", () => {
    const update = parseSysInfoUpdate(
      concat(
        fromHex("FF 02 01 07"),
        fromHex("0C 04 FF 01 02 03 04 05 FB FA F9 F8 F7"),
        fromHex("02 06 01"),
      ),
    )!;
    expect(update.volume).toBe(7);
    expect(update.deviceMode).toBe(1);
    expect(update.legacyEq).toEqual({ mode: 0xff, gains: [1, 2, 3, 4, 5, -5, -6, -7, -8, -9] });
  });

  test("op 0x09 music function keeps raw attrs", () => {
    const update = parseSysInfoUpdate(fromHex("01 02 02 01"))!;
    expect(update.func).toBe(1);
    expect(update.attrs).toHaveLength(1);
    expect(update.volume).toBeUndefined();
  });

  test("op 0xC2", () => {
    const info = parseAdvNotify(fromHex("05 D6 00 01 00 02 13 84 AC 60 DA 8D 2C 01 B2 3C 46 09"))!;
    expect(info.vid).toBe(0x05d6);
    expect(info.chipType).toBe(1);
    expect(info.version).toBe(3);
    expect(info.edrAddress).toBe("84:AC:60:DA:8D:2C");
    expect(info.left).toEqual({ percent: 50, charging: true, available: true });
    expect(info.box.percent).toBe(70);
    expect(info.sequence).toBe(9);
  });

  test("op 0xC2 needs 18 bytes", () => {
    expect(parseAdvNotify(new Uint8Array(17))).toBeNull();
  });
});

describe("ADV info", () => {
  test("in-ear is on for 1 and off for 2, beside other attributes", () => {
    expect(parseAdvInfo(fromHex("03 00 32 3C 02 08 01")).inEar).toBe(true);
    expect(parseAdvInfo(fromHex("02 08 02")).inEar).toBe(false);
    expect(parseAdvInfo(fromHex("03 00 32 3C 02 08 02")).attrs.map((a) => a.attr)).toEqual([0, 8]);
  });

  test("anything else proves nothing", () => {
    expect(parseAdvInfo(new Uint8Array()).inEar).toBeNull();
    expect(parseAdvInfo(fromHex("03 00 32 3C")).inEar).toBeNull();
    expect(parseAdvInfo(fromHex("02 08 00")).inEar).toBeNull();
    expect(parseAdvInfo(fromHex("02 08 FF")).inEar).toBeNull();
    expect(parseAdvInfo(fromHex("01 08")).inEar).toBeNull();
  });
});
