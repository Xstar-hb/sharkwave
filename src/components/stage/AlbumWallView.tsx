import { useListEntrance } from '../../lib/useListEntrance';
import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  Disc3,
  FileText,
  Heart,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Star,
} from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { findActiveLyricIndex, parseLrc } from '../../lib/lrcParser';
import { formatTime } from '../../lib/platformMeta';
import { usePlayerStore } from '../../store/usePlayerStore';
import type { AlbumCard, Track } from '../../types/music';

interface AlbumWallViewProps {
  cards: AlbumCard[];
  activeCardId: string | null;
  currentCardId: string | null;
  currentTrack?: Track | null;
  albumTitle?: string;
  albumTracks?: Track[];
  publishYear?: string;
  albumLoading?: boolean;
  rawLrc?: string;
  currentTime?: number;
  duration?: number;
  isPlaying: boolean;
  isBookmarked?: boolean;
  onSelectCard: (card: AlbumCard, index: number) => void;
  onSelectTrack?: (track: Track, list: Track[]) => void;
  onCloseWall?: () => void;
  onOpenSearch?: () => void;
  onTogglePlay?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onRandomPick?: () => void;
  onBookmarkTrack?: (track: Track) => void;
  onExpandLyrics?: () => void;
}

interface WallTileEntry {
  card: AlbumCard;
  sourceIndex: number;
}

/**
 * Builds Vinyl-style mixed-scale bento columns (alternating 2x2 hero covers and 1x1 dense clusters)
 * that drift seamlessly across the full landscape viewport.
 */
interface BentoColumn {
  id: number;
  pattern: 'hero-top' | 'hero-bottom' | 'dense-quad';
  items: WallTileEntry[];
}

