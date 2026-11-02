import { describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { AppReset } from "../../../devices";
import { RESET_CONFIRM, type ResetFlow, runAppReset } from "../resetFlow";

function flow(over: Partial<ResetFlow> = {}) {
  const calls = {
    reset: mock(async (): Promise<AppReset> => ({
      status: "done",
      kept: ["watch"],
      restart: true,
    })),
    restart: mock(() => undefined),
    toast: mock((_text: string) => undefined),
    tell: mock(async (_title: string, _message: string) => undefined),
  };
  const deps: ResetFlow = { confirm: async () => true, ...calls, ...over };
  return { deps, calls };
}

describe("Reset app data", () => {
  test("no without a yes", async () => {
    const { deps, calls } = flow({ confirm: async () => false });
    expect(await runAppReset(deps)).toBe(false);
    expect(calls.reset).not.toHaveBeenCalled();
    expect(calls.restart).not.toHaveBeenCalled();
  });

  test("the sheet names what goes, and is marked destructive", () => {
    expect(RESET_CONFIRM.destructive).toBe(true);
    expect(RESET_CONFIRM.confirmLabel).toBe("Reset app data");
    for (const word of ["health history", "profile", "settings", "alarms", "contacts"]) {
      expect(RESET_CONFIRM.message).toContain(word);
    }
  });

  test("restarts by itself when that is safe", async () => {
    const { deps, calls } = flow();
    expect(await runAppReset(deps)).toBe(true);
    expect(calls.restart).toHaveBeenCalledTimes(1);
    expect(calls.toast).toHaveBeenCalledWith("App data reset.");
    expect(calls.tell).not.toHaveBeenCalled();
  });

  test("says when the devices must be added again", async () => {
    const { deps, calls } = flow({
      reset: async () => ({ status: "done", kept: [], restart: true }),
    });
    await runAppReset(deps);
    expect(calls.toast).toHaveBeenCalledWith("App data reset. Add your devices again.");
  });

  test("tells the owner to reopen when it is not", async () => {
    const { deps, calls } = flow({
      reset: async () => ({ status: "done", kept: ["buds"], restart: false }),
    });
    expect(await runAppReset(deps)).toBe(true);
    expect(calls.restart).not.toHaveBeenCalled();
    expect(calls.tell).toHaveBeenCalledWith(
      "App data reset",
      "Close QCY and open it again to finish.",
    );
  });

  test("busy and failed change nothing on screen but a toast", async () => {
    const busy = flow({ reset: async () => ({ status: "busy" }) });
    expect(await runAppReset(busy.deps)).toBe(false);
    expect(busy.calls.restart).not.toHaveBeenCalled();
    const warn = console.warn;
    console.warn = () => undefined;
    const failed = flow({ reset: async () => ({ status: "failed", error: new Error("x") }) });
    expect(await runAppReset(failed.deps)).toBe(false);
    console.warn = warn;
    expect(failed.calls.toast).toHaveBeenCalledWith("Could not reset app data");
  });
});

describe("it can only be pressed", () => {
  const src = join(import.meta.dir, "..", "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === "__tests__" ? [] : files(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
  const using = (word: RegExp) =>
    files(src)
      .filter((path) => word.test(readFileSync(path, "utf8")))
      .map((path) => path.slice(src.length + 1))
      .sort();

  test("one caller for the reset, one for the delete, none in the startup path", () => {
    expect(using(/\bresetAppData\(/)).toEqual([
      "devices/index.ts",
      "features/devices/ResetAppData.tsx",
    ]);
    expect(using(/\breplaceDatabase\(/)).toEqual(["db/index.ts", "devices/index.ts"]);
    expect(using(/\bdeleteDatabaseAsync\(/)).toEqual(["db/index.ts"]);
    expect(using(/\brunAppReset\(/)).toEqual([
      "features/devices/ResetAppData.tsx",
      "features/devices/resetFlow.ts",
    ]);
  });
});
