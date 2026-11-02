import { beforeEach, describe, expect, test } from "bun:test";

import { useLockStore } from "../../../store/lock";
import { createLockController, type LockDeps } from "../controller";
import { initialLock, type LockAfter } from "../lockTiming";

type Result = { success: true } | { success: false; error: string };

function harness(options: { enabled?: boolean; lockAfter?: LockAfter; active?: boolean } = {}) {
  const { enabled = true, lockAfter = "immediately", active = true } = options;
  useLockStore.setState(initialLock({ enabled, lockAfter }));
  const h = {
    now: 1_000 as number | null,
    active,
    level: 3,
    levelFails: false,
    prompts: [] as string[],
    pending: [] as ((result: Result) => void)[],
    cancels: 0,
    saved: [] as [boolean, LockAfter][],
    saveFails: false,
    notices: 0,
    unlocks: 0,
  };
  const deps: LockDeps = {
    clock: () => h.now,
    isActive: () => h.active,
    enrolledLevel: () =>
      h.levelFails ? Promise.reject(new Error("no")) : Promise.resolve(h.level),
    authenticate: (message) => {
      h.prompts.push(message);
      return new Promise((resolve) => h.pending.push(resolve));
    },
    cancelAuth: async () => {
      h.cancels += 1;
      h.pending.shift()?.({ success: false, error: "user_cancel" });
    },
    save: async (on, after) => {
      if (h.saveFails) throw new Error("disk");
      h.saved.push([on, after]);
    },
    noticeTurnedOff: () => {
      h.notices += 1;
    },
    unlocked: () => {
      h.unlocks += 1;
    },
  };
  const controller = createLockController(deps);
  const finish = async (result: Result) => {
    h.pending.shift()?.(result);
    await tick();
  };
  return { h, controller, finish };
}

const tick = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const OK: Result = { success: true };
const CANCEL: Result = { success: false, error: "user_cancel" };
const phase = () => useLockStore.getState().phase;
const contentReady = () => useLockStore.getState().contentReady;

/** A launch that reaches the lock screen and unlocks. */
async function unlocked(options: Parameters<typeof harness>[0] = {}) {
  const t = harness(options);
  t.controller.rootMounted();
  t.controller.screenMounted();
  await tick();
  await t.finish(OK);
  t.h.prompts.length = 0;
  return t;
}

