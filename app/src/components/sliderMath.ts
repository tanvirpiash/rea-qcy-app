/** TalkBack's adjust gesture. No React Native imports, so it is tested. */

const ADJUST_STEPS = 10;

/** About a tenth of the range, on the slider's own steps, so a wide slider is not a long job. */
export function adjustedValue(
  value: number,
  up: boolean,
  { min, max, step }: { min: number; max: number; step: number },
): number {
  const stride = Math.max(step, Math.round((max - min) / ADJUST_STEPS / step) * step);
  return Math.min(max, Math.max(min, value + (up ? stride : -stride)));
}
