import { describe, expect, test } from "bun:test";

import { BudsDisconnectedError, BudsStatusError, BudsTimeoutError } from "@/protocols/buds/errors";

import { classifyFailure, ControlEngine } from "../controlEngine";

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const events = { refused: 0, unresponsive: 0, overlay: {} as Readonly<Record<string, unknown>> };
  let time = 1000;
  const sleeps: number[] = [];
  const engine = new ControlEngine({
    onChange: (overlay) => {
      events.overlay = overlay;
    },
    onRefused: () => events.refused++,
    onUnresponsive: () => events.unresponsive++,
    now: () => time,
    sleep: async (ms) => {
      sleeps.push(ms);
      time += ms;
    },
  });
  return { engine, events, sleeps };
}

describe("classifyFailure", () => {
  test("only a timeout is soft", () => {
    expect(classifyFailure(new BudsTimeoutError("x"))).toBe("soft");
    expect(classifyFailure(new BudsDisconnectedError())).toBe("offline");
    expect(classifyFailure(new BudsStatusError(0xff, 2))).toBe("hard");
  });
});

describe("ControlEngine", () => {
  test("shows the value at once and drops it when the send succeeds", async () => {
    const { engine, events } = setup();
    const send = deferred();
    engine.submit({ key: "a", value: 1, send: () => send.promise });
    expect(events.overlay).toEqual({ a: 1 });
    send.resolve();
    await flush();
    expect(events.overlay).toEqual({});
  });

  test("a single timeout stays silent, keeps the value and reads the state", async () => {
    const { engine, events } = setup();
    let reads = 0;
    engine.submit({
      key: "a",
      value: 1,
      send: () => Promise.reject(new BudsTimeoutError("t")),
      reconcile: () => {
        reads++;
        expect(events.overlay).toEqual({ a: 1 });
        return Promise.resolve();
      },
    });
    await flush();
    expect(reads).toBe(1);
    expect(events.overlay).toEqual({});
    expect(events.refused + events.unresponsive).toBe(0);
  });

  test("a timeout with no way to confirm keeps the choice, and only the second one speaks", async () => {
    const { engine, events } = setup();
    const send = () => Promise.reject(new BudsTimeoutError("t"));
    const reconcile = () => Promise.reject(new BudsTimeoutError("t"));
    engine.submit({ key: "a", value: 1, send, reconcile });
    await flush();
    expect(events.overlay).toEqual({ a: 1 });
    expect(events.unresponsive).toBe(0);
    engine.submit({ key: "a", value: 2, send, reconcile });
    await flush();
    expect(events.overlay).toEqual({ a: 2 });
    expect(events.unresponsive).toBe(1);
  });

  test("a device refusal reverts and reports", async () => {
    const { engine, events } = setup();
    engine.submit({ key: "a", value: 1, send: () => Promise.reject(new BudsStatusError(255, 2)) });
    await flush();
    expect(events.overlay).toEqual({});
    expect(events.refused).toBe(1);
  });

  test("a burst sends the first and the newest only", async () => {
    const { engine } = setup();
    const first = deferred();
    const sent: number[] = [];
    const command = (value: number) => ({
      key: "a",
      value,
      send: () => {
        sent.push(value);
        return value === 1 ? first.promise : Promise.resolve();
      },
    });
    for (const value of [1, 2, 3, 4]) engine.submit(command(value));
    first.resolve();
    await flush();
    expect(sent).toEqual([1, 4]);
  });

  test("minGapMs throttles and the wait still picks the newest value", async () => {
    const { engine, sleeps } = setup();
    const sent: number[] = [];
    const command = (value: number) => ({
      key: "a",
      value,
      minGapMs: 250,
      send: () => {
        sent.push(value);
        return Promise.resolve();
      },
    });
    engine.submit(command(1));
    await flush();
    engine.submit(command(2));
    engine.submit(command(3));
    await flush();
    expect(sent).toEqual([1, 3]);
    expect(sleeps).toEqual([250]);
  });

  test("a device-side change wins over a pending value", async () => {
    const { engine, events } = setup();
    let device = 0;
    engine.submit({
      key: "a",
      value: 1,
      send: () => new Promise(() => {}),
      observe: () => device,
    });
    engine.observe();
    expect(events.overlay).toEqual({ a: 1 });
    device = 7;
    engine.observe();
    expect(events.overlay).toEqual({});
  });

  test("our own earlier send is not mistaken for a device-side change", async () => {
    const { engine, events } = setup();
    const first = deferred();
    let device = 0;
    const command = (value: number, send: () => Promise<void>) => ({
      key: "a",
      value,
      send,
      observe: () => device,
    });
    engine.submit(
      command(1, () =>
        first.promise.then(() => {
          device = 1;
        }),
      ),
    );
    engine.submit(command(2, () => new Promise(() => {})));
    first.resolve();
    await flush();
    engine.observe();
    expect(events.overlay).toEqual({ a: 2 });
  });

  test("the link dropping clears everything pending", async () => {
    const { engine, events } = setup();
    engine.submit({ key: "a", value: 1, send: () => new Promise(() => {}) });
    engine.clear();
    expect(events.overlay).toEqual({});
  });
});

