import { describe, expect, test } from "bun:test";

import { fetchDialFile, type DialFileStore } from "../dialFile";

function store(download: (signal: AbortSignal, sink: Map<string, Uint8Array>) => Promise<void>) {
  const files = new Map<string, Uint8Array>();
  const removed: string[] = [];
  const box: DialFileStore = {
    read: (name) => files.get(name) ?? null,
    remove: (name) => {
      removed.push(name);
      files.delete(name);
    },
    promote: async (from, to) => {
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    download: (_url, _to, signal) => download(signal, files),
  };
  return { box, files, removed };
}

const FILE = new Uint8Array(4096).fill(7);

describe("fetchDialFile", () => {
  test("downloads, then keeps only the finished file", async () => {
    const { box, files } = store(async (_s, sink) => void sink.set("part", FILE));
    expect(await fetchDialFile(box, "final", "part", "u", 1000)).toEqual(FILE);
    expect([...files.keys()]).toEqual(["final"]);
  });

  test("a failed move is the download's failure, and leaves no part file", async () => {
    const { box, files } = store(async (_s, sink) => void sink.set("part", FILE));
    box.promote = () => Promise.reject(new Error("disk full"));
    await expect(fetchDialFile(box, "final", "part", "u", 1000)).rejects.toThrow("disk full");
    expect(files.size).toBe(0);
  });

  test("a finished file is not downloaded twice", async () => {
    let downloads = 0;
    const { box, files } = store(async () => {
      downloads++;
    });
    files.set("final", FILE);
    await fetchDialFile(box, "final", "part", "u", 1000);
    expect(downloads).toBe(0);
  });

  test("a drop mid download leaves nothing that counts as a dial", async () => {
    const { box, files } = store(async (_s, sink) => {
      sink.set("part", FILE.slice(0, 2048));
      throw new Error("connection lost");
    });
    await expect(fetchDialFile(box, "final", "part", "u", 1000)).rejects.toThrow("connection lost");
    expect(files.size).toBe(0);
  });

  test("a tiny body such as an error page is refused", async () => {
    const { box, files } = store(async (_s, sink) => void sink.set("part", new Uint8Array(20)));
    await expect(fetchDialFile(box, "final", "part", "u", 1000)).rejects.toThrow();
    expect(files.size).toBe(0);
  });

  test("a damaged cached file is thrown away and fetched again", async () => {
    const { box, files } = store(async (_s, sink) => void sink.set("part", FILE));
    files.set("final", new Uint8Array(3));
    expect(await fetchDialFile(box, "final", "part", "u", 1000)).toEqual(FILE);
  });

  test("a download that never ends is cancelled at the deadline", async () => {
    let aborted = false;
    const { box } = store(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("cancelled"));
          });
        }),
    );
    await expect(fetchDialFile(box, "final", "part", "u", 5)).rejects.toThrow();
    expect(aborted).toBe(true);
  });
});
