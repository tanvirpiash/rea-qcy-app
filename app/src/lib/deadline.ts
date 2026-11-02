/**
 * The one deadline. The work keeps running when it fires: a promise cannot be cancelled, so the
 * caller must leave things safe for a late finish.
 */

export class DeadlineError extends Error {
  constructor(what: string) {
    super(`${what} never finished`);
    this.name = "DeadlineError";
  }
}

export function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  onExpired: string | (() => Error),
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(typeof onExpired === "string" ? new DeadlineError(onExpired) : onExpired()),
      ms,
    );
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}
