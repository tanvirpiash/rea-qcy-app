/** Rules for a face transfer that fails. Pure, so they are tested. */

import {
  WatchDisconnectedError,
  WatchFileError,
  WatchParameterError,
  WatchTimeoutError,
} from "../../protocols/watch/errors";
import { FaceFileError } from "./faceFile";

/** A third user face deletes one before the upload, so a drop can cost the replaced face. */
export function faceFailureText(error: unknown, replacing: boolean): string {
  if (error instanceof WatchDisconnectedError) {
    return replacing
      ? "The watch disconnected, so the face was not installed. The face it was replacing may be gone."
      : "The watch disconnected, so the face was not installed.";
  }
  if (error instanceof WatchTimeoutError) return "The watch stopped answering. Try again nearer.";
  if (error instanceof WatchParameterError) return "This face is too large for your watch.";
  if (error instanceof FaceFileError) return error.message;
  if (error instanceof WatchFileError) return `The watch refused the file (${error.status}).`;
  return "The face could not be installed.";
}

/** Sending again cannot fix a file that is too large or fails its own check. */
export const canRetryFace = (error: unknown): boolean =>
  !(error instanceof WatchParameterError || error instanceof FaceFileError);
