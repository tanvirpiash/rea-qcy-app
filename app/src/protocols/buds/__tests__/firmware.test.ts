import { expect, test } from "bun:test";

import {
  buildFirmwareLookupRequest,
  isFirmwareNewer,
  parseFirmwareLookupResponse,
  shouldCheckFirmware,
} from "../firmware";

test("section 8.1 lookup request", () => {
  expect(buildFirmwareLookupRequest("2.0.5")).toEqual({
    url: "https://appcontent.qcy.com/earphoneoOta/findEarphoneoOta",
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: '{"firmwareVersion":"2.0.5","modelId":32882}',
  });
});

test("lookup response", () => {
  const info = parseFirmwareLookupResponse({
    data: { currentVersion: "2.0.6", remarks: "r", firmwareUrl: "u" },
  });
  expect(info).toEqual({
    currentVersion: "2.0.6",
    remarks: "r",
    firmwareUrl: "u",
    promptMessage: "",
    promptImg: "",
  });
  expect(parseFirmwareLookupResponse({ data: null })).toBeNull();
  expect(parseFirmwareLookupResponse(null)).toBeNull();
});

test("version compare", () => {
  expect(isFirmwareNewer("2.0.5", "2.0.6")).toBe(true);
  expect(isFirmwareNewer("2.0.5", "2.1.0")).toBe(true);
  expect(isFirmwareNewer("2.0.5", "2.0.5")).toBe(false);
  expect(isFirmwareNewer("2.0.5", "2.0.4")).toBe(false);
  expect(isFirmwareNewer("2.0.5", "10.0.0")).toBe(true);
  expect(isFirmwareNewer("2.0.5", "x")).toBe(false);
});

test("zero versions skip the lookup", () => {
  expect(shouldCheckFirmware("0.0.0")).toBe(true);
  expect(shouldCheckFirmware("0.0.0.0")).toBe(false);
  expect(shouldCheckFirmware("2.0.5")).toBe(true);
});
