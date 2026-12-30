import { useEffect, useLayoutEffect, useState, type CSSProperties } from 'react';
import { Disc3, RefreshCw, X } from 'lucide-react';
import { formatTime, getPlatformMeta } from '../../lib/platformMeta';
import { usePrefersReducedMotion } from '../../lib/motionPreference';
import { useMotionDegraded } from '../../lib/motionDegrade';
import {
  QUEUE_REVEAL_VIEW_ID,
  QUEUE_REVEAL_DURATION_MS,
  QUEUE_REVEAL_MAX_INDEX,
  QUEUE_REVEAL_TRANSLATE_Y_PX,
  claimQueueReveal,
  getQueueRevealDelayMs,
  getQueueRevealContentKey,
  getQueueRevealTotalDurationMs,
  hasPlayedQueueReveal,
} from '../../lib/queueReveal';
import { useSpatialTransition } from '../../lib/useSpatialTransition';
import { resyncPlaylist } from '../../plugins/playlistSync';
import { sharedPluginManager } from '../../plugins/runtime';
import type { AlbumCard, Track } from '../../types/music';
import '../../styles/glassPolish.css';

interface QueueDrawerProps {
  open: boolean;
  card: AlbumCard | null;
  queue: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  onClose: () => void;
  onSelectTrack: (track: Track, list: Track[], index: number) => void;
  onResyncedPlaylist: (card: AlbumCard) => void;
  onStatusMessage: (msg: string) => void;
}