function WallCoverTile({
  entry,
  large,
  highlighted,
  inert,
  onSelect,
}: {
  entry: WallTileEntry;
  large?: boolean;
  highlighted: boolean;
  inert?: boolean;
  onSelect: () => void;
}) {
  const { card } = entry;
  const thumbSrc = getOptimizedArtworkUrl(card.artwork, large ? 360 : 220);
  const artist = card.tracks[0]?.artist || card.subtitle;

  return (
    <button
      type="button"
      tabIndex={inert ? -1 : 0}
      aria-hidden={inert ? true : undefined}
      aria-label={inert ? undefined : `播放 ${card.title}`}
      onClick={onSelect}
      className={[
        'group relative h-full w-full overflow-hidden rounded-[6px] border text-left transition-transform duration-300 hover:z-10 hover:scale-[1.03]',
        highlighted
          ? 'border-white/45 ring-1 ring-white/25'
          : 'border-white/[0.08] hover:border-white/28',
      ].join(' ')}
      style={{
        background: `linear-gradient(145deg, ${card.dominantColor}55, #14161e)`,
      }}
    >
      {thumbSrc ? (
        <img
          src={thumbSrc}
          alt={card.title}
          draggable={false}
          loading="eager"
          className="h-full w-full object-cover opacity-90 transition-opacity duration-300 group-hover:opacity-100"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center text-white/35"
          style={{
            background: `linear-gradient(145deg, ${card.dominantColor}66, #0e1016)`,
          }}
        >
          <Disc3 className={large ? 'h-9 w-9' : 'h-6 w-6'} strokeWidth={1.3} />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/82 via-black/32 to-transparent px-1.5 pt-4 pb-1">
        <p className="truncate text-[9.5px] leading-tight font-medium text-white/92">
          {card.title}
        </p>
        {large && artist && (
          <p className="truncate text-[8.5px] leading-tight text-white/60">{artist}</p>
        )}
      </div>
    </button>
  );
}

export function AlbumWallView({
  cards,
  activeCardId,
  currentCardId,
  currentTrack = null,
  albumTitle,
  albumTracks = [],
  publishYear,
  albumLoading = false,
  rawLrc,
  currentTime,
  duration,
  isPlaying,
  isBookmarked = false,
  onSelectCard,
  onSelectTrack,
  onCloseWall,
  onOpenSearch,
  onTogglePlay,
  onPrev,
  onNext,
  onRandomPick,
  onBookmarkTrack,
  onExpandLyrics,
}: AlbumWallViewProps) {
  const wallTracksEntrance = useListEntrance('AlbumWallView-wallTracks');
  const [showOverlayLyrics, setShowOverlayLyrics] = useState(false);
  const [centerTracklistOpen, setCenterTracklistOpen] = useState(false);
  const liveTime = usePlayerStore((s) => s.currentTime);
  const liveDuration = usePlayerStore((s) => s.duration);
  const resolvedTime = typeof currentTime === 'number' ? currentTime : liveTime;
  const resolvedDuration = typeof duration === 'number' ? duration : liveDuration;

  useEffect(() => {
    if (!centerTracklistOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setCenterTracklistOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [centerTracklistOpen]);

  const lyricLines = useMemo(() => (rawLrc ? parseLrc(rawLrc) : []), [rawLrc]);
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyricLines, resolvedTime),
    [lyricLines, resolvedTime],
  );

  // Build 12 varied-density bento columns repeated twice for seamless CSS horizontal drift
  const columns = useMemo<BentoColumn[]>(() => {
    if (cards.length === 0) return [];
    const colCount = Math.max(10, Math.min(18, Math.ceil(cards.length / 4) + 6));
    const patterns: BentoColumn['pattern'][] = ['hero-top', 'dense-quad', 'hero-bottom', 'dense-quad'];
    const out: BentoColumn[] = [];
    let cursor = 0;

    const nextEntry = (): WallTileEntry => {
      const idx = cursor % cards.length;
      cursor += 1;
      return { card: cards[idx], sourceIndex: idx };
    };

    for (let c = 0; c < colCount; c += 1) {
      const pattern = patterns[c % patterns.length];
      // hero-top / hero-bottom need 1 large (2x2) + 4 small (2 rows x 2 cols) = 5 items; dense-quad needs 8 items (4x2)
      const needed = pattern === 'dense-quad' ? 8 : 5;
      const items: WallTileEntry[] = [];
      for (let i = 0; i < needed; i += 1) {
        items.push(nextEntry());
      }
      out.push({ id: c, pattern, items });
    }
    return out;
  }, [cards]);

  if (cards.length === 0) {
    return (
      <section
        data-testid="album-wall-view"
        aria-label="专辑墙"
        className="relative z-40 flex h-full w-full items-center justify-center bg-[#050507] px-6"
      >
        {onCloseWall && (
          <div className="hud-top-pad pointer-events-none fixed inset-x-0 top-0 z-50 flex items-center">
            <button
              type="button"
              aria-label="退出专辑墙"
              onClick={onCloseWall}
              className="apple-glass-pill pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-white/85"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className="apple-glass-pill flex max-w-sm flex-col items-center gap-3 rounded-[24px] px-7 py-6 text-center">
          <Disc3 className="h-7 w-7 text-white/60" strokeWidth={1.5} />
          <p className="text-[14px] font-medium text-white/90">暂无可展示的唱片</p>
        </div>
      </section>
    );
  }

  const activeCardObj =
    (activeCardId ? cards.find((c) => c.id === activeCardId) : null) ??
    cards.find((c) => c.tracks.length > 0) ??
    cards[0];
  const displayTrack =
    currentTrack ??
    activeCardObj?.tracks[0] ??
    cards.find((c) => c.tracks.length > 0)?.tracks[0] ??
    null;
  const effectiveAlbumTracks =
    albumTracks.length > 0
      ? albumTracks
      : activeCardObj?.tracks.length
        ? activeCardObj.tracks
        : displayTrack
          ? [displayTrack]
          : [];
  const totalAlbumSec = effectiveAlbumTracks.reduce(
    (sum, t) => sum + (Number.isFinite(t.duration) ? t.duration : 0),
    0,
  );
  const resolvedAlbumTitle =
    albumTitle || displayTrack?.album || activeCardObj?.title || displayTrack?.title || '专辑曲库';
  const displayCover = getOptimizedArtworkUrl(
    displayTrack?.artwork || activeCardObj?.artwork || cards[0]?.artwork,
    480,
  );
  const safeDuration =
    Number.isFinite(resolvedDuration) && resolvedDuration > 0
      ? resolvedDuration
      : displayTrack?.duration ?? 0;
  const safeTime = Number.isFinite(resolvedTime) && resolvedTime >= 0 ? resolvedTime : 0;
  const progressPct =
    safeDuration > 0 ? Math.min(100, Math.max(0, (safeTime / safeDuration) * 100)) : 0;

  const prevLine = activeLyricIdx > 0 ? lyricLines[activeLyricIdx - 1] : null;
  const currLine = activeLyricIdx >= 0 ? lyricLines[activeLyricIdx] : lyricLines[0] ?? null;
  const nextLine =
    activeLyricIdx >= 0
      ? (lyricLines[activeLyricIdx + 1] ?? null)
      : (lyricLines[1] ?? null);

  return (
    <section
      data-testid="album-wall-view"
      aria-label="专辑墙"
      className="fixed inset-0 z-40 flex items-center justify-center overflow-hidden bg-[#050507]"
    >
      {/* Full-bleed Vinyl-style drifting multi-scale bento album cover wall */}
      <div className="absolute inset-0 flex items-stretch overflow-hidden py-1.5">
        <div className="album-wall-row-left flex h-full shrink-0 gap-1.5 pr-1.5">
          {[...columns, ...columns].map((col, dupIdx) => {
            const isDuplicateHalf = dupIdx >= columns.length;
            return (
            <div
              key={`${dupIdx}-${col.id}`}
              className="grid h-full shrink-0 grid-cols-2 grid-rows-4 gap-1.5"
              style={{ width: 'calc(50vh - 6px)', minWidth: '172px', maxWidth: '280px' }}
            >
              {col.pattern === 'hero-top' && (
                <>
                  <div className="col-span-2 row-span-2">
                    <WallCoverTile
                      entry={col.items[0]}
                      large
                      inert={isDuplicateHalf}
                      highlighted={
                        activeCardId === col.items[0].card.id ||
                        currentCardId === col.items[0].card.id
                      }
                      onSelect={() => onSelectCard(col.items[0].card, col.items[0].sourceIndex)}
                    />
                  </div>
                  {col.items.slice(1, 5).map((entry, idx) => (
                    <div key={idx} className="col-span-1 row-span-1">
                      <WallCoverTile
                        entry={entry}
                        inert={isDuplicateHalf}
                        highlighted={
                          activeCardId === entry.card.id || currentCardId === entry.card.id
                        }
                        onSelect={() => onSelectCard(entry.card, entry.sourceIndex)}
                      />
                    </div>
                  ))}
                </>
              )}

              {col.pattern === 'hero-bottom' && (
                <>
                  {col.items.slice(1, 5).map((entry, idx) => (
                    <div key={idx} className="col-span-1 row-span-1">
                      <WallCoverTile
                        entry={entry}
                        inert={isDuplicateHalf}
                        highlighted={
                          activeCardId === entry.card.id || currentCardId === entry.card.id
                        }
                        onSelect={() => onSelectCard(entry.card, entry.sourceIndex)}
                      />
                    </div>
                  ))}
                  <div className="col-span-2 row-span-2">
                    <WallCoverTile
                      entry={col.items[0]}
                      large
                      inert={isDuplicateHalf}
                      highlighted={
                        activeCardId === col.items[0].card.id ||
                        currentCardId === col.items[0].card.id
                      }
                      onSelect={() => onSelectCard(col.items[0].card, col.items[0].sourceIndex)}
                    />
                  </div>
                </>
              )}

              {col.pattern === 'dense-quad' &&
                col.items.slice(0, 8).map((entry, idx) => (
                  <div key={idx} className="col-span-1 row-span-1">
                    <WallCoverTile
                      entry={entry}
                      inert={isDuplicateHalf}
                      highlighted={
                        activeCardId === entry.card.id || currentCardId === entry.card.id
                      }
                      onSelect={() => onSelectCard(entry.card, entry.sourceIndex)}
                    />
                  </div>
                ))}
            </div>
            );
          })}
        </div>
      </div>

      {/* Lightweight edge vignette so covers stay vivid while center floating cover card pops */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_65%_at_50%_50%,rgba(4,4,6,0.18)_0%,rgba(4,4,6,0.52)_100%)]"
      />

      {/* Minimal Vinyl Top Chrome: Back on left, Search + Random Pick on right */}
      <div className="hud-top-pad pointer-events-none fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-3">
        <button
          type="button"
          aria-label="退出专辑墙"
          onClick={onCloseWall}
          className="apple-glass-pill pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-white/86 hover:text-white"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2} />
        </button>

        <div className="pointer-events-auto flex items-center gap-2">
          {onOpenSearch && (
            <button
              type="button"
              aria-label="专辑墙搜索"
              onClick={onOpenSearch}
              className="apple-glass-pill flex h-8 w-36 items-center gap-1.5 rounded-full px-3 text-[11px] text-white/65 hover:text-white/92 sm:w-44"
            >
              <Search className="h-3 w-3 shrink-0 opacity-80" />
              <span className="truncate">搜索歌曲/专辑/艺人...</span>
            </button>
          )}
          {onRandomPick && (
            <button
              type="button"
              onClick={onRandomPick}
              className="apple-glass-pill flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-white/88 hover:text-white"
            >
              <Shuffle className="h-3 w-3 opacity-85" />
              <span>随机挑一张</span>
            </button>
          )}
        </div>
      </div>

      {/* Subtle click-catcher backdrop when in-place tracklist is open: tap blank area to return to cover */}
      {centerTracklistOpen && (
        <button
          type="button"
          data-testid="album-wall-tracklist-backdrop"
          aria-label="收起专辑曲目列表"
          onClick={() => setCenterTracklistOpen(false)}
          className="fixed inset-0 z-15 cursor-default bg-black/32 backdrop-blur-[2px] transition-opacity duration-300"
        />
      )}

      {/* Compact Square Cover-Forward Floating Center Card OR In-Place Frosted Album Tracklist */}
      {displayTrack && (
        centerTracklistOpen ? (
          <div
            data-testid="album-wall-center-tracklist"
            onClick={(e) => e.stopPropagation()}
            className="modal-pop-in relative z-25 flex aspect-square w-[clamp(192px,58vh,276px)] flex-col overflow-hidden rounded-[14px] border border-white/22 bg-[#12141b]/82 p-3.5 text-left shadow-[0_28px_72px_-10px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl"
          >
            <button
              type="button"
              aria-label="返回专辑封面"
              onClick={() => setCenterTracklistOpen(false)}
              className="mb-2 flex w-full flex-col gap-1 border-b border-white/12 pb-2 text-left transition-opacity hover:opacity-85 active:scale-[0.99]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13.5px] font-bold text-white/96">
                  {resolvedAlbumTitle}
                </span>
                {albumLoading && (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-white/70" />
                )}
              </div>
              <span className="truncate text-[10.5px] text-white/62">
                {displayTrack.artist || effectiveAlbumTracks[0]?.artist || ''}
              </span>
              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px] text-white/66 tabular-nums">
                {publishYear && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5">{publishYear}</span>
                )}
                <span className="rounded bg-white/10 px-1.5 py-0.5">
                  {effectiveAlbumTracks.length} 首
                </span>
                {totalAlbumSec > 0 && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5">
                    {formatTime(totalAlbumSec)}
                  </span>
                )}
              </div>
            </button>

            <div ref={effectiveAlbumTracks.length ? wallTracksEntrance : undefined} className="glass-scroll min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {effectiveAlbumTracks.length === 0 ? (
                <p className="py-5 text-center text-[11px] text-white/50">暂无可播放曲目</p>
              ) : (
                effectiveAlbumTracks.map((item, idx) => {
                  const active = currentTrack?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTrack?.(item, effectiveAlbumTracks)}
                      className={[
                        'flex w-full items-center gap-1.5 rounded-[7px] px-2 py-1.5 text-left transition-all duration-150 active:scale-[0.98]',
                        active
                          ? 'bg-white/18 text-white'
                          : 'text-white/78 hover:bg-white/10 hover:text-white',
                      ].join(' ')}
                    >
                      <span className="flex w-4 shrink-0 items-center justify-center text-[9.5px] tabular-nums">
                        {active ? (
                          <Star className="h-2.5 w-2.5 fill-amber-300 text-amber-300" />
                        ) : (
                          <span className="text-white/45">{String(idx + 1).padStart(2, '0')}</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                        {item.title}
                      </span>
                      {active ? (
                        <Play className="h-2.5 w-2.5 shrink-0 fill-current text-white/85" />
                      ) : (
                        <span className="shrink-0 text-[9.5px] text-white/48 tabular-nums">
                          {formatTime(item.duration)}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
        <div
          data-testid="album-wall-center-card"
          className="modal-pop-in relative z-20 flex aspect-square w-[clamp(174px,52vh,244px)] flex-col justify-between overflow-hidden rounded-[14px] border border-white/22 bg-[#0d0e13] shadow-[0_26px_70px_-10px_rgba(0,0,0,0.92),0_0_0_1px_rgba(255,255,255,0.08)]"
        >
          {/* Crisp, unblurred full-bleed album cover */}
          {displayCover ? (
            <img
              src={displayCover}
              alt={displayTrack.title}
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 text-white/30">
              <Disc3 className="h-14 w-14" strokeWidth={1.2} />
            </div>
          )}

          {/* Subtle top/bottom gradient scrim ONLY (keeps cover clear unless lyrics overlay toggled on) */}
          <div
            aria-hidden="true"
            className={[
              'pointer-events-none absolute inset-0 transition-opacity duration-300',
              showOverlayLyrics
                ? 'bg-black/62 backdrop-blur-[2px]'
                : 'bg-[linear-gradient(180deg,rgba(0,0,0,0.62)_0%,rgba(0,0,0,0.06)_30%,rgba(0,0,0,0.08)_68%,rgba(0,0,0,0.78)_100%)]',
            ].join(' ')}
          />

          {/* Top tiny track info + lyric/like toggle icons */}
          <div className="relative z-10 flex items-start justify-between gap-1.5 px-2.5 pt-2">
            <div className="min-w-0 drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
              <p className="truncate text-[11.5px] leading-tight font-semibold text-white">
                {displayTrack.title}
              </p>
              <p className="truncate text-[9.5px] text-white/75">{displayTrack.artist}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={showOverlayLyrics ? '隐藏墙面歌词' : '显示墙面歌词'}
                aria-pressed={showOverlayLyrics}
                onClick={() => setShowOverlayLyrics((v) => !v)}
                className={[
                  'flex h-5 w-5 items-center justify-center rounded-[5px] border text-white/85 backdrop-blur-sm transition-colors',
                  showOverlayLyrics
                    ? 'border-white/40 bg-white/25 text-white'
                    : 'border-white/18 bg-black/38 hover:bg-black/55',
                ].join(' ')}
              >
                <FileText className="h-2.5 w-2.5" />
              </button>
              {onBookmarkTrack && (
                <button
                  type="button"
                  aria-label="收藏当前曲目"
                  onClick={() => onBookmarkTrack(displayTrack)}
                  className={`flex h-5 w-5 items-center justify-center rounded-[5px] border border-white/18 bg-black/38 backdrop-blur-sm hover:bg-black/55 ${
                    isBookmarked ? 'text-rose-400' : 'text-white/80'
                  }`}
                >
                  <Heart className={`h-2.5 w-2.5 ${isBookmarked ? 'fill-current' : ''}`} />
                </button>
              )}
            </div>
          </div>

          {/* Center area: clicking center album artwork opens in-place frosted album tracklist (stays on Album Wall) */}
          <button
            type="button"
            data-testid="album-wall-center-artwork-btn"
            aria-label="打开专辑曲目列表"
            onClick={() => setCenterTracklistOpen(true)}
            className="relative z-10 flex flex-1 cursor-pointer flex-col items-center justify-center px-3 text-left"
          >
            {showOverlayLyrics && currLine ? (
              <div className="w-full space-y-1">
                {prevLine && (
                  <p className="line-clamp-1 text-[10px] font-medium text-white/42">
                    {prevLine.text}
                  </p>
                )}
                <p className="line-clamp-2 text-[12.5px] leading-snug font-bold text-white drop-shadow-[0_1px_8px_rgba(0,0,0,0.8)]">
                  {currLine.text}
                </p>
                {currLine.translation && (
                  <p className="line-clamp-1 text-[9.5px] text-white/75">
                    {currLine.translation}
                  </p>
                )}
                {nextLine && (
                  <p className="line-clamp-1 text-[10px] font-medium text-white/42">
                    {nextLine.text}
                  </p>
                )}
              </div>
            ) : null}
          </button>

          {/* Compact bottom hairline progress + Vinyl mini transport strip */}
          <div className="relative z-10 px-2.5 pb-2">
            <div className="mb-1.5 h-[2px] w-full overflow-hidden rounded-full bg-white/24">
              <div
                className="h-full rounded-full bg-white/92 transition-[width] duration-250 ease-linear"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="墙视图上一首"
                  onClick={onPrev}
                  className="apple-dock-btn h-5 w-5 text-white/88"
                >
                  <SkipBack className="h-2.5 w-2.5 fill-current" />
                </button>
                <button
                  type="button"
                  aria-label={isPlaying ? '墙视图暂停' : '墙视图播放'}
                  onClick={onTogglePlay}
                  className="apple-dock-btn h-6 w-6 bg-white/16 text-white"
                >
                  {isPlaying ? (
                    <Pause className="h-2.5 w-2.5 fill-current" />
                  ) : (
                    <Play className="h-2.5 w-2.5 translate-x-[0.5px] fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="墙视图下一首"
                  onClick={onNext}
                  className="apple-dock-btn h-5 w-5 text-white/88"
                >
                  <SkipForward className="h-2.5 w-2.5 fill-current" />
                </button>
                {onRandomPick && (
                  <button
                    type="button"
                    aria-label="墙视图随机选"
                    onClick={onRandomPick}
                    className="apple-dock-btn h-5 w-5 text-white/70"
                  >
                    <Shuffle className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[9px] text-white/75 tabular-nums">
                  {formatTime(safeTime)}/{formatTime(safeDuration)}
                </span>
                {onExpandLyrics && (
                  <button
                    type="button"
                    aria-label="展开全屏歌词页"
                    onClick={onExpandLyrics}
                    className="apple-dock-btn h-5 w-5 text-white/78"
                  >
                    <Maximize2 className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
        )
      )}

      {/* Minimal Vinyl Bottom Chrome: tiny "正在播放" pill on left, expand button on right */}
      {displayTrack && (
        <div className="hud-bottom-pad pointer-events-none fixed inset-x-0 bottom-0 z-50 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onExpandLyrics}
            className="apple-glass-pill pointer-events-auto flex h-9 max-w-[200px] items-center gap-2 rounded-full px-2 pr-3 text-left"
          >
            <span className="h-6 w-6 shrink-0 overflow-hidden rounded-[5px] bg-white/10">
              {displayCover ? (
                <img src={displayCover} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-white/45">
                  <Disc3 className="h-3.5 w-3.5" />
                </span>
              )}
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block text-[8.5px] text-white/50">正在播放</span>
              <span className="block truncate text-[10.5px] font-medium text-white/92">
                {displayTrack.title}
              </span>
            </span>
          </button>

          {onExpandLyrics && (
            <button
              type="button"
              aria-label="打开沉浸播放页"
              onClick={onExpandLyrics}
              className="apple-glass-pill pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full text-white/78 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
