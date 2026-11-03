import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "../../../lib/bytes";
import { toPackets } from "../command";
import * as w from "../commands/workouts";
import { decodeDeviceEvents, type DeviceEvent, NOTIFY_TYPE } from "../events";
import { Reassembler } from "../framing";
import { S7_CAPABILITIES } from "../capabilities";

const bytes = (c: { out: Parameters<typeof toPackets>[0] }) =>
  toPackets(c.out, 244).map((p) => hex(p));

function feed(...raw: string[]) {
  const r = new Reassembler();
  let last = null;
  for (const p of raw) last = r.feed(fromHex(p)) ?? last;
  return last!;
}

const events = (...raw: string[]): DeviceEvent[] => decodeDeviceEvents(feed(...raw));
const one = (...raw: string[]) => events(...raw)[0]!;

describe("records", () => {
  test("spec 6b list example", () => {
    expect(bytes(w.getRecordList(0x65000000, 0x65010000))).toEqual([
      "01 E8 AA 01 08 65 00 00 00 65 01 00 00",
    ]);
    const m = feed("01 E8 AA 01 00 00 00 01 00 07 00 03 01 00 00 02", "01 E8 AA 01 FD FD 00");
    expect(w.decodeRecordList(m.payload)).toEqual([
      { id: 7, pages: 3, paceIndex: 1, sectionIndex: 0, bloodOxygen: 0, number: 2 },
    ]);
    expect(w.decodeRecordList(new Uint8Array())).toEqual([]);
  });

  test("summary tags by number", () => {
    const s = w.decodeRecordSummary(
      fromHex("01 02 00 07 05 01 2A 06 02 03 E8 13 01 01 4B 02 01 2C 51 01 03"),
    );
    expect(s).toEqual({ id: 7, calorie: 42, distance: 1000, type: 1, avgPace: 300, floorsDown: 3 });
    expect(w.decodeRecordSummary(fromHex("4A 01 05"))).toEqual({});
  });

  test("spec 6b sample examples", () => {
    const a = w.decodeWorkoutSample(fromHex("88 10 5A 01 2C"), 0);
    expect(a.sample.heartRate).toBe(90);
    expect(a.sample.pace).toBe(300);
    expect(a.next).toBe(5);
    const b = w.decodeWorkoutSample(fromHex("09 1E 5A"), 0);
    expect(b.sample.speed).toBe(30);
    expect(b.sample.heartRate).toBe(90);
    expect(b.next).toBe(3);
  });

  test("sample widths: elevation sign, bit 11 skip, bits 13-15 consume nothing", () => {
    const s = w.decodeWorkoutSample(fromHex("90 28 FF FE 09 01"), 0);
    expect(s.sample.elevation).toBe(-2);
    expect(s.sample.heartRate).toBe(0);
    // mask 0x2890: bits 4, 7, 11, 13.
    expect(s.next).toBe(5);
    expect(() => w.decodeWorkoutSample(fromHex("10 01"), 0)).toThrow(RangeError);
  });

  test("detail page", () => {
    expect(bytes(w.getRecordDetail(7, 1))).toEqual(["01 E8 AA 03 05 00 07 00 01 00"]);
    const page = w.decodeRecordDetail(
      fromHex("00 07 00 01 05 65 00 00 00 09 1E 5A 88 10 5A 01 2C"),
    );
    expect(page.id).toBe(7);
    expect(page.page).toBe(1);
    expect(page.interval).toBe(5);
    expect(page.samples.length).toBe(2);
  });

  test("pace uses the intended offsets", () => {
    expect(bytes(w.getWorkoutPace(7, 1))).toEqual(["01 E8 AA 04 03 00 07 01"]);
    expect(w.decodeWorkoutPace(fromHex("00 07 01 0A 00 F0 00 05 00 09"))).toEqual({
      recordId: 7,
      paceIndex: 1,
      entries: [{ distance: 10, unit: 0, pace: 240, pointIndex: 5, distanceTail: 9 }],
    });
  });
});