export function QueueDrawer({
  open,
  card,
  queue,
  currentTrack,
  isPlaying,
  onClose,
  onSelectTrack,
  onResyncedPlaylist,
  onStatusMessage,
}: QueueDrawerProps) {
  const [resyncing, setResyncing] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const motionDegraded = useMotionDegraded();
  const reduceMotion = reducedMotion || motionDegraded;
  const spatial = useSpatialTransition(
    open,
    '[data-testid="stage-queue-trigger"], [data-testid="dock-queue-trigger"]',
    'br',
  );

  const displayTracks = queue.length > 0 ? queue : card?.tracks ?? [];
  const hasContent = displayTracks.length > 0;
  const viewId = hasContent ? QUEUE_REVEAL_VIEW_ID : null;
  const contentKey = hasContent
    ? getQueueRevealContentKey(card?.id ?? null, displayTracks)
    : '';
  const [revealKey, setRevealKey] = useState<string | null>(null);

  // Claim the one-shot reveal only after real content exists and only for a committed view.
  // The stable page-session view id fires once: empty/loading never consumes it, and
  // remounts/StrictMode/view switches/refresh/rapid reopen never replay. A reduced-motion
  // first content view displays immediately and still marks the view seen so turning
  // reduced motion off later cannot trigger a sudden replay.
  useLayoutEffect(() => {
    if (!open) {
      if (revealKey !== null) setRevealKey(null);
      return;
    }
    if (!hasContent || !viewId) {
      if (revealKey !== null) setRevealKey(null);
      return;
    }
    if (!hasPlayedQueueReveal(viewId)) {
      claimQueueReveal(viewId);
      if (!reduceMotion) {
        setRevealKey(contentKey);
      }
      return;
    }
    if (reduceMotion) {
      if (revealKey !== null) setRevealKey(null);
      return;
    }
    if (revealKey !== null && revealKey !== contentKey) {
      setRevealKey(null);
    }
  }, [open, hasContent, viewId, contentKey, reduceMotion, revealKey]);

  // Release the will-change/animation class once the first-screen stagger finishes.
  useEffect(() => {
    if (!revealKey) return;
    const timer = window.setTimeout(() => {
      setRevealKey((current) => (current === revealKey ? null : current));
    }, getQueueRevealTotalDurationMs() + 60);
    return () => window.clearTimeout(timer);
  }, [revealKey]);

  if (!spatial.shouldRender) {
    return null;
  }

  const animatingRows =
    open && !reduceMotion && revealKey !== null && revealKey === contentKey;
  const canResync = Boolean(card?.sourceUrl);
  const platformMeta = card ? getPlatformMeta(card.platform) : null;

  const handleResync = async () => {
    if (!card || !card.sourceUrl) {
      return;
    }
    setResyncing(true);
    try {
      const updated = await resyncPlaylist(card, sharedPluginManager);
      onResyncedPlaylist(updated);
      onStatusMessage(`已更新「${updated.title}」(${updated.tracks.length} 首)`);
    } catch (err) {
      onStatusMessage(err instanceof Error ? err.message : '重新同步失败');
    } finally {
      setResyncing(false);
    }
  };

  return (
    <div
      className="queue-drawer-backdrop fixed inset-0 z-[70] flex items-end justify-end bg-black/42 p-2.5 pb-[max(3.2rem,calc(var(--safe-bottom)+2.6rem))] pr-[max(1rem,var(--safe-right))]"
      style={spatial.backdropStyle}
      onClick={onClose}
    >
      <aside
        ref={spatial.panelRef as React.RefObject<HTMLElement>}
        style={spatial.panelStyle}
        role="dialog"
        aria-modal="true"
        aria-label="播放队列"
        onClick={(e) => e.stopPropagation()}
        className="apple-glass-panel queue-drawer-panel flex max-h-[min(78dvh,380px)] w-[min(82vw,304px)] flex-col overflow-hidden rounded-[22px] text-[#f5f5f7]"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-white/94">播放队列</h2>
              <span className="rounded-full bg-white/10 px-2 py-0 text-[10.5px] text-white/62 tabular-nums">
                {displayTracks.length} 首
              </span>
            </div>
            {card && (
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/50">
                <span className="truncate">{card.title}</span>
                {platformMeta && (
                  <span className={['shrink-0 rounded-full border px-1.5 py-0 text-[9.5px]', platformMeta.className].join(' ')}>
                    {platformMeta.shortLabel}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {canResync && (
              <button
                type="button"
                disabled={resyncing}
                onClick={() => void handleResync()}
                className="apple-glass-chip flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] text-white/86 disabled:opacity-45"
              >
                <RefreshCw className={['h-3 w-3', resyncing ? 'animate-spin' : ''].join(' ')} />
                <span>重新同步</span>
              </button>
            )}
            <button
              type="button"
              aria-label="关闭播放队列"
              onClick={onClose}
              className="apple-dock-btn h-8 w-8 text-white/62 hover:text-white"
            >
              <X className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        <div className="glass-scroll min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
          {displayTracks.length === 0 ? (
            <p className="py-10 text-center text-[12px] text-white/44">
              当前队列为空，点击封面开始播放
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {displayTracks.map((track, idx) => {
                const isCurrent = currentTrack?.id === track.id;
                const shouldAnimateRow = animatingRows && idx <= QUEUE_REVEAL_MAX_INDEX;
                const rowStyle = shouldAnimateRow
                  ? ({
                      '--queue-row-delay': `${getQueueRevealDelayMs(idx)}ms`,
                      '--queue-row-duration': `${QUEUE_REVEAL_DURATION_MS}ms`,
                      '--queue-row-y': `${QUEUE_REVEAL_TRANSLATE_Y_PX}px`,
                    } as CSSProperties)
                  : undefined;
                return (
                  <li
                    key={`${track.id}-${idx}`}
                    data-testid={`queue-row-${idx}`}
                    data-queue-reveal={shouldAnimateRow ? 'active' : 'none'}
                    className={shouldAnimateRow ? 'queue-row-reveal' : undefined}
                    style={rowStyle}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTrack(track, displayTracks, idx)}
                      className={[
                        'queue-row-btn flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left transition-colors',
                        isCurrent
                          ? 'border border-white/18 bg-white/14 text-white'
                          : 'border border-transparent text-white/78 hover:bg-white/[0.07] hover:text-white',
                      ].join(' ')}
                    >
                      <span className="relative h-8 w-8 shrink-0 overflow-hidden rounded-[7px] border border-white/12 bg-black/30">
                        {track.artwork ? (
                          <img src={track.artwork} alt={track.title} className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-white/40">
                            <Disc3 className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </span>
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium leading-snug">
                          {track.title}
                        </p>
                        <p className="truncate text-[10.5px] text-white/48">
                          {track.artist}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {isCurrent && isPlaying && (
                          <span aria-hidden="true" className="flex h-3 items-end gap-[2px]">
                            <span className="vinyl-eq-bar h-full w-[2px] rounded-full bg-white" />
                            <span
                              className="vinyl-eq-bar h-full w-[2px] rounded-full bg-white"
                              style={{ animationDelay: '-300ms' }}
                            />
                            <span
                              className="vinyl-eq-bar h-full w-[2px] rounded-full bg-white"
                              style={{ animationDelay: '-600ms' }}
                            />
                          </span>
                        )}
                        <span className="text-[10.5px] text-white/42 tabular-nums">
                          {track.duration > 0 ? formatTime(track.duration) : '--:--'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
