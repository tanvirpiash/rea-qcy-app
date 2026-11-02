/** Imperative toast and confirm sheet, usable from anywhere. `OverlayHost` renders them. */

import { create } from "zustand";

export interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Something to acknowledge, not to decide: only the one button. */
  acknowledge?: boolean;
  resolve(confirmed: boolean): void;
}

interface OverlayState {
  toastText: string | null;
  toastId: number;
  confirm: ConfirmRequest | null;
}

export const useOverlayStore = create<OverlayState>(() => ({
  toastText: null,
  toastId: 0,
  confirm: null,
}));

export const toast = (text: string): void =>
  useOverlayStore.setState((s) => ({ toastText: text, toastId: s.toastId + 1 }));

/** For a tap with no other way to report failure: says so instead of doing nothing. */
export const toastOnFailure = (work: Promise<unknown>, text: string): void => {
  work.catch(() => toast(text));
};

/** Bottom sheets replace dialogs. Resolves false when dismissed, or when another one replaces it. */
export const confirm = (request: Omit<ConfirmRequest, "resolve">): Promise<boolean> =>
  new Promise((resolve) => {
    useOverlayStore.getState().confirm?.resolve(false);
    useOverlayStore.setState({ confirm: { ...request, resolve } });
  });
