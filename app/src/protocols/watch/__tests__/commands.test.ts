import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "../../../lib/bytes";
import { type Outbound, toPackets } from "../command";
import * as alarms from "../commands/alarms";
import * as faces from "../commands/faces";
import * as fitness from "../commands/fitness";
import * as health from "../commands/health";
import * as menstrual from "../commands/menstrual";
import * as music from "../commands/music";
import * as notify from "../commands/notifications";
import * as settings from "../commands/settings";
import * as weather from "../commands/weather";
import * as workouts from "../commands/workouts";
import { WatchParameterError } from "../errors";
import { Reassembler } from "../framing";
import { checkFirmware, compareFirmwareVersions, parseFirmwareRelease } from "../firmware";

/** Single-packet bytes. */
const bytes = (out: Outbound) => (out.kind === "short" ? hex(out.bytes) : "not short");
const wire = (out: Outbound, maxPacket = 244) => toPackets(out, maxPacket).map((p) => hex(p));
const data = (out: Outbound) => (out.kind === "frag" ? hex(out.data) : "not fragmented");

/** Feeds raw packets to a reassembler and returns the message. */
function message(...raw: string[]) {
  const r = new Reassembler();
  let last = null;
  for (const packet of raw) last = r.feed(fromHex(packet)) ?? last;
  if (!last) throw new Error("no message");
  return last;
}

describe("time", () => {
  test("spec 5a.1 example", () => {
    const cmd = settings.setTimeClock({ timeSeconds: 1700000000, zoneHours: 6, zoneMinutes: 0 });
    expect(bytes(cmd.out)).toBe("01 A3 01 04 65 53 F1 00 10 02 86 00");
  });

  test("zone bytes", () => {
    const z = (h: number, m: number) =>
      bytes(settings.setTimeClock({ timeSeconds: 0, zoneHours: h, zoneMinutes: m }).out).slice(-5);
    expect(z(6, 0)).toBe("86 00");
    expect(z(0, 0)).toBe("80 00");
    expect(z(-3, 0)).toBe("03 00");
    expect(z(5, 30)).toBe("85 32");
    expect(z(5, 45)).toBe("85 4B");
    // A -00:30 zone is indistinguishable from +00:30 (spec 5a.1).
    expect(z(0, -30)).toBe("80 32");
  });

  test("spec 5d.5 zone split", () => {
    expect(settings.zoneFromOffsetSeconds(5.5 * 3600)).toEqual({ zoneHours: 5, zoneMinutes: 30 });
    const west = settings.zoneFromOffsetSeconds(-3.5 * 3600);
    expect(west.zoneHours).toBe(-3);
    expect(west.zoneMinutes).toBe(-30);
  });

  test("getTimeClock round trip", () => {
    expect(bytes(settings.getTimeClock().out)).toBe("01 A3 AA");
    const packet = fromHex("01 A3 AA 01 04 65 53 F1 00 10 02 86 32");
    expect(settings.decodeTimeClock(packet)).toEqual({
      timeSeconds: 1700000000,
      zoneHours: 6,
      zoneHundredths: 0x32,
    });
    expect(settings.decodeTimeClock(fromHex("01 A3 AA 10 02 03 00")).zoneHours).toBe(-3);
  });

  test("ack is matched on byte 2", () => {
    const cmd = settings.setTimeClock({ timeSeconds: 1, zoneHours: 0, zoneMinutes: 0 });
    expect(cmd.expect.test!(message("01 A3 01 00 00"))).toBe(true);
    expect(cmd.expect.test!(message("01 A3 AA 00 00"))).toBe(false);
  });

  test("setTimeDisplay", () => {
    expect(bytes(settings.setTimeDisplay(2).out)).toBe("01 A3 04 01 01 08 01 02");
    expect(bytes(settings.setTimeDisplay(1, 0).out)).toBe("01 A3 08 01 01");
    expect(bytes(settings.setTimeDisplay(2, settings.DATE_FORMAT.ddMmYyyy).out)).toBe(
      "01 A3 04 01 03 08 01 02",
    );
  });
});