describe("GPS track", () => {
  test("request has a 2-byte length", () => {
    expect(bytes(w.downloadRecordGpsFile(7, 60000))).toEqual(["01 E8 AA 09 00 02 00 07"]);
  });

  test("points close on tag 13 and timeStamp accumulates", () => {
    const lat = "07 04 0E 01 D0 C0";
    const lon = "08 04 CA 5B 17 00";
    const buffer = fromHex(
      `65 00 00 00 65 00 00 64 00 00 00 20 ${lat} ${lon} 03 02 FF FE 0D 01 03 ${lat} 0D 01 02 01 01 09`,
    );
    const track = w.decodeGpsTrack(buffer)!;
    expect(track.startTime).toBe(0x65000000);
    expect(track.fileSize).toBe(32);
    expect(track.points.length).toBe(2);
    expect(track.points[0]!.latitude).toBeCloseTo(23.5);
    expect(track.points[0]!.longitude).toBeCloseTo(-90);
    expect(track.points[0]!.altitude).toBe(-2);
    expect(track.points[0]!.time).toBe(0x65000000 + 3);
    expect(track.points[1]!.time).toBe(0x65000000 + 5);
    expect(track.points[1]!.longitude).toBe(0);
  });

  test("no track", () => {
    expect(w.decodeGpsTrack(new Uint8Array())).toBeNull();
    expect(w.decodeGpsTrack(fromHex("01 02 03 04"))).toBeNull();
  });
});

describe("operator", () => {
  test("spec 6b setDeviceOperator example at MTU 20", () => {
    const c = w.setDeviceOperator({
      operatorType: 1,
      sportType: 1,
      workoutType: 1,
      operationTime: 0x6731c000,
      startTime: 0x6731c000,
      goalDistance: 5000,
      forbidPause: true,
    });
    expect(toPackets(c.out, 20).map((p) => hex(p))).toEqual([
      "01 E5 AB AB 00 AB 02 01 01 AB 03 01 01 AB 04 04 00 00 00 00",
      "01 E5 AB AB 01 AB 05 01 01 AB 06 04 67 31 C0 00 AB 07 0F 01",
      "01 E5 AB AB 02 03 00 13 88 02 03 00 00 00 03 03 00 00 00 AB",
      "01 E5 AB AB 03 08 01 00 AB 09 04 67 31 C0 00 AB 0A 01 00 AB",
      "01 E5 AB AB 04 0B 01 01",
      "01 E5 AB AB FD 72",
    ]);
  });

  test("payload is always 63 bytes and goals clamp to 24 bits", () => {
    expect(w.encodeDeviceOperator({ operatorType: 2 }).length).toBe(63);
    expect(hex(w.encodeDeviceOperator({ operatorType: 1, goalDistance: 1 << 25 }))).toContain(
      "01 03 FF FF FF",
    );
  });

  test("state TLV", () => {
    expect(
      w.decodeOperatorState(fromHex("AB 01 01 01 AB 02 01 05 AB 03 01 01 AB 05 01 23")),
    ).toEqual({
      monitorState: 1,
      operatorType: 5,
      sportType: 1,
      startDate: 0,
      workoutType: 35,
    });
  });

  test("spec 7.3 state map", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(w.sportStateOf)).toEqual([0, 1, 2, 3, 0, 1, 2, 0, 4]);
  });

  test("small commands", () => {
    expect(bytes(w.setIsOpenWorkoutOperatorReport(true))).toEqual(["01 E8 AB 02 01 01"]);
    expect(bytes(w.setWorkoutAbility(1, true))).toEqual(["01 E8 AB 03 02 01 01"]);
    expect(w.getWorkoutAbility().decode(feed("01 E8 AA 07 01 1F"))).toBe(31);
  });
});

