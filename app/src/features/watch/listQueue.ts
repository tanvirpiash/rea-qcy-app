/**
 * Whole-list settings the watch owns: alarms and quick replies. Every read and write of one list
 * runs in turn, so a change always builds on the list as it now stands, and a read can never land
 * in the middle of a write. No React Native imports, so it is tested.
 */

export interface ListStore<T> {
  load(): Promise<T[]>;
  save(list: T[]): Promise<void>;
}

export interface ListQueue<T> {
  /** Replaces the local list with what `fetch` returns. Resolves false when it returned null. */
  read(fetch: () => Promise<T[] | null>): Promise<boolean>;
  /**
   * Saves the change at once and sends it, putting the list back if `send` says no. A change that
   * returns the same list does nothing. Resolves true once the watch has it.
   */
  commit(change: (list: T[]) => T[], send: (list: T[]) => Promise<boolean>): Promise<boolean>;
}

export function createListQueue<T>(store: ListStore<T>): ListQueue<T> {
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <R>(work: () => Promise<R>): Promise<R> => {
    const run = tail.then(work, work);
    tail = run.catch(() => undefined);
    return run;
  };
  return {
    read: (fetch) =>
      inTurn(async () => {
        const list = await fetch();
        if (!list) return false;
        await store.save(list);
        return true;
      }),
    commit: (change, send) =>
      inTurn(async () => {
        const previous = await store.load();
        const next = change(previous);
        if (next === previous) return false;
        await store.save(next);
        if (await send(next)) return true;
        await store.save(previous);
        return false;
      }),
  };
}
