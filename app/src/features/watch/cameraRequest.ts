/** The watch's camera requests. Kept apart from the screen so the lock rule is tested. */

export const CAMERA_OPEN = 1;
export const CAMERA_SHOOT = 2;
export const CAMERA_CLOSE = 3;

export interface CameraRequest {
  instruction: number;
  seq: number;
}

/**
 * Whether the screen should open now, and the sequence number to remember. While locked nothing is
 * marked handled, so the newest request is still waiting on unlock.
 */
export function cameraRequestToOpen(
  request: CameraRequest | null,
  handledSeq: number | undefined,
  locked: boolean,
): { open: boolean; handledSeq: number | undefined } {
  // Numbering restarts after the store is cleared.
  if (!request) return { open: false, handledSeq: undefined };
  if (locked || request.seq === handledSeq) return { open: false, handledSeq };
  return { open: request.instruction === CAMERA_OPEN, handledSeq: request.seq };
}