describe("general settings", () => {
  test("short sets, spec 5a.3 table", () => {
    expect(bytes(settings.setScreenAutoLight(true).out)).toBe("01 A5 AB 01 01 01");
    expect(bytes(settings.resetFactory().out)).toBe("01 A5 AB 02 01 00");
    expect(bytes(settings.setCameraStatus(2).out)).toBe("01 A5 AB 03 01 02");
    expect(bytes(settings.setFindWear(1).out)).toBe("01 A5 AB 04 01 01");
    expect(bytes(settings.setFindMyPhone(2).out)).toBe("01 A5 AB 04 01 00");
    expect(bytes(settings.setDisconnectRemind(false).out)).toBe("01 A5 AB 05 01 00");
    expect(bytes(settings.setLanguage(2).out)).toBe("01 A5 AB 06 01 02");
    expect(bytes(settings.setLengthUnits(1).out)).toBe("01 A5 AB 07 01 01");
    expect(bytes(settings.setScreenOnDuration(10).out)).toBe("01 A5 AB 08 01 0A");
    expect(bytes(settings.setWeightUnit(1).out)).toBe("01 A5 AB 09 01 01");
    expect(bytes(settings.sendFindPhoneSwitchStatus(true).out)).toBe("01 A5 AB 0A 01 01");
    expect(bytes(settings.sendCameraPermission(true).out)).toBe("01 A5 AB 0B 01 01");
    expect(settings.setScreenAutoLight(true).expect).toEqual({ head: 0x01a5, flag: 0xab01 });
  });

  test("spec 5a.0 setLanguage(2, 0) fragmented example", () => {
    expect(wire(settings.setLanguageAndUnit(2, 0).out)).toEqual([
      "01 A5 AB AB 00 AB 06 01 02 AB 07 01 00",
      "01 A5 AB AB FD A7",
    ]);
  });

  test("permission list is always 7 bytes", () => {
    expect(bytes(settings.sendPermissionResultList([1]).out)).toBe("01 A5 AA 05 02 01 00");
  });

  test("query decoders", () => {
    expect(
      settings
        .queryDeviceSupportLanguage()
        .decode(message("01 A5 AA 03 00 09 01 02 05", "01 A5 AA 03 FD 00")),
    ).toEqual([1, 2, 5]);
    expect(settings.queryDeviceCurrentLanguage().decode(message("01 A5 AA 08 01 02"))).toBe(2);
    expect(settings.queryScreenOnDuration().decode(message("01 A5 AA 09 01 0A"))).toBe(10);
    expect(settings.getScreenAutoLightState().decode(message("01 A5 AA 06 01 01"))).toBe(true);
    expect(settings.getFindWearState().decode(message("01 A5 AA 07 01 02"))).toBe(2);
    expect(
      settings.decodeScreenOnDurationList(fromHex("01 A5 AA 0B 06 00 05 00 0A 00 0F")),
    ).toEqual([5, 10, 15]);
    expect(settings.queryJlLanguageSizeMax().decode(message("01 A5 AA 0D 02 01 00"))).toBe(256);
  });

  test("default configuration TLV", () => {
    const d = settings.decodeDefaultConfiguration(fromHex("01 01 01 02 01 00 07 01 01"));
    expect(d.sciSleep).toBe(true);
    expect(d.continuousHeartRate).toBe(false);
    expect(d.fitnessAge).toBe(true);
  });

  test("two-way settings", () => {
    expect(settings.decodeTwoWaySettings(fromHex("01 01 05 0E 01 01 11 01 02"))).toEqual({
      heartInterval: 5,
      raiseTheWristSwitch: 1,
      languageSetting: 2,
    });
  });

  test("battery TLV", () => {
    const info = settings.decodeBattery(fromHex("01 A4 AA 16 09 01 01 50 02 01 01 06 01 03"));
    expect(info.percents).toBe(0x50);
    expect(info.status).toBe(1);
    expect(info.lastChargedTime).toBe(3);
    expect(settings.getBatteryInfo().decode(message("01 A4 AA 16 03 01 01 64")).percents).toBe(100);
  });

  test("device info TLV", () => {
    const payload =
      "AA 01 06 01 02 03 0A 0B 0C " + // address
      "AA 15 07 56 30 30 32 34 36 34 " + // V002464
      "AA 0F 01 02 " +
      "AA 03 06 30 31 30 34 30 34";
    const info = settings.decodeDeviceInfo(fromHex(payload));
    expect(info.address).toBe("01:02:03:0A:0B:0C");
    expect(info.systemVersion).toBe("V002464");
    expect(info.otaArea).toBe(2);
    expect(info.deviceBtModel).toBe("010404");
    expect(settings.decodeDeviceInfo(fromHex("AA 01 02 01 02")).address).toBeUndefined();
  });
});

describe("DND", () => {
  const config = {
    allDay: false,
    timing: true,
    fromHour: 22,
    fromMinute: 0,
    toHour: 8,
    toMinute: 0,
    closeVibration: true,
    closeMessageRemind: true,
  };

  test("spec 5a.5 example and round trip", () => {
    const sent = bytes(settings.setDoNotDisturb(config).out);
    expect(sent).toBe("01 EA AB 01 08 00 01 16 00 08 00 01 01");
    expect(settings.decodeDoNotDisturb(fromHex(sent))).toEqual(config);
  });

  test("all day keeps the schedule bytes", () => {
    expect(bytes(settings.setDoNotDisturb({ ...config, allDay: true }).out)).toBe(
      "01 EA AB 01 08 01 01 16 00 08 00 01 01",
    );
  });

  test("short reply gives defaults", () => {
    expect(settings.decodeDoNotDisturb(fromHex("01 EA AA 01 02 01 00"))).toEqual(
      settings.DND_DEFAULTS,
    );
  });
});

describe("world clock", () => {
  test("spec 5a.7 example and round trip", () => {
    const encoded = settings.encodeWorldClockData([{ city: "Dhaka", offsetHours: 6 }]);
    expect(hex(encoded)).toBe("00 10 01 0A 00 44 00 68 00 61 00 6B 00 61 02 02 86 00");
    expect(settings.decodeWorldClocks(encoded)).toEqual([{ city: "Dhaka", offsetHours: 6 }]);
  });

  test("fractions and empties", () => {
    expect(hex(settings.encodeWorldClockData([]))).toBe("00 00");
    expect(hex(settings.encodeWorldClockData([{ city: "", offsetHours: 5.5 }]))).toBe(
      "00 06 01 00 02 02 85 32",
    );
    const west = settings.encodeWorldClockData([{ city: "", offsetHours: -3.5 }]);
    expect(hex(west)).toBe("00 06 01 00 02 02 03 32");
    expect(settings.decodeWorldClocks(west)[0]!.offsetHours).toBe(-3.5);
  });
});