describe("ControlEngine, a device that goes quiet", () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function quiet(settleMs = 1000) {
    const events = { unresponsive: 0, overlay: {} as Readonly<Record<string, unknown>> };
    const pending: (() => void)[] = [];
    const engine = new ControlEngine({
      onChange: (overlay) => {
        events.overlay = overlay;
      },
      onRefused: () => {},
      onUnresponsive: () => events.unresponsive++,
      deadlineMs: 5,
      settleMs,
      later: (_ms, run) => void pending.push(run),
    });
    return { engine, events, pending };
  }

  test("a send that never settles does not hold the key for ever", async () => {
    const { engine } = quiet();
    const sent: number[] = [];
    engine.submit({ key: "a", value: 1, send: () => new Promise(() => {}) });
    await wait(15);
    engine.submit({
      key: "a",
      value: 2,
      send: () => {
        sent.push(2);
        return Promise.resolve();
      },
    });
    await flush();
    expect(sent).toEqual([2]);
  });

  test("a reconcile that never settles is treated like a timeout", async () => {
    const { engine, events } = quiet();
    engine.submit({
      key: "a",
      value: 1,
      send: () => Promise.reject(new BudsTimeoutError("t")),
      reconcile: () => new Promise(() => {}),
    });
    await wait(15);
    expect(events.overlay).toEqual({ a: 1 });
  });

  test("after a drop that left a send hanging, the next value still goes out", async () => {
    const { engine, events } = quiet();
    let sent = false;
    engine.submit({ key: "a", value: 1, send: () => new Promise(() => {}) });
    engine.clear();
    await wait(15);
    engine.submit({
      key: "a",
      value: 2,
      send: () => {
        sent = true;
        return Promise.resolve();
      },
    });
    await flush();
    expect(sent).toBe(true);
    expect(events.overlay).toEqual({});
  });

  test("an unconfirmed value is checked once more, then gives way to what the device reports", async () => {
    const { engine, events, pending } = quiet();
    let reads = 0;
    engine.submit({
      key: "a",
      value: 1,
      send: () => Promise.reject(new BudsTimeoutError("t")),
      reconcile: () => {
        reads++;
        return Promise.reject(new BudsTimeoutError("t"));
      },
    });
    await flush();
    expect(events.overlay).toEqual({ a: 1 });
    expect(pending).toHaveLength(1);
    pending[0]!();
    await flush();
    expect(reads).toBe(2);
    expect(events.overlay).toEqual({});
  });

  test("the late check leaves a newer value alone", async () => {
    const { engine, events, pending } = quiet();
    engine.submit({
      key: "a",
      value: 1,
      send: () => Promise.reject(new BudsTimeoutError("t")),
      reconcile: () => Promise.reject(new BudsTimeoutError("t")),
    });
    await flush();
    engine.submit({ key: "a", value: 2, send: () => new Promise(() => {}) });
    pending[0]!();
    await flush();
    expect(events.overlay).toEqual({ a: 2 });
  });
});
