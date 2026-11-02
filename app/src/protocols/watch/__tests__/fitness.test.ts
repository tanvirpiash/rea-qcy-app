import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "../../../lib/bytes";
import * as fitness from "../commands/fitness";
import * as sleep from "../commands/sleep";
import { Reassembler } from "../framing";
import {
  completeSleepRuns,
  computeSyncRange,
  nextCursor,
  syncFitness,
  syncSleep,
  syncStress,
  syncWorkouts,
} from "../sync";
import type { Run } from "../sync";
import type { Command } from "../command";
import { matches } from "../command";
import { WatchTimeoutError } from "../errors";
import { SLEEP_VECTOR } from "./sleep-vector";

const UTC8 = () => 8 * 3600;
const FRAME_PAYLOAD = "00 00 66 4F 68 00 02 08 F7 09 0A 01 00 08 55 48 4E 61 4D 02 09 01 05";

/** A run function that answers with scripted raw packets, keyed by request hex. */
function scripted(replies: Record<string, string[] | Error>): Run & { sent: string[] } {
  const sent: string[] = [];
  const run = (async <T>(command: Command<T>): Promise<T> => {
    const request = command.out.kind === "short" ? hex(command.out.bytes) : "frag";
    sent.push(request);
    const script = replies[request];
    if (!script) throw new Error(`unscripted ${request}`);
    if (script instanceof Error) throw script;
    const r = new Reassembler();
    for (const packet of script) {
      const m = r.feed(fromHex(packet));
      if (m && matches(command.expect, m)) return command.decode(m);
    }
    throw new Error("no reply");
  }) as Run & { sent: string[] };
  run.sent = sent;
  return run;
}

describe("motion frame", () => {
  test("spec 6a.5.1 worked item", () => {
    const frame = fitness.decodeMotionFrame(fromHex(FRAME_PAYLOAD));
    expect(frame.index).toBe(0);
    expect(frame.startTime).toBe(1716480000);
    expect(frame.items.length).toBe(2);
    const [first, second] = frame.items;
    expect(first!.offset).toBe(520);
    expect(first!.features.step).toBe(10);
    expect(first!.features.calorie).toBe(1);
    expect(first!.features.distance).toBe(8);
    expect(first!.features.heartRateMax).toBe(85);
    expect(first!.features.heartRateMin).toBe(72);
    expect(first!.features.dynamicHeartRate).toBe(78);
    expect(first!.features.bloodOxygen).toBe(97);
    expect(first!.features.heartRateAvg).toBe(77);
    expect(second!.offset).toBe(521);
    expect(second!.features.step).toBe(5);
  });

  test("spec 6a.6 record rules", () => {
    const records = fitness.frameToRecords(fitness.decodeMotionFrame(fromHex(FRAME_PAYLOAD)));
    expect(records.steps).toEqual([
      { time: 1716480000 + 31200, steps: 10, calories: 1, distance: 8 },
      { time: 1716480000 + 31260, steps: 5, calories: 0, distance: 0 },
    ]);
    expect(records.oxygen).toEqual([{ time: 1716480000 + 31200, value: 97 }]);
    expect(records.heartRates[0]!.rate).toBe(78);
  });

  test("resting rate used when dynamic is 0, invalid rates dropped", () => {
    const base = fitness.decodeMotionFrame(fromHex("00 00 00 00 00 00 00 00 01 01"));
    const features = { ...base.items[0]!.features, heartRateAvg: 60, restingHeartRate: 55 };
    expect(
      fitness.frameToRecords({ ...base, items: [{ offset: 0, features }] }).heartRates[0]!.rate,
    ).toBe(55);
    const bad = { ...features, dynamicHeartRate: 255 };
    expect(
      fitness.frameToRecords({ ...base, items: [{ offset: 0, features: bad }] }).heartRates,
    ).toEqual([]);
    const noAvg = { ...features, heartRateAvg: 0 };
    expect(
      fitness.frameToRecords({ ...base, items: [{ offset: 0, features: noAvg }] }).heartRates,
    ).toEqual([]);
  });

  test("bitmap continuation, BP pair, unknown width", () => {
    // Bytes: 80 (cont), 80 (cont), 03 -> features 17, 18. Then sys, dia, emotion u16, next item.
    const { features, next } = fitness.parseFeatures(fromHex("80 80 03 78 50 01 02"), 0);
    expect(features.systolicPressure).toBe(0x78);
    expect(features.diastolicPressure).toBe(0x50);
    expect(features.emotionStatus).toBe(0x0102);
    expect(next).toBe(7);
    // Feature 19 assumes 2 bytes.
    expect(fitness.parseFeatures(fromHex("80 80 04 01 02"), 0).next).toBe(5);
  });

  test("a truncated value throws, so the frame is refetched", () => {
    expect(() => fitness.decodeMotionFrame(fromHex("00 00 00 00 00 00 00 00 04 01"))).toThrow(
      RangeError,
    );
  });

  test("spec 6a.9 live minute example", () => {
    const live = fitness.decodeLiveMinute(fromHex("00 66 4F E1 E0 07 0A 02 00 08"));
    expect(live.timestamp).toBe(0x664fe1e0);
    expect(live.step).toBe(10);
    expect(live.calorie).toBe(2);
    expect(live.distance).toBe(8);
  });

  test("state frame", () => {
    expect(fitness.decodeStateFrame(fromHex("00 02 01 00 00 00 10 00 1E"))).toEqual({
      index: 2,
      items: [{ type: 1, startTime: 16, duration: 30 }],
    });
  });

  test("frame commands", () => {
    const b = (o: Command<unknown>["out"]) => (o.kind === "short" ? hex(o.bytes) : "");
    expect(b(fitness.getMotionFrameIndex(1, 2, true).out)).toBe(
      "01 C5 AA 04 08 00 00 00 01 00 00 00 02",
    );
    expect(b(fitness.getStatusFrameCount(1, 2).out)).toBe("01 C5 AA 02 08 00 00 00 01 00 00 00 02");
    expect(b(fitness.getStateFrameIndex(1, 2, 3).out)).toBe(
      "01 C5 AA 03 09 00 00 00 01 00 00 00 02 03",
    );
    expect(b(fitness.getStatusFrame(1, 2, 3).out)).toBe(
      "01 C6 AA 02 0A 00 00 00 01 00 00 00 02 00 03",
    );
    expect(b(fitness.getStateFrame(1, 2, 3).out)).toBe(
      "01 C6 AA 03 0A 00 00 00 01 00 00 00 02 00 03",
    );
  });

  test("summary sums every detail, spec 6a.8", () => {
    const s = fitness.decodeMotionSummary(
      fromHex(
        "AA 01 02 01 2C AA 02 01 48 AA 03 04 66 4F 68 00 " +
          "AA 0C 0A 01 01 10 02 02 01 00 05 01 20 " +
          "AA 09 09 01 01 08 02 01 40 05 01 10",
      ),
    );
    expect(s.calorieSum).toBe(300);
    expect(s.heartRate).toBe(0x48);
    expect(s.heartRateTime).toBe(1716480000);
    expect(s.details.map((d) => d.motionType)).toEqual([1, 2]);
    expect(s.steps).toBe(0x30);
    expect(s.distance).toBe(0x140);
    expect(s.calories).toBe(0x18);
  });
});

