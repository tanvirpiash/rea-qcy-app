/** Multi-step transfers: ACK paced writes, contacts, quick replies, file upload (spec 5a.12, 5c). */

import { readU16be } from "../../lib/bytes";
import { ack, type Command, short } from "./command";
import {
  type Contact,
  CONTACT_STEP,
  contactsSegment,
  contactsStart,
  encodeContactSegments,
  encodeSmsReplySegments,
  smsReplySegment,
} from "./commands/notifications";
import { UPLOAD_PAUSE_EVERY_SECTIONS, UPLOAD_WINDOW_BYTES } from "./constants";
import { WatchFileError, WatchParameterError } from "./errors";
import { fragment, type InboundMessage } from "./framing";
import { sleep, type WatchSession } from "./transport";

const FACE = 0x01e3;
const STATUS_FLAG = 0xac02;

/** Spec 5c.1: one packet, wait for its `idx` ack, and so on, then the end packet. */
export async function sendAckPaced(
  session: WatchSession,
  head: number,
  flag: number,
  data: Uint8Array,
): Promise<void> {
  const packets = fragment(head, flag, data, session.maxPacket);
  for (const packet of packets) {
    const idx = packet[4]!;
    const command: Command<void> = {
      out: { kind: "short", bytes: packet },
      expect: { head, flag, test: (m) => m.packet[4] === idx },
      decode: () => undefined,
    };
    await session.exec(command);
  }
}

const CONTACT_MAX_RESENDS = 3;

/** Spec 5a.12. The watch drives segments through 0xAB06, byte 5. */
export async function syncContacts(session: WatchSession, contacts: Contact[]): Promise<void> {
  const segments = encodeContactSegments(contacts);
  // The SDK returns 701 for an empty result and sends nothing, so "delete all" has no wire form.
  if (segments.length === 0) throw new WatchParameterError("no contact with a phone number");
  let step = await session.exec(contactsStart());
  let index = -1;
  let resends = 0;
  for (;;) {
    if (step === CONTACT_STEP.start) index = 0;
    else if (step === CONTACT_STEP.next) index++;
    else if (step === CONTACT_STEP.resend && index >= 0 && resends < CONTACT_MAX_RESENDS) resends++;
    else throw new WatchFileError(step, "contact sync stopped by the watch");
    if (step !== CONTACT_STEP.resend) resends = 0;
    const segment = segments[index];
    if (!segment) return;
    step = await session.exec(contactsSegment(segment));
  }
}

/** Spec 5a.12: each FD ack releases the next segment. */
export async function syncSmsReplies(session: WatchSession, replies: string[]): Promise<void> {
  const segments = encodeSmsReplySegments(replies);
  if (segments.length === 0) throw new WatchParameterError("no quick reply text");
  for (const segment of segments) await session.exec(smsReplySegment(segment));
}

export const UPLOAD_KIND = {
  watchFace: { type: 1, flag: 0xab01 },
  imageFace: { type: 2, flag: 0xab02 },
} as const;

export const UPLOAD_STATUS = {
  complete: 1,
  ready: 2,
  cancelled: 3,
  crcFailed: 4,
  tooLarge: 5,
  rewind: 6,
  continue: 7,
  tooManyFaces: 8,
} as const;

const FAILURES: Record<number, string> = {
  [UPLOAD_STATUS.cancelled]: "cancelled by the watch",
  [UPLOAD_STATUS.crcFailed]: "CRC failure",
  [UPLOAD_STATUS.tooLarge]: "file too large",
  [UPLOAD_STATUS.tooManyFaces]: "too many faces",
};

/** Far more than a bad link needs. A watch past this is not making progress. */
const MAX_REWINDS = 64;

export interface UploadOptions {
  kind: (typeof UPLOAD_KIND)[keyof typeof UPLOAD_KIND];
  data: Uint8Array;
  /** Units are sections, as in the SDK. */
  onProgress?: (sent: number, total: number) => void;
}

const statusOf = (m: InboundMessage): number => m.packet[5] ?? 0;
/** Upload status pushes (spec 5c.3). Only an upload in progress reads them. */
export const isUploadStatus = (m: InboundMessage) => m.head === FACE && m.flag === STATUS_FLAG;

/**
 * Upload engine, spec 5c.3. No per-section CRC. Flow control fails open: a missing "continue"
 * only stalls 5 s. A rewind seeks immediately, and the final result gets a timeout, which are the
 * spec's two recommended departures from the SDK.
 */
