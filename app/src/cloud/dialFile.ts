/**
 * Dial files. The platform download writes straight to its destination and leaves whatever arrived
 * if the link drops, so downloading to the final name would make a broken file look finished for
 * ever. Only a complete file gets the final name.
 */

export interface DialFileStore {
  /** Null when the file does not exist. */
  read(name: string): Promise<Uint8Array | null> | Uint8Array | null;
  remove(name: string): void;
  promote(from: string, to: string): Promise<void>;
  download(url: string, to: string, signal: AbortSignal): Promise<void>;
}

/** Real dials are hundreds of KB. Anything this small is an error page or an empty body. */
const MIN_DIAL_BYTES = 1024;

const usable = (bytes: Uint8Array | null): bytes is Uint8Array =>
  bytes !== null && bytes.length >= MIN_DIAL_BYTES;

export async function fetchDialFile(
  store: DialFileStore,
  name: string,
  partName: string,
  url: string,
  deadlineMs: number,
): Promise<Uint8Array> {
  const cached = await store.read(name);
  if (usable(cached)) return cached;
  if (cached) store.remove(name);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  try {
    await store.download(url, partName, controller.signal);
    const bytes = await store.read(partName);
    if (!usable(bytes)) throw new Error("The dial file is damaged");
    await store.promote(partName, name);
    return bytes;
  } catch (error) {
    store.remove(partName);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
