/** How a held stepper button speeds up. No React Native imports, so it is tested. */

const START_MS = 180;
const FASTEST_MS = 50;
const SPEEDUP_MS = 20;
/** Ticks before each one moves a bigger stride. */
const STRIDE_AFTER = 10;
const STRIDE = 5;

export const holdDelay = (tick: number): number =>
  Math.max(FASTEST_MS, START_MS - tick * SPEEDUP_MS);

export const holdStride = (tick: number): number => (tick < STRIDE_AFTER ? 1 : STRIDE);