export async function uploadFile(session: WatchSession, options: UploadOptions): Promise<void> {
  const { timing } = session;
  const { data, kind } = options;
  if (data.length === 0) throw new WatchParameterError("empty file");
  const size = session.maxPacket - 6;
  const total = Math.ceil(data.length / size);

  let rewindTo: number | null = null;
  let wakeSender: (() => void) | null = null;
  const wake = () => {
    wakeSender?.();
    wakeSender = null;
  };
  const unsubscribe = session.subscribe((m) => {
    if (!isUploadStatus(m)) return;
    const status = statusOf(m);
    if (status === UPLOAD_STATUS.continue) wake();
    if (status === UPLOAD_STATUS.rewind && m.packet.length >= 8) {
      rewindTo = readU16be(m.packet, 6);
      wake();
    }
  });

  const terminal = session.expectMessage(
    {
      head: FACE,
      flag: STATUS_FLAG,
      test: (m) => statusOf(m) === UPLOAD_STATUS.complete || statusOf(m) in FAILURES,
    },
    "upload result",
    timing.uploadResultTimeout,
  );
  let settled = false;
  let failure: unknown = null;
  const finished = terminal.promise.then(
    (m) => {
      settled = true;
      const status = statusOf(m);
      if (status !== UPLOAD_STATUS.complete) {
        failure = new WatchFileError(status, FAILURES[status] ?? "unknown");
      }
      wake();
    },
    (error: unknown) => {
      settled = true;
      failure = error;
      wake();
    },
  );

  const ready = session.expectMessage(
    { head: FACE, flag: STATUS_FLAG, test: (m) => statusOf(m) === UPLOAD_STATUS.ready },
    "upload ready",
    timing.uploadReadyTimeout,
  );

  /** Waits for a wake or the fail-open timeout. */
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wakeSender = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  let rewinds = 0;
  /** Takes the pending rewind. Past the limit nothing else would ever end this upload. */
  const takeRewind = (target: number): number => {
    rewindTo = null;
    if (++rewinds > MAX_REWINDS) {
      throw new WatchFileError(UPLOAD_STATUS.rewind, "rewound too many times");
    }
    return target;
  };

  const writeSection = async (section: number) => {
    const chunk = data.subarray(section * size, (section + 1) * size);
    const packet = new Uint8Array(6 + chunk.length);
    packet.set([0x01, 0xe4, kind.flag >> 8, kind.flag & 0xff, section >> 8, section & 0xff]);
    packet.set(chunk, 6);
    await session.writeBulk(packet);
    options.onProgress?.(section + 1, total);
  };

  try {
    // A missing Start ack returns silently in the SDK; the Ready status is what matters.
    await session
      .exec(ack(short(0x01, 0xe3, 0xab, 0x03, 0x01, kind.type), FACE, 0xab03))
      .catch((error: unknown) => {
        if ((error as Error).name !== "WatchTimeoutError") throw error;
      });
    ready.arm();
    await Promise.race([ready.promise, finished]);
    if (failure) throw failure;

    let section = 0;
    let window = 0;
    let endSent = false;
    while (!settled) {
      while (section < total && !settled) {
        const current: number = section;
        await writeSection(current);
        section = current + 1;
        if (rewindTo !== null) {
          section = takeRewind(rewindTo);
          // Writes can resolve without a timer running. Without this a loop of them starves the
          // timers and the notifications it depends on.
          await sleep(timing.uploadPause);
          continue;
        }
        if (section >= total) break;
        const reached = Math.floor((section * size) / UPLOAD_WINDOW_BYTES);
        if (reached !== window) {
          window = reached;
          await pause(timing.uploadWindowTimeout);
          if (rewindTo === null) await sleep(timing.uploadPause);
        } else if (current > 0 && current % UPLOAD_PAUSE_EVERY_SECTIONS === 0) {
          await sleep(timing.uploadPause);
        }
      }
      if (settled) break;
      if (!endSent) {
        await sleep(timing.uploadEndDelay);
        await session.send(short(0x01, 0xe3, 0xab, 0x04, 0x01, kind.type));
        endSent = true;
        terminal.arm();
      }
      // The result can land during the end packet's own gate, and then nothing would wake this.
      if (!settled) await pause(timing.uploadResultTimeout);
      if (rewindTo !== null) section = takeRewind(rewindTo);
    }
    await finished;
    if (failure) throw failure;
  } finally {
    unsubscribe();
    ready.cancel();
    terminal.cancel();
  }
}
