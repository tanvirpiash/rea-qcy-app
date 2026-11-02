/**
 * JL device authentication (sections 4.2, 4.3). Not part of the normal control path.
 * Messages are raw writes with no RCSP framing, except the first.
 */

import { concat, fromHex, hex, utf8 } from "@/lib/bytes";

import { e1 } from "./e1";
import { BudsAuthError, BudsTimeoutError } from "./errors";

export const JL_AUTH_KEY = fromHex("06 77 5F 87 91 8D D4 23 00 5D F1 D8 CF 0C 14 2B");
export const JL_AUTH_ADDR = fromHex("11 22 33 33 22 11");

/** `FE DC BA C0 06 00 02 00 01 EF`. */
export const AUTH_RESET_FRAME = fromHex("FE DC BA C0 06 00 02 00 01 EF");
/** `02` + ASCII `pass`. */
export const AUTH_PASS = concat([0x02], utf8("pass"));

const AUTH_RESET_WAIT_MS = 500;
const AUTH_STEP_TIMEOUT_MS = 3000;
const AUTH_CHALLENGE_RETRIES = 2;
const RAND_LENGTH = 16;
const MESSAGE_LENGTH = 17;

const MSG_CHALLENGE = 0x00;
const MSG_RESPONSE = 0x01;

export function jlAuthResponse(rand: Uint8Array): Uint8Array {
  return e1(JL_AUTH_KEY, rand, JL_AUTH_ADDR);
}

export function isAuthPass(data: Uint8Array): boolean {
  return data.length === AUTH_PASS.length && AUTH_PASS.every((b, i) => data[i] === b);
}

/** 17-byte `00 || R`. */
export function isAuthChallenge(data: Uint8Array): boolean {
  return data.length === MESSAGE_LENGTH && data[0] === MSG_CHALLENGE;
}

function isAuthResponse(data: Uint8Array): boolean {
  return data.length === MESSAGE_LENGTH && data[0] === MSG_RESPONSE;
}

export function isAuthMessage(data: Uint8Array): boolean {
  return isAuthChallenge(data) || isAuthResponse(data) || isAuthPass(data);
}

export interface AuthChannel {
  /** Written verbatim, no framing. */
  write(data: Uint8Array): Promise<void>;
  /** Next valid auth message. Rejects with BudsTimeoutError after `timeoutMs`. */
  next(timeoutMs: number): Promise<Uint8Array>;
  sleep(ms: number): Promise<void>;
  randomBytes(length: number): Uint8Array;
}

async function challengeDevice(channel: AuthChannel): Promise<Uint8Array> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= AUTH_CHALLENGE_RETRIES; attempt++) {
    const rand = channel.randomBytes(RAND_LENGTH);
    await channel.write(concat([MSG_CHALLENGE], rand));
    try {
      const reply = await channel.next(AUTH_STEP_TIMEOUT_MS);
      if (!isAuthResponse(reply)) {
        throw new BudsAuthError(`Unexpected auth reply: ${hex(reply)}`);
      }
      const expected = jlAuthResponse(rand);
      if (hex(reply.subarray(1)) !== hex(expected))
        throw new BudsAuthError("Device failed E1 check");
      return reply;
    } catch (error) {
      if (!(error instanceof BudsTimeoutError)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

/** Runs the sequence of section 4.2. Rejects on mismatch or timeout. */
export async function runDeviceAuth(channel: AuthChannel): Promise<void> {
  await channel.write(AUTH_RESET_FRAME);
  await channel.sleep(AUTH_RESET_WAIT_MS);

  await challengeDevice(channel);
  await channel.write(AUTH_PASS);

  const challenge = await channel.next(AUTH_STEP_TIMEOUT_MS);
  if (!isAuthChallenge(challenge)) {
    throw new BudsAuthError(`Expected device challenge, got ${hex(challenge)}`);
  }
  await channel.write(concat([MSG_RESPONSE], jlAuthResponse(challenge.subarray(1))));

  const done = await channel.next(AUTH_STEP_TIMEOUT_MS);
  if (!isAuthPass(done)) throw new BudsAuthError(`Expected pass, got ${hex(done)}`);
}
