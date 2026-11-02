/** Menstrual cycle (spec 5a.16, local-data.md section 8). */

import { ack, ackFd, type Command, frag, setByte, short } from "../command";
import { bool, u32, u8 } from "../codec";
import { WatchParameterError } from "../errors";

const MENSTRUAL = 0x01e6;
const DAY = 86400;

export const MENSTRUAL_ABILITY = {
  activation: 1,
  menstrualStart: 2,
  menstrualEnd: 4,
  fertileStart: 8,
  fertileEnd: 16,
} as const;

export interface MenstrualNotify {
  ability: number;
  enable: boolean;
}

export function setMenstrualNotifyAbility(list: MenstrualNotify[]): Command<void> {
  if (list.length === 0) throw new WatchParameterError("empty menstrual ability list");
  const body = list.flatMap((n) => [n.ability, 1, bool(n.enable)]);
  return ack(short(0x01, 0xe6, 0xab, 0x01, body.length, body), MENSTRUAL, 0xab01);
}

export const setAppMenstrualModifyTime = (time: number): Command<void> =>
  ack(short(0x01, 0xe6, 0xab, 0x02, 0x04, u32(time)), MENSTRUAL, 0xab02);

export const notifyDeviceUpdateMenstrualData = (value: number) => setByte(MENSTRUAL, 0xab04, value);

export const MENSTRUAL_CAPABILITY = { query: 1, update: 2 } as const;
export const setAppMenstrualCapability = (capability: number) =>
  setByte(MENSTRUAL, 0xab05, capability);

export interface MenstrualRecord {
  menstrualStart: number;
  menstrualEnd: number;
  fertileStart: number;
  fertileEnd: number;
  cycleDays: number;
  isManual: boolean;
}

export interface MenstrualCycle {
  historyCycleSize: number;
  futureCycleSize: number;
  modifyTime: number;
  manualMenstrualDays: number;
  manualCycleDays: number;
  records: MenstrualRecord[];
}

export function encodeMenstrualCycle(c: MenstrualCycle): Uint8Array {
  const out = [u8(c.historyCycleSize), u8(c.futureCycleSize), ...u32(c.modifyTime)];
  out.push(u8(c.manualMenstrualDays), u8(c.manualCycleDays));
  for (const r of c.records) {
    out.push(...u32(r.menstrualStart), ...u32(r.menstrualEnd));
    out.push(...u32(r.fertileStart), ...u32(r.fertileEnd));
    out.push(u8(r.cycleDays), bool(r.isManual));
  }
  return Uint8Array.from(out);
}

export const setMenstrualCycleData = (c: MenstrualCycle): Command<void> =>
  ackFd(frag(MENSTRUAL, 0xab03, encodeMenstrualCycle(c)), MENSTRUAL, 0xab03);

/**
 * The cycle the vendor app syncs, from the last period start (local midnight epoch), period days
 * and cycle days. Fertile window: start + cycle - 19 for 10 days, menstrual days win.
 */
export function buildMenstrualCycle(start: number, days: number, cycle: number): MenstrualCycle {
  const fertile: number[] = [];
  const firstFertile = cycle - 19;
  for (let i = 0; i < cycle; i++) {
    if (i >= days && i >= firstFertile && i < firstFertile + 10) fertile.push(i);
  }
  const fertileStart = fertile.length > 0 ? start + fertile[0]! * DAY : start;
  return {
    historyCycleSize: 1,
    futureCycleSize: 1,
    modifyTime: start,
    manualMenstrualDays: days,
    manualCycleDays: cycle,
    records: [
      {
        menstrualStart: start,
        menstrualEnd: start + (days - 1) * DAY,
        fertileStart,
        fertileEnd: fertileStart + fertile.length * DAY,
        cycleDays: cycle,
        isManual: true,
      },
    ],
  };
}
