/** Daily goals. Ranges are the vendor's pickers. */

export const STEP_GOAL = { min: 1000, max: 50000, step: 1000 } as const;
export const CALORIE_GOAL = { min: 100, max: 3000, step: 100 } as const;
export const DISTANCE_GOAL = { min: 1, max: 42, step: 1 } as const;
export const ACTIVE_GOAL = { min: 10, max: 240, step: 10 } as const;

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
