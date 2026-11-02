import { describe, expect, test } from "bun:test";
import { MutationObserver, onlineManager, QueryClient } from "@tanstack/react-query";

import { QUERY_DEFAULTS } from "../queryDefaults";

const client = () => new QueryClient({ defaultOptions: QUERY_DEFAULTS });

const race = <T>(work: Promise<T>) =>
  Promise.race([
    work.then(
      () => "settled",
      () => "settled",
    ),
    new Promise((resolve) => setTimeout(() => resolve("hung"), 200)),
  ]);

describe("offline", () => {
  test("fetchQuery settles with the phone offline", async () => {
    onlineManager.setOnline(false);
    try {
      const result = await race(
        client().fetchQuery({
          queryKey: ["x"],
          retry: false,
          queryFn: () => Promise.reject(new Error("no network")),
        }),
      );
      expect(result).toBe("settled");
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("a mutation settles with the phone offline", async () => {
    onlineManager.setOnline(false);
    try {
      const observer = new MutationObserver(client(), {
        retry: false,
        mutationFn: () => Promise.reject(new Error("no network")),
      });
      expect(await race(observer.mutate())).toBe("settled");
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("stale data still refreshes when the network returns", () => {
    expect(QUERY_DEFAULTS.queries?.refetchOnReconnect).toBe(true);
  });
});
