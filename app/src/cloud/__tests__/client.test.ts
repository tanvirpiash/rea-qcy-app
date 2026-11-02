import { beforeEach, describe, expect, test } from "bun:test";

import { APP_VERSION, CloudClient, CloudError, type KeyValueStore } from "../client";

interface Call {
  url: string;
  init: RequestInit;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const tourist = (token: string, userId = 7) =>
  json({ code: 200, data: { token, user: { userId } } });

function memoryStore(): KeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: async (k) => values.get(k) ?? null,
    setItem: async (k, v) => void values.set(k, v),
  };
}

let calls: Call[];
let storage: ReturnType<typeof memoryStore>;

function client(handler: (call: Call, index: number) => Response) {
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as unknown as typeof fetch;
  return new CloudClient({
    storage,
    fetch: fetchImpl,
  });
}

const isTourist = (c: Call) => c.url.includes("user/touristMode");
const header = (c: Call, name: string) => (c.init.headers as Record<string, string>)[name];

beforeEach(() => {
  calls = [];
  storage = memoryStore();
});

describe("tourist session", () => {
  test("a startup burst shares the stored session", async () => {
    await storage.setItem("qcy.cloud.session", JSON.stringify({ token: "OLD", userId: 7 }));
    const c = client((call) => (isTourist(call) ? tourist("NEW") : json({ code: 200, data: 1 })));
    await Promise.all([1, 2, 3].map(() => c.data({ host: "watch", path: "x" })));
    expect(calls.filter(isTourist)).toHaveLength(0);
  });

  test("is fetched lazily and only once, then persisted", async () => {
    const c = client((call) => (isTourist(call) ? tourist("T1") : json({ code: 200, data: 1 })));
    expect(calls).toHaveLength(0);
    await c.data({ host: "watch", path: "a" });
    await c.data({ host: "watch", path: "b" });
    expect(calls.filter(isTourist)).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://appcontent.qcy.com/user/touristMode");
    expect(header(calls[0]!, "Authorization")).toBeUndefined();
    expect(header(calls[1]!, "Authorization")).toBe("Bearer T1");
    expect([...storage.values.values()][0]).toContain("T1");
  });

  test("a stored session survives a restart", async () => {
    await client((call) => (isTourist(call) ? tourist("T1") : json({ code: 200 }))).data({
      host: "watch",
      path: "a",
    });
    calls = [];
    await client(() => json({ code: 200 })).data({ host: "watch", path: "a" });
    expect(calls.filter(isTourist)).toHaveLength(0);
  });

  test("401 refetches with userId and retries once, for status and for body code", async () => {
    for (const denied of [() => json({}, 401), () => json({ code: 401 })]) {
      calls = [];
      storage = memoryStore();
      let token = 0;
      const c = client((call) => {
        if (isTourist(call)) return tourist(`T${++token}`);
        return header(call, "Authorization") === "Bearer T2"
          ? json({ code: 200, data: "ok" })
          : denied();
      });
      expect(await c.data<string>({ host: "watch", path: "a" })).toBe("ok");
      const sessions = calls.filter(isTourist);
      expect(sessions).toHaveLength(2);
      expect(sessions[1]!.url).toEndWith("user/touristMode?userId=7");
    }
  });

  test("gives up after one retry with a plain CloudError", async () => {
    const c = client((call) => (isTourist(call) ? tourist("T") : json({}, 401)));
    await expect(c.data({ host: "watch", path: "a" })).rejects.toBeInstanceOf(CloudError);
    expect(calls.filter((call) => !isTourist(call))).toHaveLength(2);
  });

  test("concurrent 401s share one session refresh", async () => {
    let token = 0;
    const c = client((call) => {
      if (isTourist(call)) return tourist(`T${++token}`);
      return header(call, "Authorization") === "Bearer T1" ? json({}, 401) : json({ code: 200 });
    });
    await c.data({ host: "watch", path: "seed" }).catch(() => {});
    calls = [];
    await Promise.all([c.data({ host: "watch", path: "a" }), c.data({ host: "watch", path: "b" })]);
    expect(calls.filter(isTourist).length).toBeLessThanOrEqual(1);
  });

  test("a failed session is an error, not a crash, and is retried later", async () => {
    let up = false;
    const c = client((call) => {
      if (isTourist(call)) return up ? tourist("T") : json({ code: 500 });
      return json({ code: 200, data: 1 });
    });
    await expect(c.data({ host: "watch", path: "a" })).rejects.toBeInstanceOf(CloudError);
    up = true;
    expect(await c.data<number>({ host: "watch", path: "a" })).toBe(1);
  });
});

