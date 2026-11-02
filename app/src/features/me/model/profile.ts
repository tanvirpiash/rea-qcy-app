/** Profile edit limits and conversions, canonical cm and kg. */

import type { Calendar } from "@/health";

import { cmToInches, inchesToCm, kgToLb, lbToKg, type Units } from "@/features/health/model/format";
import { HEIGHT_RANGE_CM, WEIGHT_RANGE_KG } from "@/store/profileModel";

export { HEIGHT_RANGE_CM, WEIGHT_RANGE_KG } from "@/store/profileModel";
export const NICKNAME_MAX = 24;

export const heightInput = (cm: number, units: Units): number =>
  units === "imperial" ? Math.round(cmToInches(cm)) : Math.round(cm);
export const heightFromInput = (value: number, units: Units): number =>
  units === "imperial" ? Math.round(inchesToCm(value)) : value;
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

/** Old enough to wear the watch and not in the future. */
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
