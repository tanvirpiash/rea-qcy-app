/** Raised when no matching response arrived. The SDK equivalent is result 408. */
export class WatchTimeoutError extends Error {
  constructor(what: string) {
    super(`Watch timeout: ${what}`);
    this.name = "WatchTimeoutError";
  }
}

/** The link dropped, or the client is not in a state that may send commands. */
export class WatchDisconnectedError extends Error {
  constructor(what = "not connected") {
    super(`Watch disconnected: ${what}`);
    this.name = "WatchDisconnectedError";
  }
}

/** Parameters cannot be encoded. The SDK equivalent is local result 701, nothing is sent. */
export class WatchParameterError extends Error {
  constructor(what: string) {
    super(`Watch parameter error: ${what}`);
    this.name = "WatchParameterError";
  }
}

export type BindFailure =
  | "cancelled-on-watch"
  | "confirm-timeout"
  | "pairing-no-response"
  | "no-restart-after-account-change"
  | "gatt-setup-failed";

export class WatchBindError extends Error {
  constructor(
    readonly reason: BindFailure,
    detail?: string,
  ) {
    super(`Watch bind failed: ${reason}${detail ? ` (${detail})` : ""}`);
    this.name = "WatchBindError";
  }
}

/** The watch ended a file transfer. `status` is byte 5 of the 0xAC02 frame, spec 5c.3. */
export class WatchFileError extends Error {
  constructor(
    readonly status: number,
    what: string,
  ) {
    super(`Watch file transfer failed: ${what} (status ${status})`);
    this.name = "WatchFileError";
  }
}
