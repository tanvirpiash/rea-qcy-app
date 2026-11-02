import { describe, expect, test } from "bun:test";

import { concat, fromHex, hex } from "@/lib/bytes";

import {
  AUTH_PASS,
  AUTH_RESET_FRAME,
  JL_AUTH_ADDR,
  JL_AUTH_KEY,
  isAuthChallenge,
  isAuthMessage,
  isAuthPass,
  jlAuthResponse,
  runDeviceAuth,
  type AuthChannel,
} from "../auth";
import { e1 } from "../e1";
import { BudsAuthError, BudsTimeoutError } from "../errors";

const vectors: [string, string][] = [
  ["00000000000000000000000000000000", "9e43df377b3a46ce751634667e215de5"],
  ["000102030405060708090a0b0c0d0e0f", "e5807e887bde07630b4d0e715b3e8991"],
  ["a1b2c3d4e5f60718293a4b5c6d7e8f90", "321c08dc5fcbf77c80e6f1d83ed03688"],
  ["ffffffffffffffffffffffffffffffff", "924603eee2dca10ebc4849ad5644faf7"],
];

describe("E1", () => {
  for (const [rand, output] of vectors) {
    test(`section 4.5 vector ${rand}`, () => {
      expect(hex(e1(JL_AUTH_KEY, fromHex(rand), JL_AUTH_ADDR), "").toLowerCase()).toBe(output);
    });
  }

  test("all-zero key, rand and address", () => {
    const zero = new Uint8Array(16);
    expect(hex(e1(zero, zero, new Uint8Array(6)), "").toLowerCase()).toBe(
      "056c0fe648afcdd4bd40fef76693b113",
    );
  });

  test("section 4.3 constants", () => {
    expect(hex(JL_AUTH_KEY)).toBe("06 77 5F 87 91 8D D4 23 00 5D F1 D8 CF 0C 14 2B");
    expect(hex(JL_AUTH_ADDR)).toBe("11 22 33 33 22 11");
  });

  test("does not modify its inputs", () => {
    const rand = fromHex(vectors[1]![0]);
    const key = Uint8Array.from(JL_AUTH_KEY);
    e1(key, rand, JL_AUTH_ADDR);
    expect(hex(rand, "").toLowerCase()).toBe(vectors[1]![0]);
    expect(hex(key)).toBe(hex(JL_AUTH_KEY));
  });
});

/** Device side of section 4.2. */
function fakeDevice(options: { corrupt?: boolean; dropFirstChallenge?: boolean } = {}) {
  const R2 = fromHex("00112233445566778899AABBCCDDEEFF");
  const toApp: Uint8Array[] = [];
  const writes: Uint8Array[] = [];
  let dropped = false;
  let waiter: ((m: Uint8Array) => void) | null = null;

  const send = (message: Uint8Array) => {
    if (waiter) {
      const resolve = waiter;
      waiter = null;
      resolve(message);
    } else {
      toApp.push(message);
    }
  };

  const channel: AuthChannel = {
    async write(data) {
      writes.push(data);
      if (data.length === 17 && data[0] === 0) {
        if (options.dropFirstChallenge && !dropped) {
          dropped = true;
          return;
        }
        const reply = jlAuthResponse(data.subarray(1));
        if (options.corrupt) reply[0]! ^= 1;
        send(concat([0x01], reply));
      } else if (isAuthPass(data)) {
        send(concat([0x00], R2));
      } else if (data.length === 17 && data[0] === 1) {
        if (hex(data.subarray(1)) === hex(jlAuthResponse(R2))) send(AUTH_PASS);
      }
    },
    next(timeoutMs) {
      const queued = toApp.shift();
      if (queued) return Promise.resolve(queued);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => {
            waiter = null;
            reject(new BudsTimeoutError("step"));
          },
          Math.min(timeoutMs, 5),
        );
        waiter = (message) => {
          clearTimeout(timer);
          resolve(message);
        };
      });
    },
    sleep: () => Promise.resolve(),
    randomBytes: (length) => new Uint8Array(length).fill(0x42),
  };
  return { channel, writes };
}

describe("auth sequence", () => {
  test("section 4.2 reset frame", () => {
    expect(hex(AUTH_RESET_FRAME)).toBe("FE DC BA C0 06 00 02 00 01 EF");
  });

  test("section 4.2 pass message", () => {
    expect(hex(AUTH_PASS)).toBe("02 70 61 73 73");
  });

  test("completes both directions in order", async () => {
    const { channel, writes } = fakeDevice();
    await runDeviceAuth(channel);
    expect(hex(writes[0]!)).toBe(hex(AUTH_RESET_FRAME));
    expect(writes[1]![0]).toBe(0x00);
    expect(hex(writes[1]!.subarray(1))).toBe(hex(new Uint8Array(16).fill(0x42)));
    expect(hex(writes[2]!)).toBe(hex(AUTH_PASS));
    expect(writes[3]![0]).toBe(0x01);
    expect(writes).toHaveLength(4);
  });

  test("fails on a bad device response", async () => {
    const { channel } = fakeDevice({ corrupt: true });
    await expect(runDeviceAuth(channel)).rejects.toBeInstanceOf(BudsAuthError);
  });

  test("retries the app challenge after a timeout", async () => {
    const { channel, writes } = fakeDevice({ dropFirstChallenge: true });
    await runDeviceAuth(channel);
    expect(writes.filter((w) => w.length === 17 && w[0] === 0)).toHaveLength(2);
  });

  test("message classification", () => {
    expect(isAuthChallenge(new Uint8Array(17))).toBe(true);
    expect(isAuthChallenge(new Uint8Array(16))).toBe(false);
    expect(isAuthMessage(AUTH_PASS)).toBe(true);
    expect(isAuthMessage(fromHex("FE DC BA"))).toBe(false);
  });
});
