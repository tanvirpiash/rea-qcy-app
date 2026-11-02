import { STATUS_NAMES } from "./constants";

export class BudsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class BudsTimeoutError extends BudsError {}

export class BudsDisconnectedError extends BudsError {
  constructor(message = "Buds link disconnected") {
    super(message);
  }
}

export class BudsServiceMissingError extends BudsError {}

export class BudsProtocolError extends BudsError {}

/** The device answered with a non-zero RCSP status. Status 2 means the command is unsupported. */
export class BudsStatusError extends BudsError {
  constructor(
    readonly opcode: number,
    readonly status: number,
  ) {
    const name = STATUS_NAMES[status] ?? "unknown";
    super(`Opcode 0x${opcode.toString(16)} failed with status ${status} (${name})`);
  }
}

/**
 * Opcode 0x19 came back with a non-zero result byte. The vendor defaults a missing result to 0 and
 * has no reader for it, so non-zero as a refusal is inferred.
 */
export class BudsFindDeviceRefusedError extends BudsError {
  constructor(readonly result: number) {
    super(`Find device refused with result ${result}`);
  }
}

export class BudsAuthError extends BudsError {}

/** Raised internally to abort a pending request when the device sends an auth challenge. */
export class BudsAuthDemandedError extends BudsError {
  constructor() {
    super("Device demanded authentication");
  }
}
