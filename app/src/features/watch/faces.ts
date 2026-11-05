/**
 * Face state lives here rather than in a screen: a transfer takes minutes, holds the watch's
 * command queue and must keep reporting if the user leaves the screen.
 */

import { create } from "zustand";

import { getDeviceManager } from "../../devices";
import { coalesce } from "../../lib/coalesce";
import { withStallGuard, withTimeout } from "../../lib/withTimeout";
import {
  FACE_TYPE,
  type WatchClient,
  WatchDisconnectedError,
  type WatchFaceInfo,
  type WatchFaceParams,
  WatchTimeoutError,
} from "../../protocols/watch";
import { canRetryFace, faceFailureText } from "./faceJob";

export type FaceJobPhase = "downloading" | "sending" | "failed" | "done";

export interface FaceJob {
  /** The dial id, or `photo`. */
  key: string;
  title: string;
  phase: FaceJobPhase;
  /** 0..1 while sending. */
  progress: number;
  failure?: string;
  /** The same job could succeed if sent again. */
  retryable?: boolean;
}

interface FaceState {
  params: WatchFaceParams | null;
  installed: WatchFaceInfo[];
  loading: boolean;
  loadFailed: boolean;
  job: FaceJob | null;
}

export const useFaceStore = create<FaceState>(() => ({
  params: null,
  installed: [],
  loading: false,
  loadFailed: false,
  job: null,
}));

export const isCurrentFace = (face: WatchFaceInfo) => (face.type & FACE_TYPE.current) !== 0;
export const isDeletableFace = (face: WatchFaceInfo) => (face.type & FACE_TYPE.deletable) !== 0;
export const isPhotoFace = (face: WatchFaceInfo) => (face.type & FACE_TYPE.photo) !== 0;

/**
 * Faces added from the gallery or a file, the ones On your watch lists. The watch reports its
 * built-in faces with only an id and a version, no name or picture, so they are picked on the watch
 * itself; the photo face is handled on Use your photo (owner decisions).
 */
export const isAddedFace = (face: WatchFaceInfo) => isDeletableFace(face) && !isPhotoFace(face);

/** The vendor policy the client enforces: a third user face replaces one. */
export const needsReplacement = (installed: readonly WatchFaceInfo[], limit: number) =>
  installed.filter(isDeletableFace).length >= limit;

const slow = (what: string) => () => new WatchTimeoutError(what);

const FACE_READ_DEADLINE_MS = 30_000;
/** Preparing covers a download or a photo render, each with its own limits. */
const PREPARE_DEADLINE_MS = 3 * 60_000;
/** Between progress reports. A whole transfer takes minutes, one chunk does not. */
const TRANSFER_STALL_MS = 45_000;

/** A face change was reported twice and read three times in the 2026-11-03 log. */
export const refreshFaces = coalesce(readFaces);

async function readFaces(): Promise<void> {
  useFaceStore.setState({ loading: true, loadFailed: false });
  try {
    const client = (await getDeviceManager()).watch;
    if (!client) {
      useFaceStore.setState({ loading: false });
      return;
    }
    const read = async () => ({
      params: await client.getWatchFaceParams(),
      installed: await client.getWatchFaceInfo(),
    });
    const faces = await withTimeout(read(), FACE_READ_DEADLINE_MS, slow("face list"));
    useFaceStore.setState({ ...faces, loading: false });
  } catch {
    useFaceStore.setState({ loading: false, loadFailed: true });
  }
}

const setJob = (job: Partial<FaceJob>) =>
  useFaceStore.setState((s) => (s.job ? { job: { ...s.job, ...job } } : s));

type FaceTransfer = (
  client: WatchClient,
  file: Uint8Array,
  onProgress: (sent: number, total: number) => void,
) => Promise<void>;

/** The failed job, for Try again. The prepared file stays, so nothing is downloaded twice. */
let lastRun: (() => Promise<boolean>) | null = null;

export const clearFaceJob = () => {
  lastRun = null;
  useFaceStore.setState({ job: null });
};

const isFaceBusy = () => {
  const phase = useFaceStore.getState().job?.phase;
  return phase === "downloading" || phase === "sending";
};

/**
 * One at a time. The client is taken when the file is ready, so a watch that dropped while it was
 * being prepared fails here with a reason, and a retry uses the session that exists by then.
 */
export function runFaceJob(
  key: string,
  title: string,
  prepare: () => Promise<Uint8Array>,
  transfer: FaceTransfer,
  options: { replacing?: boolean } = {},
): Promise<boolean> {
  // Before anything else: a refused job must not replace the running one as the retry target.
  if (isFaceBusy()) return Promise.resolve(false);
  let file: Uint8Array | null = null;
  const run = async () => {
    if (isFaceBusy()) return false;
    useFaceStore.setState({ job: { key, title, phase: "downloading", progress: 0 } });
    try {
      const prepared = (file ??= await withTimeout(
        prepare(),
        PREPARE_DEADLINE_MS,
        slow("preparing the face"),
      ));
      const client = (await getDeviceManager()).watch;
      if (!client) throw new WatchDisconnectedError();
      setJob({ phase: "sending" });
      // Progress is the only sign of life: without this a drop that nothing reports stays "sending".
      await withStallGuard(
        TRANSFER_STALL_MS,
        (alive) =>
          transfer(client, prepared, (sent, total) => {
            alive();
            setJob({ progress: total > 0 ? sent / total : 0 });
          }),
        slow("face transfer"),
      );
      lastRun = null;
      setJob({ phase: "done", progress: 1 });
      await refreshFaces();
      return true;
    } catch (error) {
      setJob({
        phase: "failed",
        failure: faceFailureText(error, options.replacing === true),
        retryable: canRetryFace(error),
      });
      return false;
    }
  };
  lastRun = run;
  return run();
}

export const retryFaceJob = (): Promise<boolean> => lastRun?.() ?? Promise.resolve(false);