describe("launch", () => {
  beforeEach(() => useLockStore.setState(initialLock(null)));

  test("the routes stay unmounted until the first unlock", async () => {
    const { controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    expect(phase()).toBe("locked");
    expect(contentReady()).toBe(false);
    await finish(OK);
    expect(phase()).toBe("unlocked");
    expect(contentReady()).toBe(true);
  });

  test("off: nothing locks and nothing prompts", async () => {
    const { h, controller } = harness({ enabled: false });
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    expect(phase()).toBe("unlocked");
    expect(contentReady()).toBe(true);
    expect(h.prompts).toEqual([]);
  });

  test("no prompt without a lock screen, as in a headless start", async () => {
    const { h, controller } = harness();
    controller.onAppState("active");
    await tick();
    expect(h.prompts).toEqual([]);
  });

  test("no prompt until the app is in front", async () => {
    const { h, controller } = harness({ active: false });
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    expect(h.prompts).toEqual([]);
    h.active = true;
    controller.onAppState("active");
    await tick();
    expect(h.prompts).toHaveLength(1);
  });

  test("a new activity in the same runtime is a launch, whatever the timeout", async () => {
    const { h, controller } = await unlocked({ lockAfter: "5m" });
    controller.onAppState("background");
    h.now! += 1_000;
    controller.onAppState("active");
    expect(phase()).toBe("unlocked");
    controller.onAppState("background");
    controller.rootMounted();
    expect(phase()).toBe("locked");
    expect(contentReady()).toBe(false);
    controller.screenMounted();
    await tick();
    expect(h.prompts).toHaveLength(1);
  });
});

describe("the automatic prompt", () => {
  test("opens once, and a cancel stays locked with no second prompt", async () => {
    const { h, controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    await finish(CANCEL);
    expect(phase()).toBe("locked");
    expect(useLockStore.getState().message).toBeNull();
    controller.onAppState("background");
    controller.onAppState("active");
    await tick();
    expect(h.prompts).toHaveLength(1);
  });

  test("the prompt's own background and active events do not reopen it", async () => {
    const { h, controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    for (let i = 0; i < 3; i++) {
      controller.onAppState("background");
      controller.onAppState("active");
    }
    await tick();
    expect(h.prompts).toHaveLength(1);
    await finish(OK);
    expect(phase()).toBe("unlocked");
  });

  test("the Unlock button works after a cancel", async () => {
    const { h, controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    await finish(CANCEL);
    void controller.unlock();
    await tick();
    expect(h.prompts).toHaveLength(2);
    await finish(OK);
    expect(phase()).toBe("unlocked");
  });
});

describe("failure never sticks", () => {
  const atLock = async () => {
    const t = harness();
    t.controller.rootMounted();
    t.controller.screenMounted();
    await tick();
    return t;
  };

  test("lockout explains itself and can be retried", async () => {
    const { h, controller, finish } = await atLock();
    await finish({ success: false, error: "lockout" });
    expect(useLockStore.getState().message).toContain("Too many attempts");
    void controller.unlock();
    await tick();
    expect(h.prompts).toHaveLength(2);
    expect(useLockStore.getState().message).toBeNull();
  });

  test("native still busy gets cleared, so the next press works", async () => {
    const { h, controller, finish } = await atLock();
    await finish({ success: false, error: "app_cancel" });
    expect(h.cancels).toBe(1);
    void controller.unlock();
    await tick();
    expect(h.prompts).toHaveLength(2);
  });

  test("a prompt that never settled is cancelled by the button", async () => {
    const { h, controller, finish } = await atLock();
    h.pending.length = 0; // The activity went away with it.
    void controller.unlock();
    await tick();
    expect(h.cancels).toBe(1);
    expect(h.prompts).toHaveLength(2);
    await finish(OK);
    expect(phase()).toBe("unlocked");
  });

  test("a superseded prompt's late result is ignored", async () => {
    const { h, controller, finish } = await atLock();
    const stale = h.pending[0]!;
    h.pending.length = 0;
    void controller.unlock();
    await tick();
    stale(OK);
    await tick();
    expect(phase()).toBe("locked");
    await finish(CANCEL);
    expect(phase()).toBe("locked");
  });

  test("a new activity abandons a prompt that died with the old one", async () => {
    const { h, controller } = await atLock();
    h.pending.length = 0;
    controller.rootMounted();
    expect(h.cancels).toBe(1);
    controller.screenMounted();
    await tick();
    expect(h.prompts).toHaveLength(2);
  });

  test("an unreadable security level still prompts", async () => {
    const t = harness();
    t.h.levelFails = true;
    t.controller.rootMounted();
    t.controller.screenMounted();
    await tick();
    expect(t.h.prompts).toHaveLength(1);
  });
});

describe("no screen lock left", () => {
  test("biometrics removed: the credential still unlocks, nothing turns off", async () => {
    const t = harness();
    t.h.level = 1;
    t.controller.rootMounted();
    t.controller.screenMounted();
    await tick();
    await t.finish(OK);
    expect(phase()).toBe("unlocked");
    expect(useLockStore.getState().enabled).toBe(true);
    expect(t.h.notices).toBe(0);
  });

  test("no credential at all: unlocks, turns off and says so", async () => {
    const t = harness();
    t.h.level = 0;
    t.controller.rootMounted();
    t.controller.screenMounted();
    await tick();
    expect(t.h.prompts).toEqual([]);
    expect(phase()).toBe("unlocked");
    expect(contentReady()).toBe(true);
    expect(useLockStore.getState().enabled).toBe(false);
    expect(t.h.saved.at(-1)).toEqual([false, "immediately"]);
    expect(t.h.notices).toBe(1);
  });

  test("the prompt reporting none does the same", async () => {
    const { h, controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    await finish({ success: false, error: "not_enrolled" });
    expect(phase()).toBe("unlocked");
    expect(h.notices).toBe(1);
  });

  test("a failed save does not lock the owner out either", async () => {
    const t = harness();
    t.h.level = 0;
    t.h.saveFails = true;
    t.controller.rootMounted();
    t.controller.screenMounted();
    await tick();
    expect(phase()).toBe("unlocked");
    expect(t.h.notices).toBe(1);
  });

  test("not_available with a screen lock stays locked and can retry", async () => {
    const { h, controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    await finish({ success: false, error: "not_available" });
    expect(phase()).toBe("locked");
    expect(useLockStore.getState().message).toContain("Could not unlock");
    expect(h.notices).toBe(0);
  });
});

describe("background", () => {
  test("leaving covers at once, before the return is judged", async () => {
    const { controller } = await unlocked({ lockAfter: "5m" });
    controller.onAppState("background");
    expect(phase()).toBe("covered");
  });

  test("immediately locks on return and prompts once", async () => {
    const { h, controller, finish } = await unlocked();
    controller.onAppState("background");
    controller.onAppState("active");
    await tick();
    expect(phase()).toBe("locked");
    expect(contentReady()).toBe(true);
    controller.screenMounted();
    await tick();
    expect(h.prompts).toHaveLength(1);
    await finish(OK);
    expect(phase()).toBe("unlocked");
  });

  test("within the timeout it just uncovers", async () => {
    const { h, controller } = await unlocked({ lockAfter: "1m" });
    controller.onAppState("background");
    h.now! += 59_000;
    controller.onAppState("active");
    expect(phase()).toBe("unlocked");
  });

  test("past the timeout it locks", async () => {
    const { h, controller } = await unlocked({ lockAfter: "1m" });
    controller.onAppState("background");
    h.now! += 60_000;
    controller.onAppState("active");
    expect(phase()).toBe("locked");
  });

  test("a clock going backward locks, as does an unreadable one", async () => {
    const a = await unlocked({ lockAfter: "5m" });
    a.controller.onAppState("background");
    a.h.now = 10;
    a.controller.onAppState("active");
    expect(phase()).toBe("locked");
    const b = await unlocked({ lockAfter: "5m" });
    b.controller.onAppState("background");
    b.h.now = null;
    b.controller.onAppState("active");
    expect(phase()).toBe("locked");
  });

  test("a result landing before the return from the prompt does not relock", async () => {
    const { h, controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    controller.onAppState("background");
    await finish(OK);
    expect(phase()).toBe("covered");
    h.now! += 500;
    controller.onAppState("active");
    await tick();
    expect(phase()).toBe("unlocked");
    expect(h.prompts).toHaveLength(1);
  });

  test("really leaving after that still locks", async () => {
    const { h, controller, finish } = harness();
    controller.rootMounted();
    controller.screenMounted();
    await tick();
    controller.onAppState("background");
    await finish(OK);
    h.now! += 10_000;
    controller.onAppState("active");
    expect(phase()).toBe("locked");
  });

  test("off: leaving changes nothing", async () => {
    const { controller } = harness({ enabled: false });
    controller.onAppState("background");
    expect(phase()).toBe("unlocked");
  });
});

describe("the switch", () => {
  test("turning on needs a successful prompt, then saves", async () => {
    const { h, controller, finish } = harness({ enabled: false });
    const result = controller.setEnabled(true);
    await tick();
    expect(useLockStore.getState().enabled).toBe(false);
    await finish(OK);
    expect(await result).toBe("done");
    expect(useLockStore.getState().enabled).toBe(true);
    expect(h.saved).toEqual([[true, "immediately"]]);
    expect(phase()).toBe("unlocked");
  });

  test("a cancel changes nothing, either way", async () => {
    const off = harness({ enabled: false });
    const on = off.controller.setEnabled(true);
    await tick();
    await off.finish(CANCEL);
    expect(await on).toBe("cancelled");
    expect(useLockStore.getState().enabled).toBe(false);

    const t = await unlocked();
    const result = t.controller.setEnabled(false);
    await tick();
    await t.finish(CANCEL);
    expect(await result).toBe("cancelled");
    expect(useLockStore.getState().enabled).toBe(true);
    expect(t.h.saved).toEqual([]);
  });

  test("turning off needs a successful prompt", async () => {
    const { h, controller, finish } = await unlocked();
    const result = controller.setEnabled(false);
    await tick();
    expect(h.prompts).toEqual(["Turn off app lock"]);
    await finish(OK);
    expect(await result).toBe("done");
    expect(useLockStore.getState().enabled).toBe(false);
  });

  test("with no screen lock it cannot turn on", async () => {
    const { h, controller } = harness({ enabled: false });
    h.level = 0;
    expect(await controller.setEnabled(true)).toBe("noCredential");
    expect(h.prompts).toEqual([]);
    expect(useLockStore.getState().enabled).toBe(false);
  });

  test("a failed save keeps the old value", async () => {
    const { h, controller, finish } = harness({ enabled: false });
    h.saveFails = true;
    const result = controller.setEnabled(true);
    await tick();
    await finish(OK);
    expect(await result).toBe("failed");
    expect(useLockStore.getState().enabled).toBe(false);
  });

  test("the prompt's own trip to the background does not lock the app", async () => {
    const { controller, finish } = await unlocked();
    const result = controller.setEnabled(false);
    await tick();
    controller.onAppState("background");
    controller.onAppState("active");
    await finish(CANCEL);
    await result;
    expect(phase()).toBe("unlocked");
  });

  test("leaving during its prompt still counts as leaving", async () => {
    const { h, controller, finish } = await unlocked();
    const result = controller.setEnabled(false);
    await tick();
    controller.onAppState("background");
    await finish(CANCEL);
    await result;
    expect(phase()).toBe("covered");
    h.now! += 10_000;
    controller.onAppState("active");
    expect(phase()).toBe("locked");
  });

  test("the time saves and survives", async () => {
    const { h, controller } = await unlocked();
    expect(await controller.setLockAfter("5m")).toBe(true);
    expect(useLockStore.getState().lockAfter).toBe("5m");
    expect(h.saved.at(-1)).toEqual([true, "5m"]);
    h.saveFails = true;
    expect(await controller.setLockAfter("1m")).toBe(false);
    expect(useLockStore.getState().lockAfter).toBe("5m");
  });
});
