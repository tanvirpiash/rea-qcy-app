import { expect, mock, test } from "bun:test";

import { dbShape, fileSystemShape } from "../../__tests__/moduleShapes";

let write: (text: string) => Promise<void> = async () => undefined;
let replaced: () => unknown = () => undefined;

mock.module("expo-file-system", () => ({
  ...fileSystemShape,
  Directory: {
    pickDirectoryAsync: async () => ({
      createFile: () => ({ uri: "content://log", write: (text: string) => write(text) }),
    }),
  },
}));
mock.module("../../db", () => ({
  ...dbShape,
  getWireDb: () => Promise.reject(new Error("no database here")),
  onDatabaseReplaced: (listener: () => unknown) => {
    replaced = listener;
  },
}));

const { exportWireLogToFolder, wireLog } = await import("../wireLogInstance");

test("a failed write reaches the caller, and success means the bytes are there", async () => {
  let done = false;
  write = async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    done = true;
  };
  await exportWireLogToFolder();
  expect(done).toBe(true);
  write = () => Promise.reject(new Error("disk full"));
  await expect(exportWireLogToFolder()).rejects.toThrow("disk full");
});

test("Reset app data takes the debug log with it", async () => {
  wireLog.record({ at: 1, device: "watch", direction: "event", note: "x" });
  expect(wireLog.recent()).toHaveLength(1);
  await replaced();
  expect(wireLog.recent()).toHaveLength(0);
});