describe("pairing", () => {
  test("spec 4.2 packets", () => {
    expect(bytes(settings.requestDevicePairing().out)).toBe("01 E7 AB 02 01 01");
    expect(bytes(settings.setHonorAccount("12345").out)).toBe("01 E7 AB 01 05 31 32 33 34 35");
    expect(settings.setHonorAccount("1").decode(message("01 E7 AB 01 01 02"))).toBe(2);
    expect(() => settings.setHonorAccount("")).toThrow(WatchParameterError);
  });

  test("spec 4.4 BT3", () => {
    expect(bytes(settings.queryDeviceBt3State().out)).toBe("01 EB AA 01");
    expect(bytes(settings.openDeviceBt3(true).out)).toBe("01 EB AB 02 01 01");
    const state = settings.decodeBt3State(
      fromHex(
        "00 01 01 00 A1 B2 C3 D4 E5 F6 57 41 54 43 48 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
      ),
    );
    expect(state).toEqual({
      switchOn: true,
      paired: true,
      connected: false,
      address: "A1:B2:C3:D4:E5:F6",
      name: "WATCH",
    });
    expect(settings.decodeBt3State(fromHex("00 00 00 00")).address).toBeUndefined();
  });
});

describe("notifications", () => {
  test("spec 5a.11 example", () => {
    const encoded = notify.encodeMessage({
      type: 7,
      title: "Bob",
      content: "Hello",
      sourcePackage: "com.x",
    });
    expect(hex(encoded)).toBe(
      "AB 03 0A 00 48 00 65 00 6C 00 6C 00 6F AB 06 0A 00 63 00 6F 00 6D 00 2E 00 78 AB 07 06 00 42 00 6F 00 62 AB 08 01 07 AB 09 01 01",
    );
  });

  test("all TLVs in spec order", () => {
    const encoded = notify.encodeMessage({
      type: 1,
      appName: "A",
      contact: "B",
      content: "C",
      id: 300,
      phoneNumber: "1",
      sourcePackage: "p",
      title: "T",
      vibrate: false,
    });
    expect(hex(encoded)).toBe(
      "AB 01 02 00 41 AB 02 02 00 42 AB 03 02 00 43 AB 04 01 2D AB 05 02 00 31 AB 06 02 00 70 AB 07 02 00 54 AB 08 01 01 AB 09 01 00",
    );
  });

  test("truncation at 244 bytes, CR and LF", () => {
    const long = notify.encodeMessage({ type: 4, content: "x".repeat(200) });
    expect(long[2]).toBe(244);
    expect(hex(long.subarray(3 + 232, 3 + 244))).toBe("00 78 00 78 00 78 00 2E 00 2E 00 2E");
    const exact = notify.encodeMessage({ type: 4, content: "x".repeat(122) });
    expect(exact[2]).toBe(244);
    expect(hex(exact.subarray(3 + 238, 3 + 244))).toBe("00 78 00 78 00 78");
    expect(hex(notify.encodeMessage({ type: 4, content: "a\r\nb" }).subarray(0, 11))).toBe(
      "AB 03 08 00 61 00 0A 00 0A 00 62",
    );
  });

  test("spec 5a.12 call example", () => {
    expect(data(notify.notifyIncomingCall("Bob", "123").out)).toBe(
      "AB 01 06 00 42 00 6F 00 62 AB 02 06 00 31 00 32 00 33",
    );
    expect(data(notify.notifyMissedCall("Bob", "").out)).toBe("AB 03 06 00 42 00 6F 00 62");
    expect(() => notify.notifyIncomingCall("", "")).toThrow(WatchParameterError);
    expect(bytes(notify.notifyAnswerCall().out)).toBe("01 C0 AB 05 01 01");
    expect(bytes(notify.notifyHangup().out)).toBe("01 C0 AB 05 01 00");
    expect(bytes(notify.setSmsReplyEnable(true).out)).toBe("01 C0 AB 09 01 01");
  });

  test("config commands", () => {
    expect(data(notify.setNotificationConfig(true, false).out)).toBe("AB 01 01 01 AB 02 01 00");
    expect(bytes(notify.setCallRemindEnable(true).out)).toBe("01 B2 AB 01 01 01");
    expect(bytes(notify.deleteMessage(9).out)).toBe("01 B2 AB 05 01 09");
  });

  test("message convention bitmap", () => {
    const bits = "00 ".repeat(17) + "00 00 05";
    const c = notify.decodeMessageConvention(fromHex(`AA 01 14 ${bits} AA 02 01 40 AA 03 01 01`));
    expect(c).toEqual({ messageTypes: [6, 51], maxLength: 64, encoding: 1 });
    expect(notify.decodeSupportMessageType(fromHex("01 B3 AA AA AA 01 01 01 AB 02 01 01"))).toEqual(
      [2, 1],
    );
  });

  test("spec 5a.12 contact example", () => {
    expect(hex(notify.encodeContactSegments([{ name: "Bob", phone: "123" }])[0]!)).toBe(
      "00 0E 06 00 31 00 32 00 33 06 00 42 00 6F 00 62",
    );
  });

  test("contact rules: fallback name, empty phone, cuts, segments", () => {
    expect(hex(notify.encodeContactSegments([{ name: "", phone: "1" }])[0]!)).toBe(
      "00 06 02 00 31 02 00 31",
    );
    expect(notify.encodeContactSegments([{ name: "x", phone: "" }])).toEqual([]);
    const seg = notify.encodeContactSegments([
      { name: "n".repeat(50), phone: "1".repeat(30) },
      { name: "y", phone: "" },
    ]);
    expect(seg[0]![2]).toBe(40);
    expect(seg[0]![3 + 40]).toBe(80);
    const many = Array.from({ length: 40 }, (_, i) => ({
      name: "n".repeat(20),
      phone: String(1000 + i),
    }));
    const parts = notify.encodeContactSegments(many);
    expect(parts.length).toBe(3);
    expect(parts[0]!.length - 2).toBeGreaterThanOrEqual(900);
  });

  test("spec 5a.12 SMS example and segments", () => {
    expect(hex(notify.encodeSmsReplySegments(["OK"])[0]!)).toBe("00 05 04 00 4F 00 4B");
    expect(notify.encodeSmsReplySegments(["", " "])).toEqual([]);
    expect(notify.encodeSmsReplySegments(["a".repeat(200)])[0]![2]).toBe(244);
    expect(
      notify.encodeSmsReplySegments(Array.from({ length: 5 }, () => "a".repeat(122))).length,
    ).toBe(2);
  });

  test("SOS data", () => {
    expect(hex(notify.encodeSosData([]))).toBe("00 00");
    expect(data(notify.syncSosCallInfo([{ name: "Bob", phone: "123" }]).out)).toBe(
      "00 0E 06 00 31 00 32 00 33 06 00 42 00 6F 00 62",
    );
  });
});

