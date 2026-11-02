import { expect, mock, test } from "bun:test";

import { fileSystemShape } from "@/__tests__/moduleShapes";

let copy: () => Promise<void> = async () => undefined;

mock.module("expo-file-system", () => ({
  ...fileSystemShape,
  File: class {
    uri = "file:///documents/face.jpg";
    copy = () => copy();
  },
  Paths: { document: "documents" },
}));
mock.module("expo-image-manipulator", () => ({ ImageManipulator: {}, SaveFormat: {} }));

const { keepPhoto } = await import("../photoFace");

test("the URI comes back only once the copy has finished", async () => {
  let finished = false;
  copy = async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    finished = true;
  };
  await keepPhoto("file:///cache/a.jpg");
  expect(finished).toBe(true);
});

test("a failed copy reaches the caller, so no blank tile is saved", async () => {
  copy = () => Promise.reject(new Error("disk full"));
  await expect(keepPhoto("file:///cache/a.jpg")).rejects.toThrow("disk full");
});