describe("realtime", () => {
  test("always 33 TLVs, 122 bytes, with the malformed tag 0x22", () => {
    const out = w.encodeWorkoutRealTimeData({ fatCalorie: 0x01020304, altitude: -2 });
    expect(out.length).toBe(122);
    expect(hex(out.subarray(-6))).toBe("22 01 01 02 03 04");
    expect(hex(w.encodeWorkoutRealTimeData({ workoutDuration: 3600 }).subarray(0, 6))).toBe(
      "01 04 00 00 0E 10",
    );
  });

  test("spec 6b report example", () => {
    const m = feed("01 E8 AC 02 00 01 04 00 00 0E 10 02 01 5A", "01 E8 AC 02 FD 05");
    expect(m.xorOk).toBe(true);
    expect(w.decodeRealTimeReport(m.payload)).toEqual({ duration: 3600, heartRate: 90 });
    const e = decodeDeviceEvents(m)[0]!;
    expect(e.type).toBe("workoutRealTimeReport");
    expect(e.notifyType).toBe(5905);
  });

  test("spec 7.4 echo", () => {
    const echo = w.realTimeEcho({
      duration: 60,
      calorie: 1000,
      distance: 10000,
      avgPace: 300,
      heartRate: 120,
      totalAltitude: 5,
      performanceCondition: 7,
      operatorType: 1,
      cadence: 150,
      step: 200,
      fatBurnRate: 2,
      fatCalorie: 3,
      fatPercent: 4,
    });
    expect(echo.pace).toBe(300);
    expect(echo.avgPace).toBe(300);
    expect(echo.speed).toBe(33);
    expect(echo.avgSpeedNew).toBe(33);
    expect(echo.altitude).toBe(5);
    expect(echo.benefitIndex).toBe(7);
    expect(echo.steps).toBe(200);
    expect(echo.stepCadence).toBe(150);
    expect(echo.linkageSlurry).toBe(2);
    expect(echo.linkagePower).toBe(3);
    expect(echo.linkageResistanceLevel).toBe(4);
    expect(echo.linkageResistanceRange).toBe(3);
    expect(w.realTimeEcho({ avgPace: 0 }).speed).toBe(0);
  });
});

describe("sport list", () => {
  test("spec 6b example", () => {
    expect(bytes(w.setWorkoutManageInfo([1, 35]))).toEqual([
      "01 EC AB AB 00 AB 04 03 02 01 23",
      "01 EC AB AB FD 61",
    ]);
    expect(bytes(w.setWorkoutManageInfo([]))).toEqual(["01 EC AB AB 00 00", expect.any(String)]);
  });

  test("either ack flag counts", () => {
    const { expect: e } = w.setWorkoutManageInfo([1]);
    expect(e.test!(feed("01 EC AB AB FD 00"))).toBe(true);
    expect(e.test!(feed("01 EC AB 04 FD 00"))).toBe(true);
    expect(e.test!(feed("01 EC AB 05 FD 00"))).toBe(false);
  });

  test("query TLV skips the count byte", () => {
    const info = w.decodeWorkoutManageInfo(
      fromHex("AA 01 01 0A AA 02 01 02 AA 03 03 02 01 23 AA 04 02 01 01"),
      0xaa00,
    );
    expect(info).toEqual({
      maxCount: 10,
      minCount: 2,
      supportsSportsList: [1, 35],
      addedSportsList: [1],
    });
  });
});