describe("requests", () => {
  const ok = () =>
    client((call) => (isTourist(call) ? tourist("T") : json({ code: 200, data: 1 })));

  test("vendor headers", async () => {
    await ok().data({ host: "watch", path: "p" });
    const call = calls.at(-1)!;
    expect(header(call, "sys_")).toBe("android");
    expect(header(call, "app_version")).toBe(APP_VERSION);
    expect(header(call, "lang")).toBe("en");
    expect(header(call, "country")).toBe("US");
  });

  test("hosts, query, json and form bodies", async () => {
    const c = ok();
    await c.data({ host: "watch", path: "p", query: { a: 1, b: "x y" } });
    expect(calls.at(-1)!.url).toBe("https://api.watch.qcy.com/p?a=1&b=x%20y");
    await c.data({ host: "content", path: "j", json: { a: 1 } });
    expect(calls.at(-1)!.url).toStartWith("https://appcontent.qcy.com/j");
    expect(calls.at(-1)!.init.method).toBe("POST");
    expect(header(calls.at(-1)!, "Content-Type")).toBe("application/json; charset=utf-8");
    await c.data({ host: "watch", path: "f", form: { modelId: 1 } });
    expect(calls.at(-1)!.init.body).toBe("modelId=1");
  });

  test("a non-200 body code rejects", async () => {
    const c = client((call) => (isTourist(call) ? tourist("T") : json({ code: 500, msg: "no" })));
    await expect(c.data({ host: "watch", path: "p" })).rejects.toThrow("no");
  });

  test("a network failure is a CloudError", async () => {
    const c = client((call) => {
      if (isTourist(call)) return tourist("T");
      throw new TypeError("Network request failed");
    });
    await expect(c.data({ host: "watch", path: "p" })).rejects.toBeInstanceOf(CloudError);
  });
});

describe("edge cases", () => {
  const session = JSON.stringify({ token: "t", userId: 5 });
  const stored = (text: string | null) => ({
    getItem: async () => text,
    setItem: async () => {},
  });

  test("a response body that stalls fails at the deadline instead of hanging", async () => {
    const stalled = {
      status: 200,
      json: () => new Promise(() => {}),
    } as unknown as Response;
    const client = new CloudClient({
      storage: stored(session),
      fetch: (async () => stalled) as unknown as typeof fetch,
      timeoutMs: 5,
    });
    await expect(client.request({ host: "watch", path: "x" })).rejects.toBeInstanceOf(CloudError);
  });

  test("an already cancelled request does not wait for the deadline", async () => {
    const aborted = new AbortController();
    aborted.abort();
    let signal: AbortSignal | undefined;
    const client = new CloudClient({
      storage: stored(session),
      fetch: ((_: string, init: RequestInit) => {
        signal = init.signal ?? undefined;
        return new Promise((_resolve, reject) => {
          if (signal?.aborted) reject(new Error("aborted"));
        });
      }) as unknown as typeof fetch,
      timeoutMs: 10_000,
    });
    await expect(
      client.request({ host: "watch", path: "x", signal: aborted.signal }),
    ).rejects.toBeInstanceOf(CloudError);
  });

  test("a guest id the server forgot falls back to a new guest", async () => {
    const urls: string[] = [];
    const client = new CloudClient({
      storage: stored(session),
      fetch: (async (url: string) => {
        urls.push(url);
        if (url.includes("touristMode?userId")) return new Response('{"code":500}');
        if (url.includes("touristMode")) {
          return new Response('{"code":200,"data":{"token":"new","user":{"userId":9}}}');
        }
        return url && urls.filter((u) => u.includes("touristMode")).length === 0
          ? new Response("{}", { status: 401 })
          : new Response('{"code":200,"data":1}');
      }) as unknown as typeof fetch,
    });
    expect(await client.data({ host: "watch", path: "x" })).toBe(1);
    expect(urls.filter((u) => u.includes("touristMode"))).toHaveLength(2);
  });
});