describe("alarms", () => {
  test("spec 5a.13 examples", () => {
    const encoded = alarms.encodeAlarmList([
      { index: 1, hour: 7, minute: 30, cycle: alarms.WEEK_CYCLE.workdays, enable: true },
      { index: 2, hour: 6, minute: 0, cycle: 0, enable: false, name: "Up" },
    ]);
    expect(hex(encoded.subarray(0, 25))).toBe(
      "AB 01 02 01 01 AB 02 02 01 3E AB 03 02 01 01 AB 04 03 01 07 1E AB 05 01 01",
    );
    expect(hex(encoded.subarray(25 + 21, 25 + 21 + 8))).toBe("AB 05 05 02 00 55 00 70");
  });

  test("always 5 slots, bad index dropped, first match wins", () => {
    expect(alarms.encodeAlarmList([]).length).toBe(25 * 5);
    const out = alarms.encodeAlarmList([
      { index: 9, hour: 1, minute: 1, cycle: 1, enable: true },
      { index: 1, hour: 1, minute: 0, cycle: 1, enable: true },
      { index: 1, hour: 2, minute: 0, cycle: 1, enable: true },
    ]);
    expect(out[19]).toBe(1);
    expect(out.length).toBe(25 * 5);
  });

  test("query records, one and two byte headers", () => {
    const first = "1F AA 01 01 01 AA 02 01 3E AA 03 01 01 AA 04 02 07 1E AA 05 04 00 55 00 70";
    const second = "83 00 AA 01 01 02 AA 02 01 00";
    expect(alarms.decodeAlarmList(fromHex(`${first} ${second}`))).toEqual([
      { index: 1, cycle: 62, enable: true, hour: 7, minute: 30, name: "Up" },
      { index: 2, cycle: 0, enable: false, hour: 0, minute: 0 },
    ]);
  });

  test("a truncated record stops", () => {
    expect(alarms.decodeAlarmList(fromHex("01 AA 01 05 01"))).toEqual([]);
  });
});

describe("weather", () => {
  const today = {
    unit: 0,
    aqi: 42,
    city: "Dhaka",
    current: 32,
    highest: 35,
    lowest: -5,
    code: 1,
    pm25: 12,
    publishTime: 1700000000,
    windDirection: 1,
    windLevel: 2,
    humidity: 50,
    uv: 5,
  };

  test("spec 5a.14 today example", () => {
    expect(hex(weather.encodeTodayWeather(today))).toBe(
      "AB 02 01 00 AB 04 02 00 2A AB 05 0A 00 44 00 68 00 61 00 6B 00 61 AB 06 02 00 20 AB 07 02 00 23 AB 08 02 FF FB AB 09 01 01 AB 0A 01 0C AB 0B 04 65 53 F1 00 AB 0C 02 01 02 AB 0F 02 32 05",
    );
  });

  test("empty city and clamp", () => {
    const out = hex(weather.encodeTodayWeather({ ...today, city: "", pm25: 300 }));
    expect(out).toContain("AB 05 00 AB 06");
    expect(out).toContain("AB 0A 01 FF");
  });

  test("spec 5a.14 future example", () => {
    const encoded = weather.encodeFutureWeather({
      updateTime: 1700000000,
      hours: [{ timestamp: 1700000000, code: 1, temperature: -5 }],
      days: [],
    });
    expect(hex(encoded)).toBe(
      "AB 0B 04 65 53 F1 00 AB 0D 0D 01 04 65 53 F1 00 02 01 01 03 02 FF FB",
    );
  });

  test("day entry is 50 bytes in spec order", () => {
    const encoded = weather.encodeFutureWeather({
      updateTime: 0,
      hours: [],
      days: [
        {
          timestamp: 4,
          highest: 30,
          lowest: 20,
          code: 3,
          moonPhase: 5,
          moonRise: 1,
          moonSet: 2,
          sunrise: 3,
          sunset: 7,
          humidity: 8,
          uv: 9,
        },
      ],
    });
    expect(hex(encoded.subarray(7))).toBe(
      "AB 0E 32 01 02 00 1E 02 02 00 14 03 01 05 04 04 00 00 00 01 05 04 00 00 00 02 06 01 03 07 04 00 00 00 03 08 04 00 00 00 07 09 04 00 00 00 04 0A 01 08 0B 01 09",
    );
  });

  test("other weather commands", () => {
    expect(bytes(weather.setTemperatureUnit(1).out)).toBe("01 E0 AB 02 01 01");
    expect(bytes(weather.setWeatherError(2).out)).toBe("01 E0 AB 03 01 02");
    expect(bytes(weather.setAtmospherePressure(1013, 1, 5).out)).toBe(
      "01 E0 AB 01 05 03 F5 01 00 05",
    );
    const support = weather.getFutureWeatherSupport();
    expect(support.decode(message("01 E0 AA 01 00"))).toEqual([0]);
    expect(support.decode(message("01 E0 AA 01 02 03 04"))).toEqual([3, 4]);
    expect(support.decode(message("01 E0 AA 01 03 03 04 05"))).toEqual([]);
  });

  test("QWeather mapping", () => {
    expect(weather.weatherCodeFromQWeather("100")).toBe(0);
    expect(weather.weatherCodeFromQWeather("153")).toBe(1);
    expect(weather.weatherCodeFromQWeather("305")).toBe(7);
    expect(weather.weatherCodeFromQWeather("502")).toBe(53);
    expect(weather.weatherCodeFromQWeather("999")).toBe(99);
    expect(weather.weatherCodeFromQWeather("sunny")).toBe(1);
  });
});

