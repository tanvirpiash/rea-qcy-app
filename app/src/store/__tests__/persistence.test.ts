import { describe, expect, test } from "bun:test";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { ensureHydrated, resetStore } from "../hydration";
import { DEFAULT_PROFILE, sanitizeProfile, toWatchProfile } from "../profileModel";
import { DEFAULT_SETTINGS, sanitizeSettings, TODAY_CARDS } from "../settingsModel";
import { createTableStorage, type TableRepo } from "../tableStorage";

function table(initial: Record<string, string> = {}) {
  const rows = new Map(Object.entries(initial));
  let failing = false;
  const repo: TableRepo = {
    getString: async (key) => {
      if (failing) throw new Error("database is locked");
      return rows.get(key) ?? null;
    },
    setString: async (key, value) => {
      if (failing) throw new Error("database is locked");
      rows.set(key, value);
    },
    remove: async (key) => void rows.delete(key),
  };
  return { rows, repo, fail: (on: boolean) => (failing = on) };
}

const quiet = () => undefined;

function storeOn(repo: TableRepo) {
  return create<{ a: number; b: number; update(c: Partial<{ a: number; b: number }>): void }>()(
    persist((set) => ({ a: 1, b: 2, update: (c) => set(c) }), {
      name: "s",
      storage: createTableStorage(async () => repo, quiet),
    }),
  );
}

const saved = (state: object) => JSON.stringify({ state, version: 0 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("hydration", () => {
  test("a corrupt row reads as nothing stored instead of failing for ever", async () => {
    const { repo } = table({ "store.s": "{not json" });
    const store = storeOn(repo);
    await ensureHydrated(store);
    expect(store.persist.hasHydrated()).toBe(true);
    expect(store.getState().a).toBe(1);
  });

  test("a read that failed once can be retried", async () => {
    const t = table({ "store.s": saved({ a: 9 }) });
    t.fail(true);
    const store = storeOn(t.repo);
    await settle();
    expect(store.persist.hasHydrated()).toBe(false);
    await expect(ensureHydrated(store)).rejects.toThrow();
    t.fail(false);
    await ensureHydrated(store);
    expect(store.getState().a).toBe(9);
  });

  test("a write before the first good read cannot replace what is saved with defaults", async () => {
    const t = table({ "store.s": saved({ a: 9, b: 8 }) });
    t.fail(true);
    const store = storeOn(t.repo);
    await settle();
    t.fail(false);
    store.getState().update({ a: 3 });
    await settle();
    expect(JSON.parse(t.rows.get("store.s")!).state).toEqual({ a: 9, b: 8 });
  });

  test("writes reach the table once hydrated, and a failed one does not throw", async () => {
    const t = table();
    const store = storeOn(t.repo);
    await ensureHydrated(store);
    store.getState().update({ a: 5 });
    await settle();
    expect(JSON.parse(t.rows.get("store.s")!).state.a).toBe(5);
    t.fail(true);
    store.getState().update({ a: 6 });
    await settle();
  });
});

describe("sanitizeSettings", () => {
  test("the week start keeps only the three choices, Sunday included", () => {
    for (const weekStart of [0, 1, 2, 3, 4, 5, 6]) {
      expect(sanitizeSettings({ weekStart }) as unknown).toEqual({ weekStart });
    }
    for (const weekStart of [7, 1.5, -1, Number.NaN, "6", null]) {
      expect(sanitizeSettings({ weekStart })).toEqual({});
    }
  });

  test("drops unknown keys and wrong types, keeps good values", () => {
    const out = sanitizeSettings({
      legacy: true,
      stepTask: "many",
      calTask: 500,
      units: "furlongs",
      clock24h: false,
      appearance: "dark",
      maxHeart: null,
    });
    expect(out).toEqual({ calTask: 500, clock24h: false, appearance: "dark" });
  });

  test("keeps nullable fields, and null where null is allowed", () => {
    const out = sanitizeSettings({ watchUserId: "123", weatherPlace: null, watchClassicMac: null });
    expect(out).toEqual({ watchUserId: "123", weatherPlace: null, watchClassicMac: null });
  });

  test("todayCards keeps known cards once, and an empty list stays empty", () => {
    expect(sanitizeSettings({ todayCards: ["heart", "gone", "heart", 3] }).todayCards).toEqual([
      "heart",
    ]);
    expect(sanitizeSettings({ todayCards: [] }).todayCards).toEqual([]);
    expect(sanitizeSettings({ todayCards: "x" }).todayCards).toBeUndefined();
  });

  test("a place with no coordinates is no place", () => {
    expect(sanitizeSettings({ weatherPlace: { name: "x" } })).toEqual({});
  });

  test("anything that is not an object is ignored", () => {
    expect(sanitizeSettings(null)).toEqual({});
    expect(sanitizeSettings("x")).toEqual({});
  });

  test("watch choices keep only what the watch can take", () => {
    expect(
      sanitizeSettings({
        dateFormat: "ddMmYyyy",
        oxygenLowLimit: 85,
        sedentaryDays: 62,
        disconnectRemind: null,
      }),
    ).toEqual({
      dateFormat: "ddMmYyyy",
      oxygenLowLimit: 85,
      sedentaryDays: 62,
      disconnectRemind: null,
    });
    expect(
      sanitizeSettings({
        dateFormat: "iso",
        oxygenLowLimit: 70,
        sedentaryDays: 0,
        disconnectRemind: "yes",
      }),
    ).toEqual({});
    expect(sanitizeSettings({ sedentaryDays: 128 })).toEqual({});
  });

  test("defaults survive their own check", () => {
    expect(sanitizeSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(TODAY_CARDS.length).toBeGreaterThan(0);
  });
});

describe("profile", () => {
  test("stored numbers out of range are pulled in, bad ones dropped", () => {
    expect(sanitizeProfile({ heightCm: 0, weightKg: 5000 })).toEqual({
      heightCm: 100,
      weightKg: 200,
    });
    expect(sanitizeProfile({ heightCm: null, gender: "x", birthDate: "soon" })).toEqual({});
  });

  test("the watch never receives an impossible profile", () => {
    const profile = toWatchProfile(
      { ...DEFAULT_PROFILE, heightCm: 0, weightKg: Number.NaN, birthDate: "" },
      2026,
    );
    expect(profile.heightCm).toBe(100);
    expect(profile.weightKg).toBe(DEFAULT_PROFILE.weightKg);
    expect(profile.birthYear).toBe(2000);
    expect(profile.birthMonth).toBe(1);
    expect(profile.birthDay).toBe(1);
  });
});

describe("resetStore", () => {
  const make = () => {
    const t = table({ "store.s": saved({ a: 9, b: 8 }) });
    const store = create<{ a: number; b: number }>()(
      persist(() => ({ a: 1, b: 2 }), {
        name: "s",
        storage: createTableStorage(async () => t.repo),
      }),
    );
    return { store, t };
  };

  test("old values cannot come back with the next save", async () => {
    const { store, t } = make();
    await store.persist.rehydrate();
    expect(store.getState().a).toBe(9);
    resetStore(store);
    expect(store.getState()).toEqual({ a: 1, b: 2 });
    store.setState({ b: 5 });
    await Promise.resolve();
    expect(JSON.parse(t.rows.get("store.s")!).state).toEqual({ a: 1, b: 5 });
  });

  test("what must survive is kept", async () => {
    const { store } = make();
    await store.persist.rehydrate();
    resetStore(store, (state) => ({ b: state.b }));
    expect(store.getState()).toEqual({ a: 1, b: 8 });
  });
});
