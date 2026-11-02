/** Music, both directions (spec 5a.15). Watch-to-app decoding is in events.ts. */

import { ack, ackFd, type Command, frag, short } from "../command";
import { fitU8Length, tlv2, u8, utf16be } from "../codec";

const MUSIC = 0x01e2;

export const PLAY_STATE = { stop: 1, pause: 2, playing: 3 } as const;

export interface MusicPlayInfo {
  singer?: string;
  song?: string;
  playState: number;
  maxVolume: number;
  currentVolume: number;
}

export function encodeMusicPlayInfo(info: MusicPlayInfo): Uint8Array {
  const out: number[] = [];
  const singer = fitU8Length(utf16be(info.singer ?? ""));
  const song = fitU8Length(utf16be(info.song ?? ""));
  if (singer.length > 0) out.push(...tlv2(0xab, 0x01, singer));
  if (song.length > 0) out.push(...tlv2(0xab, 0x02, song));
  out.push(0xab, 0x03, 1, u8(info.playState));
  out.push(0xab, 0x04, 1, u8(info.maxVolume));
  out.push(0xab, 0x05, 1, u8(info.currentVolume));
  return Uint8Array.from(out);
}

export const setMusicPlayInfo = (info: MusicPlayInfo): Command<void> =>
  ackFd(frag(MUSIC, 0xabab, encodeMusicPlayInfo(info)), MUSIC, 0xabab);

export const MUSIC_STATUS = { success: 1, permissionDenied: 2, noMusicPlaying: 3 } as const;

export const setMusicAppStatus = (status: number = MUSIC_STATUS.success): Command<void> =>
  ack(short(0x01, 0xe2, 0xab, 0x06, 0x01, status), MUSIC, 0xab06);

export const setResponseMusicControl = (): Command<void> =>
  ack(short(0x01, 0xe2, 0xab, 0x07, 0x01, 0x01), MUSIC, 0xab07);