describe("music", () => {
  test("play info order and optional names", () => {
    expect(
      hex(
        music.encodeMusicPlayInfo({
          singer: "A",
          song: "B",
          playState: 3,
          maxVolume: 15,
          currentVolume: 7,
        }),
      ),
    ).toBe("AB 01 02 00 41 AB 02 02 00 42 AB 03 01 03 AB 04 01 0F AB 05 01 07");
    expect(hex(music.encodeMusicPlayInfo({ playState: 2, maxVolume: 1, currentVolume: 0 }))).toBe(
      "AB 03 01 02 AB 04 01 01 AB 05 01 00",
    );
  });

  test("fixed replies, spec 7.2", () => {
    expect(bytes(music.setResponseMusicControl().out)).toBe("01 E2 AB 07 01 01");
    expect(bytes(music.setMusicAppStatus().out)).toBe("01 E2 AB 06 01 01");
    expect(bytes(music.setMusicAppStatus(music.MUSIC_STATUS.noMusicPlaying).out)).toBe(
      "01 E2 AB 06 01 03",
    );
  });
});

describe("menstrual", () => {
  test("spec 5a.16 example", () => {
    const t = 0x6553f100;
    const encoded = menstrual.encodeMenstrualCycle({
      historyCycleSize: 1,
      futureCycleSize: 1,
      modifyTime: t,
      manualMenstrualDays: 5,
      manualCycleDays: 28,
      records: [
        {
          menstrualStart: t,
          menstrualEnd: t,
          fertileStart: t,
          fertileEnd: t,
          cycleDays: 28,
          isManual: true,
        },
      ],
    });
    expect(hex(encoded)).toBe(
      "01 01 65 53 F1 00 05 1C 65 53 F1 00 65 53 F1 00 65 53 F1 00 65 53 F1 00 1C 01",
    );
  });

  test("commands", () => {
    expect(
      bytes(
        menstrual.setMenstrualNotifyAbility([
          { ability: 1, enable: true },
          { ability: 2, enable: false },
        ]).out,
      ),
    ).toBe("01 E6 AB 01 06 01 01 01 02 01 00");
    expect(() => menstrual.setMenstrualNotifyAbility([])).toThrow(WatchParameterError);
    expect(bytes(menstrual.setAppMenstrualModifyTime(0x6553f100).out)).toBe(
      "01 E6 AB 02 04 65 53 F1 00",
    );
    expect(bytes(menstrual.notifyDeviceUpdateMenstrualData(1).out)).toBe("01 E6 AB 04 01 01");
    expect(bytes(menstrual.setAppMenstrualCapability(2).out)).toBe("01 E6 AB 05 01 02");
  });

  test("vendor cycle build, local-data 8", () => {
    const start = 1700000000;
    const c = menstrual.buildMenstrualCycle(start, 5, 28);
    const r = c.records[0]!;
    expect(r.menstrualEnd).toBe(start + 4 * 86400);
    expect(r.fertileStart).toBe(start + 9 * 86400);
    expect(r.fertileEnd).toBe(start + 19 * 86400);
    expect(c.modifyTime).toBe(start);
    // A long period overlaps the fertile window: menstrual days win.
    const overlap = menstrual.buildMenstrualCycle(start, 8, 24).records[0]!;
    expect(overlap.fertileStart).toBe(start + 8 * 86400);
    expect(overlap.fertileEnd).toBe(start + 15 * 86400);
  });
});