describe("fitness sync", () => {
  const start = 0x664f6800;
  const end = 0x6650b980;
  const index = "01 C5 AA 01 08 66 4F 68 00 66 50 B9 80";
  const frame0 = "01 C6 AA 01 0A 66 4F 68 00 66 50 B9 80 00 00";

  test("spec 6a.2 worked sequence", async () => {
    const run = scripted({
      [index]: ["01 C5 AA 01 01 01"],
      [frame0]: [`01 C6 AA 01 00 ${FRAME_PAYLOAD}`, "01 C6 AA 01 FD AA"],
    });
    const result = await syncFitness(run, { start, end }, false, 2000);
    expect(run.sent).toEqual([index, frame0]);
    expect(result.steps.length).toBe(2);
    expect(result.oxygen.length).toBe(1);
    expect(result.heartRates.length).toBe(1);
    expect(result.complete).toBe(true);
    expect(result.nextCursor).toBe(2000 - 60);
  });

  test("the worked end packet XOR follows the send rule", () => {
    const r = new Reassembler();
    r.feed(fromHex(`01 C6 AA 01 00 ${FRAME_PAYLOAD}`));
    expect(r.feed(fromHex("01 C6 AA 01 FD AA"))!.xorOk).toBe(true);
  });

  test("N=0 is success", async () => {
    const run = scripted({ [index]: ["01 C5 AA 01 00"] });
    const result = await syncFitness(run, { start, end }, false, 2000);
    expect(result.frameCount).toBe(0);
    expect(result.complete).toBe(true);
  });

  test("a frame that keeps failing leaves a gap and holds the cursor", async () => {
    const run = scripted({
      [index]: ["01 C5 AA 01 01 01"],
      [frame0]: new WatchTimeoutError("frame"),
    });
    const result = await syncFitness(run, { start, end }, false, 2000);
    expect(run.sent.filter((s) => s === frame0).length).toBe(3);
    expect(result.failedFrames).toEqual([0]);
    expect(result.complete).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  test("the index flag follows function list 2 bit 17", async () => {
    const expanded = "01 C5 AA 04 08 66 4F 68 00 66 50 B9 80";
    const run = scripted({ [expanded]: ["01 C5 AA 04 01 00"] });
    await syncFitness(run, { start, end }, true, 2000);
    expect(run.sent).toEqual([expanded]);
  });

  test("upsert across overlapping frames", async () => {
    const frame1 = "01 C6 AA 01 0A 66 4F 68 00 66 50 B9 80 00 01";
    const run = scripted({
      [index]: ["01 C5 AA 01 01 02"],
      [frame0]: [`01 C6 AA 01 00 ${FRAME_PAYLOAD}`, "01 C6 AA 01 FD AA"],
      [frame1]: [`01 C6 AA 01 00 ${FRAME_PAYLOAD}`, "01 C6 AA 01 FD AA"],
    });
    const result = await syncFitness(run, { start, end }, false, 2000);
    expect(result.steps.length).toBe(2);
  });
});

describe("sync ranges, spec 5d.15 and 6a.4", () => {
  const now = 1_700_000_000;

  test("cursor minus the hour overlap", () => {
    expect(computeSyncRange("fitness", now - 7200, now, UTC8)).toEqual({
      start: now - 10800,
      end: now,
    });
    expect(computeSyncRange("stress", now - 7200, now, UTC8).start).toBe(now - 10800);
    expect(computeSyncRange("workout", now - 7200, now, UTC8).start).toBe(now - 10800);
  });

  test("sleep starts at the last local noon at least a day before the cursor", () => {
    const cursor = 1716481740; // 2024-05-24 00:29 UTC+8
    const { start } = computeSyncRange("sleep", cursor, cursor + 3600, UTC8);
    expect((start + 8 * 3600) % 86400).toBe(12 * 3600);
    expect(sleep.calendarOf(start, 8 * 3600)).toBe("20240522");
    expect(cursor - start).toBeGreaterThanOrEqual(86400);
    expect(cursor - start).toBeLessThan(2 * 86400);
  });

  test("a sync past midnight still covers any bedtime of that night", () => {
    const zone = () => 0;
    const midnight = 1716508800; // 2024-05-24 00:00 UTC
    for (const bed of [-5 * 3600, -3600, -60]) {
      for (const sync of [1800, 5 * 3600]) {
        const cursor = midnight + sync;
        expect(computeSyncRange("sleep", cursor, cursor + 1200, zone).start).toBeLessThan(
          midnight + bed,
        );
      }
    }
  });

  test("first run and bad cursor", () => {
    expect(computeSyncRange("fitness", null, now, UTC8).start).toBe(now - 864000 - 3600);
    expect(computeSyncRange("fitness", Number.NaN, now, UTC8).start).toBe(now - 604800);
  });

  test("next cursor", () => {
    expect(nextCursor(now)).toBe(now - 60);
  });
});

describe("sleep", () => {
  test("spec 6a.3 worked exchange", async () => {
    const request = "01 C6 AA 04 08 66 4F 60 BC 66 4F E0 F0";
    const run = scripted({
      [request]: [
        "01 C6 AA 04 00 00 00 1C 66 4F 6E CC 00 00 07 66 4F 6E CC 00 01 02 66 4F 6F 08 00 04 02 66 4F 6F F8 00 13 01",
        "01 C6 AA 04 FD FD 95",
      ],
    });
    const records = await run(sleep.getSleepHistory(0x664f60bc, 0x664fe0f0));
    expect(records.map((r) => [r.start, r.minutes, r.type])).toEqual([
      [1716481740, 0, 7],
      [1716481740, 1, 2],
      [1716481800, 4, 2],
      [1716482040, 19, 1],
    ]);
  });

  test("the worked end packet XOR follows the send rule", () => {
    const r = new Reassembler();
    r.feed(
      fromHex(
        "01 C6 AA 04 00 00 00 1C 66 4F 6E CC 00 00 07 66 4F 6E CC 00 01 02 66 4F 6F 08 00 04 02 66 4F 6F F8 00 13 01",
      ),
    );
    expect(r.feed(fromHex("01 C6 AA 04 FD FD 95"))!.xorOk).toBe(true);
  });

  test("a partial record is guarded", () => {
    expect(sleep.decodeSleepRecords(fromHex("00 00 66 4F 6E CC 00 00 07 66"))).toHaveLength(1);
    expect(sleep.decodeSleepRecords(new Uint8Array())).toEqual([]);
  });

  const records = SLEEP_VECTOR.map((r) => ({
    start: r.startTime,
    end: r.endTime,
    minutes: r.sleepTime,
    type: r.sleepType,
  }));

  test("replays the app vector: main night and nap, spec 6a.7", () => {
    const rows = sleep.buildSleepRows(records, UTC8);
    expect(rows.map((r) => [r.start, r.type, r.calendar, r.isSnooze, r.time])).toEqual(
      SLEEP_VECTOR.map((r) => [r.startTime, r.sleepType, r.calendar, r.isSnooze, r.time]),
    );
  });

  test("session totals: 180 minute rule, wake day, stages dropped for a nap", () => {
    const sessions = sleep.summarizeSleep(sleep.buildSleepRows(records, UTC8));
    expect(sessions.length).toBe(2);
    const [main, nap] = sessions;
    expect(main!.calendar).toBe("20240524");
    expect(main!.isNap).toBe(false);
    expect(main!.stages.length).toBeGreaterThan(0);
    expect(main!.totalMinutes).toBe(
      Math.trunc((main!.end - main!.start - main!.awakeMinutes * 60) / 60),
    );
    expect(main!.deepMinutes + main!.lightMinutes + main!.remMinutes).toBeLessThanOrEqual(
      main!.totalMinutes,
    );
    expect(nap!.isNap).toBe(true);
    expect(nap!.stages).toEqual([]);
  });

  const mk = (type: number, start: number, minutes = 0) => ({
    type,
    start,
    end: start + minutes * 60,
    minutes,
  });
  const T = 1716480000 - 8 * 3600 + 8 * 3600; // Local midnight in UTC+8 is a whole day boundary.
  const midnight = T - ((T + 8 * 3600) % 86400);

  test("integrity: empty pair dropped, unterminated run gets synthetic markers", () => {
    expect(sleep.buildSleepRows([mk(7, midnight), mk(8, midnight)], UTC8)).toEqual([]);
    const rows = sleep.buildSleepRows([mk(2, midnight, 200), mk(1, midnight + 12000, 10)], UTC8);
    expect(rows[0]!.type).toBe(7);
    expect(rows[rows.length - 1]!.type).toBe(8);
  });

  test("a long gap in a main sleep becomes awake", () => {
    const rows = sleep.buildSleepRows(
      [
        mk(7, midnight),
        mk(2, midnight, 100),
        mk(1, midnight + 7200, 100),
        mk(8, midnight + 7200 + 6000),
      ],
      UTC8,
    );
    const awake = rows.find((r) => r.type === 3)!;
    expect(awake.start).toBe(midnight + 6000);
    expect(awake.minutes).toBe(20);
    expect(sleep.summarizeSleep(rows)[0]!.awakeCount).toBe(1);
  });

  test("a record over 20:00 splits and the evening part rolls to the next day", () => {
    const start = midnight + 19 * 3600;
    const rows = sleep.buildSleepRows([mk(7, start), mk(2, start, 120), mk(8, start + 7200)], UTC8);
    // Two sessions cut at 20:00, each under the nap limit.
    expect(rows.filter((r) => r.type === 2).map((r) => r.minutes)).toEqual([60, 60]);
    expect(new Set(rows.map((r) => r.calendar)).size).toBe(2);
  });

  test("groups merge across a short overnight gap", () => {
    const a = midnight + 3600;
    const rows = sleep.buildSleepRows(
      [
        mk(7, a),
        mk(2, a, 100),
        mk(8, a + 6000),
        mk(7, a + 7800),
        mk(2, a + 7800, 100),
        mk(8, a + 13800),
      ],
      UTC8,
    );
    expect(sleep.summarizeSleep(rows).length).toBe(1);
  });

  test("sync wrapper", async () => {
    const request = "01 C6 AA 04 08 00 00 00 01 00 00 00 02";
    const run = scripted({ [request]: ["01 C6 AA 04 FD FD 00"] });
    const result = await syncSleep(run, { start: 1, end: 2 }, 5000, UTC8);
    expect(result).toEqual({ rows: [], sessions: [], nextCursor: 4940 });
  });
});

describe("only whole sleeps are kept", () => {
  const r = (type: number, start: number) => ({ type, start, end: start + 60, minutes: 1 });
  const [DEEP, START, END] = [sleep.SLEEP_TYPE.deep, sleep.SLEEP_TYPE.start, sleep.SLEEP_TYPE.end];

  test("a night still in progress is left for a later sync", () => {
    const whole = [r(START, 100), r(DEEP, 100), r(END, 200)];
    expect(completeSleepRuns([...whole, r(START, 300), r(DEEP, 300)])).toEqual(whole);
  });

  test("a run that lost its END is dropped, the next is kept", () => {
    const whole = [r(START, 300), r(DEEP, 300), r(END, 400)];
    expect(completeSleepRuns([r(START, 100), r(DEEP, 100), ...whole])).toEqual(whole);
  });

  test("a first run cut by the range cannot replace the stored whole night", () => {
    const whole = [r(START, 300), r(DEEP, 300), r(END, 400)];
    expect(completeSleepRuns([r(DEEP, 100), r(END, 200), ...whole])).toEqual(whole);
  });

  test("the sync emits no session for a night with no END", async () => {
    const start = 1716481740;
    const run: Run = async () => [r(START, start), r(DEEP, start)] as never;
    const result = await syncSleep(run, { start: 1, end: 2 }, 5000, UTC8);
    expect(result.sessions).toEqual([]);
  });
});

describe("stress sync", () => {
  test("wrapper over the spec 5b example", async () => {
    const run = scripted({
      "01 E1 AA 02 08 69 00 00 00 69 01 51 80": [
        "01 E1 AA 02 00 00 08 69 00 00 00 02 D0 00 2A",
        "01 E1 AA 02 FD D1",
      ],
    });
    const result = await syncStress(run, { start: 0x69000000, end: 0x69015180 }, 5000);
    expect(result.samples).toEqual([{ timestamp: 0x6900a8c0, stress: 42 }]);
    expect(result.nextCursor).toBe(4940);
  });
});

describe("workout sync, spec 6b", () => {
  const list = "01 E8 AA 01 08 65 00 00 00 65 01 00 00";
  const summary = "01 E8 AA 02 02 00 07";
  const gps = "01 E8 AA 09 00 02 00 07";
  const page = (n: number) => `01 E8 AA 03 05 00 07 00 0${n} 00`;
  const detail = (n: number, sample: string) => [
    `01 E8 AA 03 00 00 00 07 00 0${n} 02 65 00 00 00 ${sample}`,
    "01 E8 AA 03 FD FD 00",
  ];

  test("strict order, cumulative sample time, GPS only for GPS sports", async () => {
    const run = scripted({
      [list]: ["01 E8 AA 01 00 00 00 01 00 07 00 02 01 00 00 02", "01 E8 AA 01 FD FD 00"],
      [summary]: ["01 E8 AA 02 00 00 13 01 01 03 04 65 00 00 00", "01 E8 AA 02 FD FD 00"],
      [gps]: ["01 E8 AA 09 FD FD 00"],
      [page(0)]: detail(0, "08 5A"),
      [page(1)]: detail(1, "08 5C"),
    });
    const result = await syncWorkouts(run, { start: 0x65000000, end: 0x65010000 }, 5000, 100);
    expect(run.sent).toEqual([list, summary, gps, page(0), page(1)]);
    const w = result.workouts[0]!;
    expect(w.summary!.type).toBe(1);
    expect(w.track).toBeNull();
    expect(w.samples.map((s) => s.time)).toEqual([0x65000000 + 2, 0x65000000 + 4]);
    expect(w.avgHeartRate).toBe(91);
    expect(result.complete).toBe(true);
    expect(result.nextCursor).toBe(4940);
  });

  test("pages run even if the summary failed, and the cursor holds", async () => {
    const run = scripted({
      [list]: ["01 E8 AA 01 00 00 00 01 00 07 00 01 01 00 00 02", "01 E8 AA 01 FD FD 00"],
      [summary]: new WatchTimeoutError("summary"),
      [page(0)]: detail(0, "08 5A"),
    });
    const result = await syncWorkouts(run, { start: 0x65000000, end: 0x65010000 }, 5000, 100);
    expect(result.workouts[0]!.samples.length).toBe(1);
    expect(result.complete).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  test("an empty list ends the sync", async () => {
    const run = scripted({ [list]: ["01 E8 AA 01 FD FD 00"] });
    const result = await syncWorkouts(run, { start: 0x65000000, end: 0x65010000 }, 5000, 100);
    expect(result.workouts).toEqual([]);
    expect(result.complete).toBe(true);
  });
});
