import { useLayoutEffect, useRef } from "react";

/**
 * One function for the life of the component, always running this render's `callback`. For gesture
 * callbacks: a new function each render would reconfigure the native handler in the middle of a
 * drag, and rebuild its worklet with it.
 */
export function useLatestCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  return (...args) => latest.current(...args);
}