describe("health settings", () => {
  test("spec 5b heart rate interval example", () => {
    expect(wire(health.setHeartRateInterval(true, 60).out)).toEqual([
      "01 E1 AB AB 00 AB 02 01 01 AB 0B 01 3C",
      "01 E1 AB AB FD D4",
    ]);
    expect(bytes(health.setHeartRateInterval(true, 0).out)).toBe("01 E1 AB 02 01 01");
    expect(health.setHeartRateInterval(true, 60).expect.fdOnly).toBe(true);
  });

  test("spec 5b stress interval example", () => {
    expect(wire(health.setAutoStress(true, 30).out)).toEqual([
      "01 E1 AB AB 00 AB 07 01 01 AB 0D 01 1E",
      "01 E1 AB AB FD F5",
    ]);
    expect(bytes(health.setAutoStress(false, 0).out)).toBe("01 E1 AB 07 01 00");
    expect(data(health.setAutoStress(true, 360).out)).toBe("AB 07 01 01 AB 0D 01 FF");
  });

  test("spec 5b zone example", () => {
    const z = {
      warmUpRate: 0x32,
      fatBurnRate: 0x3c,
      aerobicRate: 0x46,
      anaerobicRate: 0x11,
      lowerLimitRate: 0x64,
      upperLimitRate: 0xb4,
      rateWarnSwitch: true,
      rateWarnMaxRate: 0xbe,
      heartRateType: 0,
      maxHeartRate: 0xbe,
      restHeartRate: 0x3c,
      aerobicBase: 0x6e,
      aerobicAdvance: 0x82,
      lacticAcid: 0x8c,
      anaerobicBase: 0x96,
      anaerobicAdvance: 0x5a,
    };
    expect(wire(health.setHeartRateZone(z).out)).toEqual([
      "01 E1 AB 08 00 30 01 01 32 02 01 3C 03 01 46 04 01 5A 05 01 64 06 01 B4 07 01 01 08 01 BE 09 01 00 0A 01 BE 0B 01 3C 0C 01 6E 0D 01 82 0E 01 8C 0F 01 96 10 01 5A",
      "01 E1 AB 08 FD 30",
    ]);
  });

  test("reminders, spec 5b and 6a.8", () => {
    expect(bytes(health.setHighestRemind({ enable: true, limit: 160 }).out)).toBe(
      "01 E1 AB 03 02 01 A0",
    );
    expect(bytes(health.setLowestRemind({ enable: false, limit: 60 }).out)).toBe(
      "01 E1 AB 04 02 00 3C",
    );
    expect(bytes(health.setAutoMoodInterval(360).out)).toBe("01 E1 AB 0F 02 01 68");
    expect(health.decodeRemind(fromHex("01 E1 AA 15 02 01 A0"))).toEqual({
      enable: true,
      limit: 160,
    });
    expect(health.decodeRemind(fromHex("01 E1 AA 15 02 01"))).toEqual({ enable: false, limit: 0 });
    expect(bytes(health.setBloodOxygenLowestRemind({ enable: true, limit: 90 }).out)).toBe(
      "01 C4 AB 04 02 01 5A",
    );
    expect(bytes(health.setBloodOxygenLowestRemind({ enable: false, limit: 90 }).out)).toBe(
      "01 C4 AB 04 02 00 5A",
    );
    expect(health.decodeBloodOxygenRemind(fromHex("01 C4 AA 03 02 01 5A"))).toEqual({
      enable: true,
      limit: 90,
    });
  });

  test("sedentary, spec 6a.8 example and round trip", () => {
    const r = {
      enable: true,
      intervalMinutes: 60,
      fromHour: 9,
      fromMinute: 0,
      toHour: 22,
      toMinute: 0,
      cycle: 0x7f,
    };
    const sent = bytes(health.setActivityRemind(r).out);
    expect(sent).toBe("01 C4 AB 01 08 01 00 3C 09 00 16 00 7F");
    expect(health.decodeActivityRemind(fromHex(sent))).toEqual(r);
    expect(health.decodeActivityRemind(fromHex("01 C4 AA 01 03 00 00 3C"))).toEqual({
      enable: false,
      intervalMinutes: 60,
      fromHour: 0,
      fromMinute: 0,
      toHour: 0,
      toMinute: 0,
      cycle: 0,
    });
  });

  test("value reader, spec 5b", () => {
    const q = health.queryHeartRateInterval();
    expect(q.decode(message("01 E1 AA 0B 00"))).toBe(0);
    expect(q.decode(message("01 E1 AA 0B 01 3C"))).toBe(60);
    expect(q.decode(message("01 E1 AA 0B 02 01 68"))).toBe(360);
    expect(q.decode(message("01 E1 AA 0B 03 01 00 00"))).toBe(65536);
    expect(q.decode(message("01 E1 AA 0B 05 00 00 00 05 09"))).toBe(5);
    expect(health.queryContinuousHeartRate().decode(message("01 E1 AA 10 01 01"))).toBe(true);
    expect(health.queryContinuousBloodOxygen().decode(message("01 E1 AA 11 01 00"))).toBe(false);
  });

  test("switch set bytes", () => {
    expect(bytes(health.setAutoHeartRate(true).out)).toBe("01 E1 AB 01 01 01");
    expect(bytes(health.setContinuousHeartRate(true).out)).toBe("01 E1 AB 02 01 01");
    expect(bytes(health.setContinuousBloodOxygen(true).out)).toBe("01 C4 AB 03 01 01");
    expect(bytes(health.setSciSleep(false).out)).toBe("01 C4 AB 02 01 00");
    expect(bytes(health.setAutoMoodEnable(true).out)).toBe("01 E1 AB 0E 01 01");
    expect(bytes(health.setAutoBpEnable(true).out)).toBe("01 E1 AB 10 01 01");
    expect(bytes(health.setAutoBpInterval(30).out)).toBe("01 E1 AB 11 02 00 1E");
    expect(bytes(health.setAutoOxygenInterval(60).out)).toBe("01 E1 AB 0C 01 3C");
    expect(bytes(health.setRestHeartRateMeasureType(1).out)).toBe("01 E1 AB 09 01 01");
    expect(bytes(health.setRestHeartRateMeasureType2(1).out)).toBe("01 E1 AB 0A 01 01");
    expect(bytes(health.setPhoneState(true).out)).toBe("01 C4 AB 06 01 01");
    expect(
      bytes(
        health.setPaceZoneConfig({
          easy: 600,
          marathon: 500,
          lacticAcid: 400,
          anaerobic: 300,
          highIntensity: 200,
          upperHighIntensity: 101,
        }).out,
      ),
    ).toBe("01 C4 AB 05 0C 01 2C 00 FA 00 C8 00 96 00 64 00 32");
  });

  test("spec 5b warning example", () => {
    const cmd = health.getWarningEvent(0x69000000, 0x69010000, 5);
    expect(bytes(cmd.out)).toBe("01 E1 AA 01 09 69 00 00 00 69 01 00 00 01");
    expect(
      cmd.decode(
        message(
          "01 E1 AA 01 00 00 00 69 00 00 00 69 00 00 78 7E 96 78 00 02 69 00 00 00 7E 69 00 00 78 96",
          "01 E1 AA 01 FD FD 00",
        ),
      ),
    ).toEqual({
      eventType: 0,
      records: [
        {
          startTime: 0x69000000,
          endTime: 0x69000078,
          minHeartRate: 0x7e,
          maxHeartRate: 0x96,
          warningLimit: 0x78,
          samples: [
            { timestamp: 0x69000000, heartRate: 0x7e },
            { timestamp: 0x69000078, heartRate: 0x96 },
          ],
        },
      ],
    });
  });

  test("spec 5b stress example", () => {
    const cmd = health.getStressHistory(0x69000000, 0x69015180);
    expect(bytes(cmd.out)).toBe("01 E1 AA 02 08 69 00 00 00 69 01 51 80");
    const m = message("01 E1 AA 02 00 00 08 69 00 00 00 02 D0 00 2A", "01 E1 AA 02 FD D1");
    expect(m.xorOk).toBe(true);
    expect(cmd.decode(m)).toEqual([{ timestamp: 0x6900a8c0, stress: 42 }]);
  });

  test("stress guards", () => {
    expect(health.decodeStressHistory(new Uint8Array())).toEqual([]);
    expect(health.decodeStressHistory(fromHex("69 00 00 00 00 00 01"))).toEqual([]);
    expect(health.decodeStressHistory(fromHex("69 00 00 00 02 D0 00"))).toEqual([]);
  });
});