describe("device events, spec 7", () => {
  test("every emitted constant is decodable", () => {
    expect(Object.keys(NOTIFY_TYPE).length).toBe(54);
  });

  const cases: [string, string[], unknown][] = [
    [
      "batteryReport",
      ["01 A4 AC 01 03 01 01 50"],
      {
        percents: 0x50,
        status: 0,
        otherPercents: 0,
        lastFullChargedTime: 0,
        lastChargedDurationTime: 0,
        lastChargedTime: 0,
      },
    ],
    ["cameraControl", ["01 A5 AC 01 01 02"], { instruction: 2 }],
    ["findMyPhone", ["01 A5 AC 02 01 01"], { ring: true }],
    ["findMyPhone", ["01 A5 AC 02 01 00"], { ring: false }],
    ["checkAppPermission", ["01 A5 AC 03 02 01 00"], { permissionResults: [1, 0] }],
    ["checkAppPermission", ["01 A5 AC 03 03 01 00 02"], { permissionResults: [] }],
    ["screenAutoLight", ["01 A5 AC 04 01 01"], { on: true }],
    ["findWearState", ["01 A5 AC 05 01 02"], { state: 2 }],
    ["timeFollowsApp", ["01 A5 AC 06 01 01"], { on: true }],
    ["languageFollowsApp", ["01 A5 AC 07 01 00"], { on: false }],
    ["deviceSetLanguage", ["01 A5 AC 08 01 02"], { language: 2 }],
    ["deviceScreenOnDuration", ["01 A5 AC 09 02 00 0A"], { seconds: 10 }],
    ["electronicCardActivation", ["01 A2 AC 01 01 01"], { operation: 1 }],
    ["incomingCallReject", ["01 C0 AC 01 04 00 31 00 32"], { number: "12" }],
    ["incomingCallReject", ["01 C0 AC 02 02 00 41"], { content: "A" }],
    [
      "incomingCallReject",
      ["01 C0 AC AC 00 AC 01 02 00 31 AC 02 02 00 41", "01 C0 AC AC FD 00"],
      { number: "1", content: "A" },
    ],
    ["incomingCallOperation", ["01 C0 AC 03 01 01"], { operation: 1 }],
    ["continuousBloodOxygen", ["01 C4 AC 02 01 01"], { enable: true }],
    ["bloodOxygenLowestRemind", ["01 C4 AC 03 02 01 5A"], { enable: true, limit: 90 }],
    ["fitnessDataUpdate", ["01 C5 AC AC 01 08"], { updateType: 8 }],
    ["otaConfirmDownload", ["01 C8 AC 01 01 01"], { networkConfirm: true }],
    ["jlOtaSecondMode", ["01 C8 AC 02 01 01"], { success: true }],
    [
      "deviceEventReport",
      ["01 D1 AC 01 02 03 04"],
      { eventType: 3, eventInfo: 4, raw: fromHex("01 D1 AC 01 02 03 04") },
    ],
    [
      "deviceEventReport",
      ["01 D1 AC 01 01 03"],
      { eventType: 3, eventInfo: 0, raw: fromHex("01 D1 AC 01 01 03") },
    ],
    // The S7's own layout (2026-11-03 log): not in the spec, kept raw.
    [
      "deviceEventReport",
      ["01 D1 AC 01 04"],
      { eventType: 0, eventInfo: 0, raw: fromHex("01 D1 AC 01 04") },
    ],
    ["atmosPressureRequired", ["01 E0 AC 01"], {}],
    ["weatherDataRequired", ["01 E0 AC 02"], {}],
    [
      "heartRateReport",
      ["01 E1 AC 03 0A 48 69 00 00 00 49 69 00 00 3C"],
      {
        samples: [
          { rate: 72, timestamp: 0x69000000 },
          { rate: 73, timestamp: 0x6900003c },
        ],
      },
    ],
    [
      "heartRateReport",
      ["01 E1 AC 03 05 C8 69 00 00 00"],
      { samples: [{ rate: 200, timestamp: 0x69000000 }] },
    ],
    ["heartRateHighestRemind", ["01 E1 AC 05 02 01 A0"], { enable: true, limit: 160 }],
    ["heartRateLowestRemind", ["01 E1 AC 06 02 00 3C"], { enable: false, limit: 60 }],
    ["heartRateInterval", ["01 E1 AC 07 01 3C"], { minutes: 60 }],
    ["oxygenInterval", ["01 E1 AC 08 02 01 68"], { minutes: 360 }],
    ["stressInterval", ["01 E1 AC 09 01 1E"], { minutes: 30 }],
    ["moodInterval", ["01 E1 AC 0A 01 1E"], { minutes: 30 }],
    ["autoBpInterval", ["01 E1 AC 0B 01 1E"], { minutes: 30 }],
    ["continuousHeartRate", ["01 E1 AC 0C 01 01"], { enable: true }],
    ["autoStressSwitch", ["01 E1 AC 0D 01 00"], { enable: false }],
    ["autoMoodSwitch", ["01 E1 AC 0E 01 01"], { enable: true }],
    ["autoBpSwitch", ["01 E1 AC 0F 01 01"], { enable: true }],
    ["musicDeviceControl", ["01 E2 AC 01 02 05 09"], { control: 5, volume: 9 }],
    ["musicDeviceControl", ["01 E2 AC 01 01 03"], { control: 3, volume: 0 }],
    ["musicAppStatus", ["01 E2 AC 03 01 01"], { status: 1 }],
    [
      "watchFaceReport",
      ["01 E3 AC 01 00 01 04 00 00 04 D2 02 05 31 2E 30 2E 30 03 01 01"],
      { id: "1234", version: "1.0.0", reportType: 1 },
    ],
    ["fileUploadRequired", ["01 E4 AC 01 01 03"], { index: 3 }],
    [
      "workoutOperatorReport",
      [
        "01 E5 AC AC 00 AB 02 01 01 AB 03 01 01 AB 05 01 23 AB 06 04 65 00 00 00",
        "01 E5 AC AC FD 00",
      ],
      {
        operatorType: 1,
        sportType: 1,
        runPlanStartDate: 0,
        workoutType: 35,
        operationTime: 0x65000000,
      },
    ],
    [
      "workoutSummaryReport",
      ["01 E8 AC 01 00 01 02 00 07 13 01 01 12 01 3C", "01 E8 AC 01 FD 00"],
      { recordId: 7, workoutType: 1, duration: 60 },
    ],
    [
      "workoutManageReport",
      ["01 EC AC 04 00 02 02 01 23", "01 EC AC 04 FD 00"],
      { addedSportsList: [1, 35] },
    ],
    [
      "workoutManageReport",
      ["01 EC AC AC 00 AC 01 01 0A AC 02 01 02 AC 03 02 01 01 AC 04 02 01 23", "01 EC AC AC FD 00"],
      { maxCount: 10, minCount: 2, supportsSportsList: [1], addedSportsList: [35] },
    ],
    ["gpsDeviceParam", ["01 E9 AC 01 01 01"], { enable: true }],
    ["gpsNetworkParam", ["01 E9 AC 02 01 05"], { param: 5 }],
    ["ephemerisRequired", ["01 E9 AC 03 01 02"], { operatorType: 2 }],
    ["getMenstrualModifyTime", ["01 E6 AC 01"], {}],
    ["getMenstrualCycleData", ["01 E6 AC 02 02 01 03"], { historySize: 1, futureSize: 3 }],
    ["deviceReset", ["01 E7 AC 01 01 00"], { success: true }],
    ["deviceReset", ["01 E7 AC 01 01 01"], { success: false }],
    ["devicePairedState", ["01 E7 AC 02 01 01"], { state: 1 }],
    ["chatGptStatus", ["01 EF AC 01 01 02"], { status: 2 }],
  ];

  for (const [type, raw, payload] of cases) {
    test(`${type} ${raw[0]}`, () => {
      const event = one(...raw);
      expect(event.type as string).toBe(type);
      expect(event.payload).toEqual(payload as never);
      expect(event.notifyType).toBe(NOTIFY_TYPE[type as keyof typeof NOTIFY_TYPE]);
    });
  }

  test("activity remind and DND share their query layouts", () => {
    expect(one("01 C4 AC 01 08 01 00 3C 09 00 16 00 7F").type).toBe("activityRemind");
    const dnd = one("01 EA AC 01 08 00 01 16 00 08 00 01 01");
    expect(dnd.notifyType).toBe(627);
  });

  test("live minute is fragmented", () => {
    const e = one("01 C6 AC 01 00 00 66 4F E1 E0 07 0A 02 00 08", "01 C6 AC 01 FD 00");
    expect(e.type).toBe("motionCurrentMinute");
  });

  test("RRI payload is passed raw", () => {
    const e = one("01 E1 AC 04 03 01 02 03");
    expect(e.type === "heartRateRriReport" && hex(e.payload.raw)).toBe("03 01 02 03");
  });

  test("music TLV gives one event per TLV", () => {
    const list = events("01 E2 AC AC AC 01 02 01 05 AC 03 01 01");
    expect(list.map((e) => e.type)).toEqual(["musicDeviceControl", "musicAppStatus"]);
    expect(list[0]!.payload).toEqual({ control: 1, volume: 5 });
  });

  test("motion game record, int16 fields", () => {
    const body = "11 00 01 FF FE 00 03 00 04 00 05 00 06 FF 00 07 00 08";
    const e = one(`01 EE AC 01 00 ${body}`, "01 EE AC 01 FD 00");
    expect(e.type === "motionGame" && e.payload.records[0]).toEqual({
      x: 1,
      y: -2,
      speed: 3,
      xThrow: 4,
      yThrow: 5,
      speedThrow: 6,
      countThrow: -1,
      xMoveDistance: 7,
      yMoveDistance: 8,
    });
  });

  test("empty realtime and summary buffers are ignored", () => {
    expect(events("01 E8 AC 02 FD 00")).toEqual([]);
    expect(events("01 E8 AC 01 FD 00")).toEqual([]);
  });

  test("non-events decode to nothing", () => {
    expect(events("01 C7 AB AB FD 00")).toEqual([]);
  });
});

describe("capabilities", () => {
  test("spec 8 and captured limits", () => {
    expect(S7_CAPABILITIES.modelId).toBe(47860);
    expect(S7_CAPABILITIES.limits.alarmSlots).toBe(5);
    expect(S7_CAPABILITIES.limits.contacts).toBe(100);
    expect(S7_CAPABILITIES.oxygenTest).toBe(false);
    expect(S7_CAPABILITIES.bt3).toBe(true);
    expect(S7_CAPABILITIES.screenOnSeconds).toEqual([5, 10, 15]);
  });
});
