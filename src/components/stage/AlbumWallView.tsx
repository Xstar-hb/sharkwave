import { useMemo } from 'react';
import {
  Bookmark,
  Disc3,
  Maximize2,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { findActiveLyricIndex, parseLrc } from '../../lib/lrcParser';
import { formatTime } from '../../lib/platformMeta';
import type { AlbumCard, Track } from '../../types/music';

interface AlbumWallViewProps {
  cards: AlbumCard[];
  activeCardId: string | null;
  currentCardId: string | null;
  currentTrack?: Track | null;
  rawLrc?: string;
  currentTime?: number;
  duration?: number;
  isPlaying: boolean;
  isBookmarked?: boolean;
  paletteOpen?: boolean;
  onSelectCard: (card: AlbumCard, index: number) => void;
  onTogglePlay?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onRandomPick?: () => void;
  onBookmarkTrack?: (track: Track) => void;
  onExpandLyrics?: () => void;
}

export function AlbumWallView({
  cards,
  activeCardId,
  currentCardId,
  currentTrack = null,
  rawLrc,
  currentTime = 0,
  duration = 0,
  isPlaying,
  isBookmarked = false,
  paletteOpen = false,
  onSelectCard,
  onTogglePlay,
  onPrev,
  onNext,
  onRandomPick,
  onBookmarkTrack,
  onExpandLyrics,
}: AlbumWallViewProps) {
  const lyricLines = useMemo(() => (rawLrc ? parseLrc(rawLrc) : []), [rawLrc]);
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyricLines, currentTime),
    [lyricLines, currentTime],
  );

  // Build 4 seamless slowly-drifting mosaic rows of album covers
  const rows = useMemo(() => {
    if (cards.length === 0) return [];
    const targetPerRow = Math.max(10, cards.length);
    return [0, 1, 2, 3].map((rowIdx) => {
      const items: Array<{ card: AlbumCard; sourceIndex: number }> = [];
      for (let i = 0; i < targetPerRow; i += 1) {
        const sourceIndex = (i + rowIdx * 3) % cards.length;
        items.push({ card: cards[sourceIndex], sourceIndex });
      }
      return items;
    });
  }, [cards]);

  if (cards.length === 0) {
    return (
      <section
        data-testid="album-wall-view"
        className="relative z-10 flex h-full w-full items-center justify-center px-6"
      >
        <div className="apple-glass-pill flex max-w-sm flex-col items-center gap-3 rounded-[28px] px-8 py-7 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/8 text-white/65">
            <Disc3 className="h-6 w-6" strokeWidth={1.5} />
          </div>
          <p className="text-[15px] font-medium tracking-tight text-white/90">
            暂无可展示的唱片
          </p>
          <p className="text-[12px] leading-relaxed text-white/50">
            当前筛选条件下没有专辑，可切换色盘或登录平台同步个人曲库。
          </p>
        </div>
      </section>
    );
  }

  const displayTrack = currentTrack ?? cards[0]?.tracks[0] ?? null;
  const safeDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : displayTrack?.duration ?? 0;
  const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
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
      className={[
        'relative z-10 flex h-full w-full items-center justify-center overflow-hidden bg-[#050507]',
        paletteOpen ? 'pt-36 md:pt-40' : 'pt-28 md:pt-32',
      ].join(' ')}
    >
      {/* Slowly drifting edge-to-edge album cover wall backdrop */}
      <div className="absolute inset-0 flex flex-col justify-center gap-2.5 overflow-hidden py-3">
        {rows.map((rowItems, rowIdx) => {
          const isLeft = rowIdx % 2 === 0;
          return (
            <div key={rowIdx} className="relative flex w-full overflow-hidden">
              <div
                className={[
                  'flex shrink-0 gap-2.5 pr-2.5',
                  isLeft ? 'album-wall-row-left' : 'album-wall-row-right',
                ].join(' ')}
              >
                {[...rowItems, ...rowItems].map(({ card, sourceIndex }, idx) => {
                  const isCurrentPlaying = currentCardId === card.id && isPlaying;
                  const isHighlighted =
                    activeCardId === card.id || currentCardId === card.id;
                  return (
                    <button
                      key={`${rowIdx}-${idx}-${card.id}`}
                      type="button"
                      aria-label={`${isCurrentPlaying ? '暂停' : '播放'} ${card.title}`}
                      onClick={() => onSelectCard(card, sourceIndex)}
                      className={[
                        'group relative aspect-square h-[clamp(96px,22vh,164px)] shrink-0 overflow-hidden rounded-[8px] border bg-[#111217] text-left transition-transform duration-300 hover:z-10 hover:scale-[1.04]',
                        isHighlighted
                          ? 'border-white/40 ring-1 ring-white/25'
                          : 'border-white/10 hover:border-white/30',
                      ].join(' ')}
                    >
                      {card.artwork ? (
                        <img
                          src={card.artwork}
                          alt={card.title}
                          draggable={false}
                          className="h-full w-full object-cover opacity-82 transition-opacity duration-300 group-hover:opacity-100"
                        />
                      ) : (
                        <div
                          className="flex h-full w-full items-center justify-center text-white/35"
                          style={{
                            background: `linear-gradient(145deg, ${card.dominantColor}55, #0e1016)`,
                          }}
                        >
                          <Disc3 className="h-8 w-8" strokeWidth={1.3} />
                        </div>
                      )}
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-2 pt-5 pb-1.5">
                        <p className="truncate text-[10.5px] font-medium text-white/92">
                          {card.title}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Subtle cinema dark vignette so the center floating lyric card stays crystal legible */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_62%_64%_at_50%_50%,rgba(5,5,8,0.42)_0%,rgba(5,5,8,0.72)_100%)]"
      />

      {/* Centered Floating Glass Lyrics & Mini-Player Card (VinylAUDIO Wall style) */}
      {displayTrack && (
        <div
          data-testid="album-wall-center-card"
          className="apple-glass-panel relative z-20 flex w-[min(86vw,396px)] flex-col overflow-hidden rounded-[20px] border border-white/18 shadow-[0_32px_80px_-14px_rgba(0,0,0,0.9)]"
        >
          {displayTrack.artwork && (
            <img
              src={displayTrack.artwork}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-28 blur-md"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-black/58 to-black/78" />

          {/* Header */}
          <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
            <div className="min-w-0">
              <p className="truncate text-[13.5px] font-semibold tracking-tight text-white">
                {displayTrack.title}
              </p>
              <p className="truncate text-[11px] text-white/58">
                {displayTrack.artist}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {onBookmarkTrack && (
                <button
                  type="button"
                  aria-label="收藏当前曲目"
                  onClick={() => onBookmarkTrack(displayTrack)}
                  className={`apple-dock-btn h-7 w-7 ${isBookmarked ? 'text-rose-300' : 'text-white/70'}`}
                >
                  <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                </button>
              )}
              {onExpandLyrics && (
                <button
                  type="button"
                  aria-label="展开全屏歌词页"
                  onClick={onExpandLyrics}
                  className="apple-dock-btn h-7 w-7 text-white/70"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Synced 3-line spatial lyrics preview */}
          <button
            type="button"
            onClick={onExpandLyrics}
            className="relative z-10 flex min-h-[126px] flex-col justify-center gap-2 px-4 py-3 text-left transition-opacity hover:opacity-95"
          >
            {currLine ? (
              <>
                {prevLine && (
                  <p className="line-clamp-1 text-[12px] font-medium text-white/35">
                    {prevLine.text}
                  </p>
                )}
                <div className="space-y-0.5">
                  <p className="line-clamp-2 text-[16px] leading-snug font-bold tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)]">
                    {currLine.text}
                  </p>
                  {currLine.translation && (
                    <p className="line-clamp-1 text-[11.5px] text-white/72">
                      {currLine.translation}
                    </p>
                  )}
                </div>
                {nextLine && (
                  <p className="line-clamp-1 text-[12px] font-medium text-white/35">
                    {nextLine.text}
                  </p>
                )}
              </>
            ) : (
              <p className="text-center text-[12.5px] text-white/55">
                轻点任意封面开始聆听 · 点击此处展开全屏歌词
              </p>
            )}
          </button>

          {/* Bottom hairline progress + mini transport */}
          <div className="relative z-10 border-t border-white/10 px-3.5 pt-2 pb-2.5">
            <div className="mb-2 h-[2px] w-full overflow-hidden rounded-full bg-white/14">
              <div
                className="h-full rounded-full bg-white/85 transition-[width] duration-250 ease-linear"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="墙视图上一首"
                  onClick={onPrev}
                  className="apple-dock-btn h-7 w-7"
                >
                  <SkipBack className="h-3.5 w-3.5 fill-current" />
                </button>
                <button
                  type="button"
                  aria-label={isPlaying ? '墙视图暂停' : '墙视图播放'}
                  onClick={onTogglePlay}
                  className="apple-dock-btn h-8 w-8 bg-white/12 text-white"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5 translate-x-[0.5px] fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="墙视图下一首"
                  onClick={onNext}
                  className="apple-dock-btn h-7 w-7"
                >
                  <SkipForward className="h-3.5 w-3.5 fill-current" />
                </button>
                {onRandomPick && (
                  <button
                    type="button"
                    aria-label="墙视图随机选"
                    onClick={onRandomPick}
                    className="apple-dock-btn h-7 w-7 text-white/62"
                  >
                    <Shuffle className="h-3 w-3" />
                  </button>
                )}
              </div>
              <span className="text-[10.5px] text-white/58 tabular-nums">
                {formatTime(safeTime)} / {formatTime(safeDuration)}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
