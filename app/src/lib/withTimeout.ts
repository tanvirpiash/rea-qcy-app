/**
 * Deadlines for work the UI waits on. A device call, a native call or a socket can fail to settle
 * in ways no error path covers, and a spinner tied to one never stops. These turn "never" into a
 * rejection. The work itself is not cancelled: late results are simply ignored by the caller.
 */

export class DeadlineError extends Error {
  constructor(message = "Timed out") {
    super(message);
    this.name = "DeadlineError";
  }
}

export function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => Error = () => new DeadlineError(),
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(onTimeout()), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** For long work that reports progress: the deadline restarts every time `alive` is called. */
export function withStallGuard<T>(
  ms: number,
  run: (alive: () => void) => Promise<T>,
  onStall: () => Error = () => new DeadlineError("Stalled"),
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => reject(onStall()), ms);
    };
    arm();
    run(arm).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
