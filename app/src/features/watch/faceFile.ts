/** Checks a face file picked from the phone before anything reaches the watch. Pure, so tested. */

import { type FaceFileHeader, parseFaceFile, type WatchFaceParams } from "../../protocols/watch";

export type FaceFileResult = { ok: true; header: FaceFileHeader } | { ok: false; message: string };

const FILE_TEXT = {
  "not-a-face": "This is not a watch face file.",
  damaged: "This face file is damaged. Download it again.",
} as const;

/** A face file that fails its own header check. Sending it again cannot help. */
export class FaceFileError extends Error {
  constructor(readonly reason: keyof typeof FILE_TEXT) {
    super(FILE_TEXT[reason]);
    this.name = "FaceFileError";
  }
}

/** Without params (watch not read yet) only the file itself is checked; the install reads them. */
export function checkFaceFile(
  file: Uint8Array,
  params: Pick<WatchFaceParams, "width" | "height" | "maxFileSize"> | null,
): FaceFileResult {
  const parsed = parseFaceFile(file);
  if (!parsed.ok) return { ok: false, message: FILE_TEXT[parsed.reason] };
  const { header } = parsed;
  if (params && (header.width !== params.width || header.height !== params.height)) {
    return {
      ok: false,
      message: `This face is made for a ${header.width} x ${header.height} screen. Your watch is ${params.width} x ${params.height}.`,
    };
  }
  if (params && params.maxFileSize > 0 && file.length > params.maxFileSize) {
    return { ok: false, message: "This face is too large for your watch." };
  }
  return { ok: true, header };
}
