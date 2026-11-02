/**
 * Runs `work` with the busy flag on, and off again however it ended. The `finally` lives here
 * because React Compiler skips any component holding one, even inside a nested closure.
 */
export async function withBusy<T>(
  setBusy: (busy: boolean) => void,
  work: () => Promise<T>,
): Promise<T> {
  setBusy(true);
  try {
    return await work();
  } finally {
    setBusy(false);
  }
}
