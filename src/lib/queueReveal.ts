export const QUEUE_REVEAL_TRANSLATE_Y_PX = 24;
export const QUEUE_REVEAL_DURATION_MS = 380;
export const QUEUE_REVEAL_BASE_DELAY_MS = 32;
export const QUEUE_REVEAL_STAGGER_MS = 46;
export const QUEUE_REVEAL_MAX_INDEX = 8;
export const QUEUE_REVEAL_FIRST_SCREEN_ROWS = QUEUE_REVEAL_MAX_INDEX + 1;
/** One stable view id for this page session so card/first-track changes never replay. */
export const QUEUE_REVEAL_VIEW_ID = 'queue-drawer';

const playedViewIds = new Set<string>();

export function getQueueRevealDelayMs(index: number): number {
  const clampedIndex = Number.isFinite(index)
    ? Math.max(0, Math.min(QUEUE_REVEAL_MAX_INDEX, Math.floor(index)))
    : 0;
  return QUEUE_REVEAL_BASE_DELAY_MS + QUEUE_REVEAL_STAGGER_MS * clampedIndex;
}

export function getQueueRevealTotalDurationMs(): number {
  return getQueueRevealDelayMs(QUEUE_REVEAL_MAX_INDEX) + QUEUE_REVEAL_DURATION_MS;
}

/**
 * Snapshot of the content visible when the one-shot reveal starts. A later card,
 * first-track/reorder, or refreshed track list changes this key and stops any
 * in-flight row animation instead of replaying it for the new content.
 */
export function getQueueRevealContentKey(
  cardId: string | null | undefined,
  tracks: ReadonlyArray<{ id?: string | null }>,
): string {
  const normalizedCardId = typeof cardId === 'string' ? cardId : '';
  const trackIds = tracks
    .map((track) => (typeof track.id === 'string' ? track.id : ''))
    .join('\u0001');
  return `${normalizedCardId}\u0002${trackIds}`;
}

export function hasPlayedQueueReveal(viewId: string): boolean {
  return playedViewIds.has(viewId);
}

/** Returns true only for the first claim of a view id; empty/loading views must not call it. */
export function claimQueueReveal(viewId: string): boolean {
  if (!viewId || playedViewIds.has(viewId)) {
    return false;
  }
  playedViewIds.add(viewId);
  return true;
}

export function resetQueueRevealForTests(): void {
  playedViewIds.clear();
}