describe("goals and user", () => {
  test("spec 6a.8 goal example", () => {
    expect(wire(fitness.setMotionGoal({ steps: 8000, calories: 300, distance: 5000 }).out)).toEqual(
      [
        "01 C1 AB AB 00 AB 01 01 01 AB 02 01 01 AB 03 02 1F 40 AB 04 02 01 2C AB 05 02 13 88 AB 06 02 0E 10",
        "01 C1 AB AB FD 30",
      ],
    );
  });

  test("goal clamps to 16 bits", () => {
    expect(hex(fitness.encodeMotionGoal({ steps: 70000, calories: 0, distance: 0 }))).toContain(
      "AB 03 02 FF FF",
    );
  });

  test("user layout and clamps", () => {
    const out = fitness.encodeUserProfile({
      gender: fitness.GENDER.female,
      age: 30,
      heightCm: 170,
      weightKg: 60,
      birthYear: 1995,
      birthMonth: 6,
      birthDay: 15,
    });
    expect(hex(out)).toBe(
      "AB 01 01 1E AB 02 04 07 CB 06 0F AB 03 01 02 AB 04 01 AA AB 05 01 00 AB 06 04 00 00 00 00 AB 07 01 00 AB 08 01 00 AB 09 01 3C",
    );
    const low = hex(fitness.encodeUserProfile({ gender: 1, heightCm: 10, weightKg: 400 }));
    expect(low).toContain("AB 01 01 14");
    expect(low).toContain("AB 04 01 43");
    expect(low).toContain("AB 09 01 FF");
  });
});

