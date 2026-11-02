/** Profile edit limits and conversions, canonical cm and kg. */

import { addDays, type Calendar } from "@/health";

import { cmToInches, inchesToCm, kgToLb, lbToKg, type Units } from "@/features/health/model/format";
import { HEIGHT_RANGE_CM, WEIGHT_RANGE_KG } from "@/store/profileModel";

export { HEIGHT_RANGE_CM, WEIGHT_RANGE_KG } from "@/store/profileModel";
export const NICKNAME_MAX = 24;

export const heightInput = (cm: number, units: Units): number =>
  units === "imperial" ? Math.round(cmToInches(cm)) : Math.round(cm);
/** `savedCm` is what the field was filled from: left alone, it must not drift through rounding. */
export function heightFromInput(value: number, units: Units, savedCm?: number): number {
  if (savedCm !== undefined && value === heightInput(savedCm, units)) return savedCm;
  return units === "imperial" ? Math.round(inchesToCm(value)) : value;
}
export const weightInput = (kg: number, units: Units): number =>
  Math.round((units === "imperial" ? kgToLb(kg) : kg) * 10) / 10;
export const weightFromInput = (value: number, units: Units): number =>
  Math.round((units === "imperial" ? lbToKg(value) : value) * 10) / 10;

export const heightBounds = (units: Units) => ({
  min: heightInput(HEIGHT_RANGE_CM.min, units),
  max: heightInput(HEIGHT_RANGE_CM.max, units),
  unit: units === "imperial" ? "in" : "cm",
});

export const weightBounds = (units: Units) => ({
  min: Math.ceil(weightInput(WEIGHT_RANGE_KG.min, units)),
  max: Math.floor(weightInput(WEIGHT_RANGE_KG.max, units)),
  unit: units === "imperial" ? "lb" : "kg",
});

export interface ProfileForm {
  nickname: string;
  gender: string;
  birthDate: Calendar;
  /** As shown, in the user's units. */
  height: number;
  weight: number;
  avatarUri: string | null;
}

/** Whether the form differs from what it opened with. A space around the name does not count. */
export const profileFormChanged = (form: ProfileForm, opened: ProfileForm): boolean =>
  form.nickname.trim() !== opened.nickname.trim() ||
  form.gender !== opened.gender ||
  form.birthDate !== opened.birthDate ||
  form.height !== opened.height ||
  form.weight !== opened.weight ||
  form.avatarUri !== opened.avatarUri;

/** Old enough to wear the watch and not in the future. */
/** The days a birth date can be: `birthIsValid`'s rule, as limits for a calendar. */
export const birthBounds = (today: Calendar): { min: Calendar; max: Calendar } => ({
  min: `${Number(today.slice(0, 4)) - 120}0101`,
  max: addDays(today, -1),
});

export function birthIsValid(birth: Calendar, today: Calendar): boolean {
  const year = Number(birth.slice(0, 4));
  return birth < today && year >= Number(today.slice(0, 4)) - 120;
}

export const BMI_LABEL = {
  underweight: "Underweight",
  normal: "Normal",
  overweight: "Overweight",
  obesity: "Obesity",
} as const;
