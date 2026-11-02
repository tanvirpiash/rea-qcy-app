import { beforeEach, expect, mock, test } from "bun:test";

import { dbShape, fileSystemShape } from "@/__tests__/moduleShapes";

const events: string[] = [];
let failWrites = false;
let pick: () => Promise<unknown>;

const folder = {
  createFile: (name: string) => {
    events.push(`create ${name}`);
    return {
      write: async (text: string, options: { append?: boolean }) => {
        if (failWrites) throw new Error("disk full");
        events.push(`write append=${options.append} ${text.length > 0}`);
      },
      delete: () => events.push(`delete ${name}`),
    };
  },
};

const repos = {
  health: {
    extent: async () => ({ count: 2, first: "20260101" }),
    steps: async () => {
      events.push("read");
      return [{ calendar: "20260101", steps: 1 }];
    },
  },
  weight: {
    extent: async () => ({ count: 1, first: "20260101" }),
    list: async () => [{ calendar: "20260101", weightKg: 72 }],
  },
};

mock.module("expo-file-system", () => ({
  ...fileSystemShape,
  Directory: { pickDirectoryAsync: () => pick() },
}));
mock.module("@/db", () => ({ ...dbShape, getRepos: async () => repos }));
mock.module("@/store/profile", () => ({
  useProfileStore: { getState: () => ({ heightCm: 180 }) },
}));

const { readBundle, saveBundle } = await import("../exportRun");

beforeEach(() => {
  events.length = 0;
  failWrites = false;
  pick = async () => {
    events.push("picker");
    return folder;
  };
});

test("a count needs no rows, and the picker opens before any are read", async () => {
  const bundle = await readBundle(["steps"], null, "20260101");
  expect(events).toEqual([]);
  await saveBundle(bundle, "csv");
  expect(events[0]).toBe("picker");
  expect(events[1]).toStartWith("create qcy-steps");
  expect(events[2]).toBe("read");
  expect(events.some((e) => e.startsWith("write append=true"))).toBe(true);
});

test("dismissing the picker reads nothing", async () => {
  const bundle = await readBundle(["steps"], null, "20260101");
  pick = () => Promise.reject(new Error("dismissed"));
  await expect(saveBundle(bundle, "json")).rejects.toThrow("dismissed");
  expect(events).toEqual([]);
});

test("a failed write fails the export and leaves no partial file", async () => {
  const bundle = await readBundle(["steps"], null, "20260101");
  failWrites = true;
  await expect(saveBundle(bundle, "json")).rejects.toThrow("disk full");
  expect(events.at(-1)).toStartWith("delete qcy-health");
});

test("weight rows get their BMI from the current height", async () => {
  const written: string[] = [];
  const bundle = await readBundle(["weight"], null, "20260101");
  pick = async () => ({
    createFile: () => ({
      write: async (text: string) => void written.push(text),
      delete: () => undefined,
    }),
  });
  await saveBundle(bundle, "csv");
  expect(written.join("")).toContain("calendar,weightKg,bmi\n20260101,72,22.2\n");
});
