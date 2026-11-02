/**
 * Bluetooth E1 (SAFER+), full 16-byte output (SRES 4 bytes + ACO 12 bytes), port of section 4.4.
 * Standalone: only auth.ts uses it, and auth only runs if the device demands it.
 */

const EXP = new Uint8Array(256);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 256; i++) {
    EXP[i] = x === 256 ? 0 : x;
    LOG[EXP[i]!] = i;
    x = (x * 45) % 257;
  }
}

const bias = (round: number, j: number): number => EXP[EXP[(17 * round + j + 1) & 255]!]!;
const isA = (i: number): boolean => ((0x9999 >> i) & 1) === 1;

function keySchedule(key: Uint8Array): Uint8Array[] {
  const k = [...key, key.reduce((a, b) => a ^ b, 0)];
  const schedule = [Uint8Array.from(key)];
  for (let r = 1; r <= 16; r++) {
    for (let i = 0; i < 17; i++) k[i] = ((k[i]! << 3) | (k[i]! >> 5)) & 255;
    const roundKey = new Uint8Array(16);
    for (let j = 0; j < 16; j++) roundKey[j] = (k[(r + j) % 17]! + bias(r + 1, j)) & 255;
    schedule.push(roundKey);
  }
  return schedule;
}

const PERMUTATION = [8, 11, 12, 15, 2, 1, 6, 5, 10, 9, 14, 13, 0, 7, 4, 3];

function pseudoHadamard(input: Uint8Array): Uint8Array {
  let state: Uint8Array = input;
  for (let n = 0; ; n++) {
    const output = new Uint8Array(16);
    for (let i = 0; i < 16; i += 2) {
      output[i] = (2 * state[i]! + state[i + 1]!) & 255;
      output[i + 1] = (state[i]! + state[i + 1]!) & 255;
    }
    if (n === 3) return output;
    state = Uint8Array.from(PERMUTATION, (p) => output[p]!);
  }
}

function saferPlus(input: Uint8Array, schedule: Uint8Array[], prime: boolean): Uint8Array {
  let state: Uint8Array = Uint8Array.from(input);
  const original = Uint8Array.from(input);
  for (let r = 0; r < 8; r++) {
    if (prime && r === 2) {
      state = state.map((b, i) => (isA(i) ? b ^ original[i]! : (b + original[i]!) & 255));
    }
    const a = schedule[2 * r]!;
    const b = schedule[2 * r + 1]!;
    state = state.map((x, i) => (isA(i) ? EXP[x ^ a[i]!]! : LOG[(x + a[i]!) & 255]!));
    state = state.map((x, i) => (isA(i) ? (x + b[i]!) & 255 : x ^ b[i]!));
    state = pseudoHadamard(state);
  }
  const last = schedule[16]!;
  return state.map((x, i) => (isA(i) ? x ^ last[i]! : (x + last[i]!) & 255));
}

const OFFSETS = [233, 229, 223, 193, 179, 167, 149, 131];

export function e1(key: Uint8Array, rand: Uint8Array, addr: Uint8Array): Uint8Array {
  const a = saferPlus(rand, keySchedule(key), false);
  const state = a.map((x, i) => ((x ^ rand[i]!) + addr[i % 6]!) & 255);
  const secondKey = key.map((x, i) => {
    const offset = OFFSETS[i % 8]!;
    const useXor = i < 8 ? (i & 1) === 1 : (i & 1) === 0;
    return useXor ? x ^ offset : (x + offset) & 255;
  });
  return saferPlus(state, keySchedule(secondKey), true);
}
