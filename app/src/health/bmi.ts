/** BMI, from canonical units. Bands are the WHO adult ones: under 18.5, 18.5 to 25, 25 to 30, 30 up. */

export type BmiCategory = "underweight" | "normal" | "overweight" | "obesity";

export const bmi = (heightCm: number, weightKg: number): number =>
  heightCm > 0 ? weightKg / (heightCm / 100) ** 2 : 0;

export function bmiCategory(value: number): BmiCategory {
  if (value < 18.5) return "underweight";
  if (value < 25) return "normal";
  return value < 30 ? "overweight" : "obesity";
}
