import { describe, expect, test } from "bun:test";

import { crc32, FACE_FILE_HEADER, parseFaceFile } from "../../../protocols/watch";
import { checkFaceFile } from "../faceFile";

/** The layout of the gallery's dial 149: id, body length, CRC-32 of the body, 466 x 466. */
function faceFile(id = 0x95, width = 466, height = 466, body = Uint8Array.from([1, 2, 3, 4, 5])) {
  const out = new Uint8Array(FACE_FILE_HEADER + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, id, true);
  view.setUint32(4, body.length, true);
  view.setUint32(8, crc32(body), true);
  view.setUint16(12, width, true);
  view.setUint16(14, height, true);
  out.set([0x00, 0x01, 0xff, 0x03, 0x16, 0xff, 0xff, 0xff], 16);
  out.set(body, FACE_FILE_HEADER);
  return out;
}

const params = { width: 466, height: 466, maxFileSize: 1_000_000 };

describe("parseFaceFile", () => {
  test("reads id and size from a valid file", () => {
    expect(parseFaceFile(faceFile())).toEqual({
      ok: true,
      header: { id: 149, width: 466, height: 466 },
    });
  });

  test("a wrong length is not a face file", () => {
    expect(parseFaceFile(faceFile().subarray(0, 27))).toEqual({ ok: false, reason: "not-a-face" });
    expect(parseFaceFile(new Uint8Array(10))).toEqual({ ok: false, reason: "not-a-face" });
  });

  test("a changed body byte fails the CRC", () => {
    const file = faceFile();
    file[FACE_FILE_HEADER + 2] = 0x99;
    expect(parseFaceFile(file)).toEqual({ ok: false, reason: "damaged" });
  });

  test("reads a file that sits inside a larger buffer", () => {
    const file = faceFile();
    const padded = new Uint8Array(file.length + 8);
    padded.set(file, 8);
    expect(parseFaceFile(padded.subarray(8)).ok).toBe(true);
  });
});

describe("checkFaceFile", () => {
  test("a file for this watch passes", () => {
    expect(checkFaceFile(faceFile(), params)).toEqual({
      ok: true,
      header: { id: 149, width: 466, height: 466 },
    });
  });

  test("names both sizes when the screen differs", () => {
    const result = checkFaceFile(faceFile(0x95, 410, 502), params);
    expect(result).toEqual({
      ok: false,
      message: "This face is made for a 410 x 502 screen. Your watch is 466 x 466.",
    });
  });

  test("refuses a file over the watch's limit", () => {
    const result = checkFaceFile(faceFile(), { ...params, maxFileSize: 10 });
    expect(result.ok).toBe(false);
  });

  test("a limit of 0 means none was reported", () => {
    expect(checkFaceFile(faceFile(), { ...params, maxFileSize: 0 }).ok).toBe(true);
  });

  test("without params only the file is checked", () => {
    expect(checkFaceFile(faceFile(0x95, 410, 502), null).ok).toBe(true);
    expect(checkFaceFile(new Uint8Array(3), null)).toEqual({
      ok: false,
      message: "This is not a watch face file.",
    });
  });
});
