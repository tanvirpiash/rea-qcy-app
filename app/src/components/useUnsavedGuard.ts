import { usePreventRemove } from "expo-router";
import { useState } from "react";

import { confirm } from "./overlays";

/**
 * Asks before Back drops a draft. Call the returned function just before leaving on purpose, such
 * as after a save, so that the guard lets it through.
 */
export function useUnsavedGuard(dirty: boolean): () => void {
  const [passed, setPassed] = useState(false);
  const release = usePreventRemove(dirty && !passed, ({ repeat }) => {
    void confirm({
      title: "Discard your changes?",
      message: "They have not been saved.",
      confirmLabel: "Discard",
      cancelLabel: "Keep editing",
      destructive: true,
    }).then((discard) => {
      if (!discard) return;
      setPassed(true);
      repeat();
    });
  });
  return () => {
    setPassed(true);
    release();
  };
}
