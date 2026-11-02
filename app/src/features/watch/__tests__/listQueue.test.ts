import { describe, expect, test } from "bun:test";

import { createListQueue } from "../listQueue";

function memoryStore(initial: number[]) {
  const store = {
    list: initial,
    load: async () => store.list,
    save: async (list: number[]) => {
      store.list = list;
    },
  };
  return store;
}

function gate() {
  let open = (_ok: boolean) => {};
  const wait = new Promise<boolean>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

describe("createListQueue", () => {
  test("two quick commits: the second builds on the first", async () => {
    const store = memoryStore([1]);
    const queue = createListQueue(store);
    const sent: number[][] = [];
    const first = gate();
    const send = (list: number[]) => {
      sent.push(list);
      return sent.length === 1 ? first.wait : Promise.resolve(true);
    };
    const one = queue.commit((list) => [...list, 2], send);
    const two = queue.commit((list) => [...list, 3], send);
    first.open(true);
    expect(await one).toBe(true);
    expect(await two).toBe(true);
    expect(sent).toEqual([
      [1, 2],
      [1, 2, 3],
    ]);
  });

  test("a refused commit restores its own starting point, and the next builds on that", async () => {
    const store = memoryStore([1]);
    const queue = createListQueue(store);
    const refused = queue.commit(
      (list) => [...list, 2],
      async () => false,
    );
    const next = queue.commit(
      (list) => [...list, 3],
      async () => true,
    );
    expect(await refused).toBe(false);
    expect(await next).toBe(true);
    expect(store.list).toEqual([1, 3]);
  });

  test("a read waits for a write in flight instead of landing in the middle of it", async () => {
    const store = memoryStore([1]);
    const queue = createListQueue(store);
    const write = gate();
    const commit = queue.commit(
      (list) => [...list, 2],
      () => write.wait,
    );
    const seen: string[] = [];
    const read = queue.read(async () => {
      seen.push("fetched");
      return [9];
    });
    await Promise.resolve();
    expect(seen).toEqual([]);
    write.open(true);
    await commit;
    expect(await read).toBe(true);
    expect(store.list).toEqual([9]);
  });

  test("a failed read leaves the list alone and says so", async () => {
    const store = memoryStore([1]);
    expect(await createListQueue(store).read(async () => null)).toBe(false);
    expect(store.list).toEqual([1]);
  });

  test("a change that returns the same list sends nothing", async () => {
    const store = memoryStore([1]);
    let sends = 0;
    const done = await createListQueue(store).commit(
      (list) => list,
      async () => {
        sends++;
        return true;
      },
    );
    expect(done).toBe(false);
    expect(sends).toBe(0);
  });

  test("a failure does not stop what is queued behind it", async () => {
    const store = memoryStore([1]);
    const queue = createListQueue(store);
    const broken = queue.commit(
      () => {
        throw new Error("boom");
      },
      async () => true,
    );
    const next = queue.commit(
      (list) => [...list, 2],
      async () => true,
    );
    await expect(broken).rejects.toThrow("boom");
    expect(await next).toBe(true);
    expect(store.list).toEqual([1, 2]);
  });
});