describe("watch faces", () => {
  test("params TLV", () => {
    const p = faces.decodeWatchFaceParams(
      fromHex(
        "AA 01 05 31 2E 30 2E 30 AA 02 02 02 1C AA 03 02 02 1C AA 05 01 01 AA 07 03 02 00 28 AA 08 04 00 20 00 00 AA 09 01 03 AA 0D 01 01",
      ),
    );
    expect(p.maxWatchFaceVersion).toBe("1.0.0");
    expect(p.width).toBe(540);
    expect(p.height).toBe(540);
    expect(p.supportSort).toBe(true);
    expect(p.screenType).toBe(2);
    expect(p.screenCorner).toBe(40);
    expect(p.maxFileSize).toBe(0x200000);
    expect(p.watchFaceCount).toBe(3);
    expect(p.watchFaceExtinguishCount).toBe(1);
  });

  test("spec 5c.2 list example", () => {
    expect(faces.decodeWatchFaceList(fromHex("09 00 00 04 D2 31 2E 30 2E 30 05"), 10)).toEqual([
      { id: "1234", version: "1.0.0", type: 5 },
    ]);
  });

  test("zero size params count as no answer", () => {
    const q = faces.getWatchFaceParams();
    expect(() => q.decode(message("01 E3 AA AA 00 AA 02 02 00 00", "01 E3 AA AA FD 00"))).toThrow();
  });

  test("18-byte records", () => {
    const list = faces.decodeWatchFaceList(
      fromHex("01 00 00 04 D2 31 2E 30 2E 30 05 2F 66 61 63 65 00 00 00"),
      18,
    );
    expect(list[0]!.watchPath).toBe("/face");
  });

  test("spec 5c.2 delete example", () => {
    expect(bytes(faces.applyWatchFace("1234", "1.0.0", faces.FACE_OPERATE.delete).out)).toBe(
      "01 E3 AB 05 0A 00 00 04 D2 31 2E 30 2E 30 02",
    );
    expect(bytes(faces.applyWatchFace("1234", "", faces.FACE_OPERATE.apply).out)).toBe(
      "01 E3 AB 05 0A 00 00 04 D2 31 2E 30 2E 30 01",
    );
  });

  test("negative ids round trip through the signed decimal", () => {
    const [face] = faces.decodeWatchFaceList(fromHex("00 FF FF FF FE 31 2E 30 2E 30 04"), 10);
    expect(face!.id).toBe("-2");
    expect(bytes(faces.applyWatchFace(face!.id, "1.0.0", 2).out)).toContain("0A FF FF FF FE");
  });

  test("spec 5c.2 sort data", () => {
    expect(hex(faces.encodeFaceSort(["1", "2"]))).toBe("08 00 00 00 01 00 00 00 02");
    expect(() => faces.encodeFaceSort([])).toThrow(WatchParameterError);
  });

  test("spec 5c.2 image face data", () => {
    expect(hex(faces.encodeImageFaceConfig(faces.VENDOR_IMAGE_FACE))).toBe(
      "15 01 01 00 04 01 01 05 01 00 07 01 00 06 07 00 05 62 67 69 6D 67",
    );
  });

  test("image info TLV", () => {
    const info = faces.decodeImageFaceInfo(
      fromHex("00 01 01 05 02 01 01 03 01 02 04 01 01 05 01 00 06 07 00 05 62 67 69 6D 67"),
    );
    expect(info).toEqual({
      maxCount: 5,
      canIntellectColor: true,
      imageType: 2,
      positionIndex: 1,
      styleIndex: 0,
      images: [{ index: 0, name: "bgimg" }],
    });
  });

  test("spec 5c.5 header", () => {
    const header = faces.encodeImageFaceHeader({
      index: 0,
      name: "bgimg",
      width: 466,
      height: 466,
      compressedLength: 0x00012345,
      crc: 0xaabbccdd,
    });
    expect(hex(header)).toBe(
      "FF FF FF FF DD CC BB AA FF 00 62 67 69 6D 67 00 00 00 00 00 " +
        "00 00 00 00 00 00 00 00 00 00 05 FF FF FF FF FF FF FF FF FF " +
        "FF FF FF FF FF FF FF FF D2 01 D2 01 00 02 00 00 45 23 01 00 " +
        "02 01 00 00",
    );
  });

  test("CRC-32 check value", () => {
    expect(faces.crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  test("RGB565 little-endian, alpha ignored", () => {
    expect(
      hex(
        faces.rgbaToRgb565(
          Uint8Array.of(0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0x00, 0xff, 0x08, 0x04, 0x08, 0xff),
        ),
      ),
    ).toBe("00 F8 E0 07 21 08");
  });

  /** Reference LZ4 block decoder, only for round trips. */
  function lz4Decompress(block: Uint8Array): Uint8Array {
    const out: number[] = [];
    let p = 0;
    while (p < block.length) {
      const token = block[p++]!;
      let literals = token >> 4;
      if (literals === 15) {
        let b = 255;
        while (b === 255) {
          b = block[p++]!;
          literals += b;
        }
      }
      for (let i = 0; i < literals; i++) out.push(block[p++]!);
      if (p >= block.length) break;
      const offset = block[p]! | (block[p + 1]! << 8);
      p += 2;
      let length = token & 15;
      if (length === 15) {
        let b = 255;
        while (b === 255) {
          b = block[p++]!;
          length += b;
        }
      }
      length += 4;
      for (let i = 0; i < length; i++) out.push(out[out.length - offset]!);
    }
    return Uint8Array.from(out);
  }

  test("LZ4 block round trips", () => {
    const inputs = [
      new Uint8Array(0),
      Uint8Array.of(1, 2, 3),
      new Uint8Array(1000).fill(7),
      Uint8Array.from({ length: 5000 }, (_, i) => (i * i) % 251),
      Uint8Array.from({ length: 2000 }, (_, i) => Math.floor(i / 50) & 0xff),
    ];
    for (const input of inputs) {
      expect([...lz4Decompress(faces.lz4CompressBlock(input))]).toEqual([...input]);
    }
    expect(faces.lz4CompressBlock(new Uint8Array(1000)).length).toBeLessThan(30);
  });

  test("payload framing", () => {
    const payload = faces.buildImageFacePayload(new Uint8Array(40), 2, 10);
    expect(payload[48]).toBe(2);
    expect(payload[50]).toBe(10);
    expect(() => faces.buildImageFacePayload(new Uint8Array(3), 2, 2)).toThrow(WatchParameterError);
  });
});

describe("GPS commands", () => {
  test("params TLV layout", () => {
    const out = workouts.encodeGpsParams([
      {
        speed: 300,
        distance: 10,
        altitude: -2,
        totalDistance: 100,
        startTime: 1,
        endTime: 2,
        latitude: 23.5,
        longitude: -90,
        bearing: 15,
        accuracy: 500,
      },
    ]);
    expect(hex(out)).toBe(
      "01 01 FF 02 02 00 0A 03 02 FF FE 04 04 00 00 00 64 05 04 00 00 00 01 06 04 00 00 00 02 " +
        "07 04 0E 01 D0 C0 08 04 CA 5B 17 00 09 04 0E 01 D0 C0 0A 04 CA 5B 17 00 0B 02 00 0F 0C 02 01 F4",
    );
  });

  test("coordinates", () => {
    expect(bytes(workouts.sendGpsCoordinates(1, -1, 1).out)).toBe(
      "01 E9 AB 02 0C 00 00 00 01 FF 67 69 80 00 98 96 80",
    );
  });

  test("spec 5c.8 ephemeris payload", () => {
    const out = workouts.encodeEphemerisPayload([
      { name: "gps1", data: new Uint8Array(100).fill(9) },
    ]);
    expect(hex(out.subarray(0, 15))).toBe("00 09 04 67 70 73 31 00 00 00 64 00 00 00 64");
    expect(out.length).toBe(115);
  });
});

describe("firmware", () => {
  test("version check", () => {
    expect(compareFirmwareVersions("V002464", "V002470")).toBeLessThan(0);
    expect(compareFirmwareVersions("1.0.2", "1.0.2")).toBe(0);
    const release = parseFirmwareRelease({
      firmwareUrl: "u",
      currentVersion: "V002470",
      remarks: "r",
    });
    expect(checkFirmware("V002464", release)).toEqual({
      current: "V002464",
      latest: "V002470",
      updateAvailable: true,
      remarks: "r",
    });
    expect(checkFirmware("V002464", null).updateAvailable).toBe(false);
    expect(parseFirmwareRelease(null)).toBeNull();
    expect(parseFirmwareRelease({ firmwareUrl: 1 })).toBeNull();
  });
});
