/**
 * Parametric EQ payloads and master gain (section 5.8).
 * The panel selects cmd 0x22 with 7-byte bands. See docs/work/buds-layer.md.
 */

import { concat, u16le } from "@/lib/bytes";

import { EQ_MAX_BANDS, QCY } from "./constants";

export interface EqBand {
  frequencyHz: number;
  gainDb: number;
  q: number;
  /** Filter type byte. Only on 7-byte bands. */
  type: number;
}

export interface EqState {
  cmdId: number;
  /** Preset id, 255 or 128 for custom, 126 for sound market. */
  index: number;
  masterGainDb: number;
  bands: EqBand[];
}

const BAND_SIZE_LEGACY = 6;
const BAND_SIZE_TYPED = 7;
const HEADER_SIZE = 3;

function bandBytes(band: EqBand, size: number): number[] {
  const bytes = [
    ...u16le(band.frequencyHz),
    ...u16le(Math.round(band.gainDb * 100) & 0xffff),
    ...u16le(Math.round(band.q * 100) & 0xffff),
  ];
  if (size === BAND_SIZE_TYPED) bytes.push(band.type & 0xff);
  return bytes;
}

/** `(int)(dB * 100)` in Java float arithmetic: truncated, not rounded. */
function masterGainRaw(masterGainDb: number): number {
  return Math.trunc(Math.fround(Math.fround(masterGainDb) * 100)) & 0xffff;
}

function encodeEq(
  cmdId: number,
  bandSize: number,
  index: number,
  masterGainDb: number,
  bands: EqBand[],
): Uint8Array {
  if (bands.length > EQ_MAX_BANDS) throw new RangeError(`Too many EQ bands: ${bands.length}`);
  return concat(
    [cmdId, bands.length * bandSize + HEADER_SIZE, index & 0xff],
    u16le(masterGainRaw(masterGainDb)),
    bands.flatMap((band) => bandBytes(band, bandSize)),
  );
}

/** `20 LL idx mgLo mgHi { fLo fHi gLo gHi qLo qHi } * n`. */
export function encodeEqParams(index: number, masterGainDb: number, bands: EqBand[]): Uint8Array {
  return encodeEq(QCY.MultiEq, BAND_SIZE_LEGACY, index, masterGainDb, bands);
}

/** `22 LL idx mgLo mgHi { fLo fHi gLo gHi qLo qHi type } * n`. */
export function encodeEqParamsTyped(
  index: number,
  masterGainDb: number,
  bands: EqBand[],
): Uint8Array {
  return encodeEq(QCY.MultiEq2, BAND_SIZE_TYPED, index, masterGainDb, bands);
}

function readS16le(data: Uint8Array, offset: number): number {
  const value = data[offset]! | (data[offset + 1]! << 8);
  return value >= 0x8000 ? value - 0x10000 : value;
}

/** Decodes the data of a 0x20 or 0x22 reply. Needs more than 9 bytes, else null (`EQParamListBean`). */
export function decodeEqParams(cmdId: number, data: Uint8Array): EqState | null {
  if (data.length <= 9) return null;
  const bandSize = cmdId === QCY.MultiEq2 ? BAND_SIZE_TYPED : BAND_SIZE_LEGACY;
  const bands: EqBand[] = [];
  for (let i = HEADER_SIZE; i + bandSize <= data.length; i += bandSize) {
    bands.push({
      frequencyHz: data[i]! | (data[i + 1]! << 8),
      gainDb: readS16le(data, i + 2) / 100,
      q: (data[i + 4]! | (data[i + 5]! << 8)) / 100,
      type: bandSize === BAND_SIZE_TYPED ? data[i + 6]! : 255,
    });
  }
  return { cmdId, index: data[0]!, masterGainDb: readS16le(data, 1) / 100, bands };
}

const FS = 44100;
const RESPONSE_POINTS = 3997;
const RESPONSE_START_HZ = 20;
const RESPONSE_STEP_HZ = 5;
const LOW_BAND_LIMIT = 1500;
const HIGH_BAND_ALLOWANCE_DB = 4;
const PEAK_MARGIN_DB = 0.5;

/** `20 * log10 |H(w)|` of an RBJ peaking biquad, as `Filter.getPeakEQ` + `getFreqw`. */
function peakResponseDb(band: EqBand, w: number): number {
  const w0 = (2 * Math.PI * band.frequencyHz) / FS;
  const alpha = Math.sin(w0) / (2 * band.q);
  const A = Math.pow(10, band.gainDb / 40);
  const b1 = -2 * Math.cos(w0);

  // z^-1 = cos(w) - j sin(w), z^-2 = cos(2w) - j sin(2w).
  const c1 = Math.cos(w);
  const s1 = -Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = -Math.sin(2 * w);

  const b0 = 1 + alpha * A;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a2 = 1 - alpha / A;

  const numRe = b0 + b1 * c1 + b2 * c2;
  const numIm = b1 * s1 + b2 * s2;
  const denRe = a0 + b1 * c1 + a2 * c2;
  const denIm = b1 * s1 + a2 * s2;
  return 10 * Math.log10((numRe * numRe + numIm * numIm) / (denRe * denRe + denIm * denIm));
}

/**
 * Port of `QCYConnectManager.getMaxGain`. Lowers the master gain when the summed peak response
 * overshoots `volumeLevel`, with 4 dB extra allowance at and above 1.5 kHz.
 */
export function computeMasterGain(
  bands: EqBand[],
  volumeLevel: number,
  baseGainDb: number,
): number {
  const sum = new Float64Array(RESPONSE_POINTS);
  for (const band of bands) {
    if (band.frequencyHz <= 0) continue;
    for (let i = 0; i < RESPONSE_POINTS; i++) {
      const hz = RESPONSE_START_HZ + i * RESPONSE_STEP_HZ;
      // Same rounding term as FrequencyResponse.getFreqOneFreq.
      const w = ((hz * 20000 + 1) * Math.PI) / (FS * 10000);
      sum[i] = sum[i]! + peakResponseDb(band, w);
    }
  }

  let peak = 0;
  let peakOffset = 0;
  for (let i = 0; i < RESPONSE_POINTS; i++) {
    if (peak < sum[i]!) {
      peak = sum[i]!;
      peakOffset = i * RESPONSE_STEP_HZ;
    }
  }

  const overshoot = peak + PEAK_MARGIN_DB;
  let target: number;
  if (overshoot > volumeLevel && peakOffset < LOW_BAND_LIMIT) {
    target = volumeLevel;
  } else if (overshoot > volumeLevel + HIGH_BAND_ALLOWANCE_DB && peakOffset >= LOW_BAND_LIMIT) {
    target = volumeLevel + HIGH_BAND_ALLOWANCE_DB;
  } else {
    return baseGainDb;
  }
  return Math.fround(baseGainDb + Math.fround(target - overshoot));
}
