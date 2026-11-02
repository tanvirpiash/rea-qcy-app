/**
 * zustand's `persist` marks a store hydrated only after a good read. A failed read just stops, so
 * waiting on `onFinishHydration` would wait for ever, and everything behind it with it. This asks
 * again and rejects when the store still cannot be read, so the caller can retry later.
 */

export interface Hydratable {
  persist: { hasHydrated(): boolean; rehydrate(): Promise<void> | void };
}

export async function ensureHydrated(store: Hydratable): Promise<void> {
  if (store.persist.hasHydrated()) return;
  await store.persist.rehydrate();
  if (!store.persist.hasHydrated()) throw new Error("Could not read saved settings");
}

export interface Resettable<S> {
  getState(): S;
  getInitialState(): S;
  setState(state: NoInfer<S>, replace: true): unknown;
}

/** A store's memory back to its defaults, plus whatever `keep` picks from what it held. */
export function resetStore<S>(store: Resettable<S>, keep?: (state: S) => Partial<S>): void {
  const kept = keep?.(store.getState());
  store.setState({ ...store.getInitialState(), ...kept }, true);
}
