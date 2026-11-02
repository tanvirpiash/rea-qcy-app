import { describe, expect, test } from "bun:test";

import { firmwareCheck } from "../firmwareStatus";

describe("firmwareCheck", () => {
  test("a query that will never run is unknown, not checking", () => {
    const disabled = { isPending: true, fetchStatus: "idle" as const, verdict: undefined };
    expect(firmwareCheck("0.0.0", disabled)).toBe("unknown");
  });

  test("checking only while a request is really running", () => {
    const running = { isPending: true, fetchStatus: "fetching" as const, verdict: undefined };
    expect(firmwareCheck("2.0.5", running)).toBe("checking");
  });

  test("the verdict once there is one, and unknown with no version", () => {
    const done = { isPending: false, fetchStatus: "idle" as const, verdict: "upToDate" as const };
    expect(firmwareCheck("2.0.5", done)).toBe("upToDate");
    expect(firmwareCheck("", done)).toBe("unknown");
  });
});
