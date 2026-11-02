/** Where a scroll view must move to show a field. No React Native imports, so it is tested. */

export interface RevealInput {
  /** The field's edges, in content coordinates. */
  top: number;
  bottom: number;
  /** Current scroll position. */
  offset: number;
  /** Height of the scroll view's visible frame. */
  viewport: number;
  /** Space to leave around the field. */
  margin: number;
}

/** The new scroll position, or `offset` unchanged when the field is already in view. */
export function revealOffset({ top, bottom, offset, viewport, margin }: RevealInput): number {
  if (viewport <= 0) return offset;
  if (top - margin < offset) return Math.max(0, top - margin);
  if (bottom + margin > offset + viewport) {
    // A field taller than the frame shows its top, where typing starts.
    return Math.min(top - margin, bottom + margin - viewport);
  }
  return offset;
}
