import { expect, mock, test } from "bun:test";

import { fileSystemShape } from "../../__tests__/moduleShapes";

mock.module("expo-file-system", () => fileSystemShape);
mock.module("../instance", () => ({ cloud: {}, queryClient: {} }));

const { watchFirmwareQuery, weatherQuery } = await import("../queries");

test("everything a query sends is in its key, so two callers never share one answer", () => {
  expect(weatherQuery(23.8, 90.4, 1).queryKey).not.toEqual(weatherQuery(23.8, 90.4, 2).queryKey);
  expect(watchFirmwareQuery("002464", "A").queryKey).not.toEqual(
    watchFirmwareQuery("002464", "B").queryKey,
  );
});
