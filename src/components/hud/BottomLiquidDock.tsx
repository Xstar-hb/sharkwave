import {
  ChevronLeft,
  ChevronRight,
  Disc3,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { memo } from 'react';
import { SpectrumCapsule } from './SpectrumCapsule';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { usePlayerStore } from '../../store/usePlayerStore';
import type { AlbumCard, PlayMode, Track } from '../../types/music';

interface BottomLiquidDockProps {
  sourceLabel: string;
  sourceSublabel: string;
  sourceAvatarUrl?: string;
  activeCard: AlbumCard | null;
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime?: number;
  duration?: number;
  playMode: PlayMode;
  activeIndex: number;
  cardCount: number;
  immersiveHidden?: boolean;
  spectrum?: { color: string; visible: boolean; open: () => void };
  onOpenSources: () => void;
  onExpandLyrics: () => void;
  onCyclePlayMode: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onOpenQueue: () => void;
  onScrubIndex: (index: number) => void;
}

const DockProgressGroove = memo(function DockProgressGroove({
  immersiveHidden,
  currentTimeProp,
  durationProp,
}: {
  immersiveHidden: boolean;
  currentTimeProp?: number;
  durationProp?: number;
}) {
  const storeRatio = usePlayerStore((s) =>
    s.duration > 0 ? Math.min(1, Math.max(0, s.currentTime / s.duration)) : 0,
  );
  const ratio =
    typeof currentTimeProp === 'number' && typeof durationProp === 'number'
      ? durationProp > 0 && Number.isFinite(currentTimeProp)
        ? Math.min(1, Math.max(0, currentTimeProp / durationProp))
        : 0
      : storeRatio;

  return (
    <div
      aria-hidden="true"
      className={[
        'pointer-events-none absolute z-10 overflow-hidden rounded-full bg-white/10',
        immersiveHidden ? 'inset-x-3.5 bottom-[1.5px] h-[1.5px]' : 'inset-x-7 bottom-[3px] h-[2px]',
      ].join(' ')}
    >
      <div
        className="h-full w-full rounded-full bg-white/80 shadow-[0_0_8px_rgba(255,255,255,0.5)]"
        style={{
          transform: `scaleX(${ratio.toFixed(4)})`,
          transformOrigin: 'left center',
          willChange: 'transform',
        }}
      />
    </div>
  );
});

function formatPaddedIndex(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return '00';
  }
  return String(Math.floor(value)).padStart(2, '0');
}

export const BottomLiquidDock = memo(function BottomLiquidDock({
  sourceLabel,
  sourceSublabel,
  sourceAvatarUrl,
  activeCard,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  playMode,
  activeIndex,
  cardCount,
  immersiveHidden = false,
  spectrum,
  onOpenSources,
  onExpandLyrics,
  onCyclePlayMode,
  onPrev,
  onTogglePlay,
  onNext,
  onOpenQueue,
  onScrubIndex,
}: BottomLiquidDockProps) {
  const safeCount = Math.max(0, Math.floor(cardCount));
  const safeCurrentIdx =
    safeCount > 0 ? Math.min(Math.max(0, activeIndex), safeCount - 1) : 0;
  const displayCurrent = safeCount > 0 ? formatPaddedIndex(safeCurrentIdx + 1) : '00';
  const displayTotal = formatPaddedIndex(safeCount);

  const displayTitle = currentTrack?.title || activeCard?.title || 'SharkWave';
  const displayArtist =
    currentTrack?.artist ||
    activeCard?.tracks[0]?.artist ||
    (safeCount > 0 ? '轻点封面开始播放' : '暂无曲目');
  const displayArtwork = getOptimizedArtworkUrl(
    currentTrack?.artwork || activeCard?.artwork || '',
    160,
  );

  const playModeTitle =
    playMode === 'loop-one'
      ? '单曲循环'
      : playMode === 'shuffle'
        ? '随机播放'
        : '顺序播放';

  return (
    <footer
      className="hud-bottom-pad pointer-events-none fixed inset-x-0 bottom-0 z-50"
      style={{
        transform: 'translate3d(0, 0, 0)',
        backfaceVisibility: 'hidden',
        WebkitBackfaceVisibility: 'hidden',
        contain: 'layout style',
      }}
    >
      <div className="bottom-hud-grid grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-3">
        {/* Bottom-left source / platform selector pill (fades out in immersive mode) */}
        <div
          className={[
            'bottom-hud-source flex min-w-0 max-w-full overflow-hidden items-center justify-self-start transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
            immersiveHidden
              ? 'pointer-events-none translate-y-2 opacity-0'
              : 'pointer-events-auto translate-y-0 opacity-100',
          ].join(' ')}
        >
          <button
            type="button"
            data-testid="bottom-source-trigger"
            aria-label="切换音源平台"
            onClick={onOpenSources}
            className="apple-glass-pill flex h-11 min-w-0 max-w-full items-center gap-2.5 rounded-full px-3 pr-3.5 text-left"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-white/10 text-white/82">
              {sourceAvatarUrl ? (
                <img
                  src={sourceAvatarUrl}
                  alt={sourceLabel}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Disc3 className="h-3.5 w-3.5" strokeWidth={1.7} />
              )}
            </span>
            <span className="hidden min-w-0 flex-col leading-tight sm:flex">
              <span className="max-w-[92px] truncate text-[11.5px] font-medium text-white/90">
                {sourceLabel}
              </span>
              <span className="max-w-[92px] truncate text-[10px] text-white/48">
                {sourceSublabel}
              </span>
            </span>
            <span className="text-[11.5px] font-medium text-white/88 sm:hidden">
              {sourceLabel}
            </span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-white/45" strokeWidth={1.8} />
          </button>
        </div>

        {/* Bottom-center signature Apple Liquid Glass dock (geometrically dead-center in both normal & island modes) */}
        <div className="bottom-hud-dock-wrap pointer-events-auto flex justify-center justify-self-center">
          <div
            data-testid="bottom-liquid-dock"
            data-island-mode={immersiveHidden ? 'true' : 'false'}
            onClick={onExpandLyrics}
            className={[
              'apple-liquid-dock flex cursor-pointer items-center justify-between',
              immersiveHidden
                ? 'apple-liquid-dock--island h-[28px] w-fit min-w-[106px] max-w-[min(26vw,152px)] gap-1.5 px-2'
                : 'h-[44px] w-[clamp(268px,34vw,320px)] lg:w-[clamp(280px,31vw,336px)] gap-1 px-2.5',
            ].join(' ')}
          >
            {/* Left control cluster (hidden in compact Dynamic Island mode) */}
            {!immersiveHidden && (
              <div className="relative z-10 flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  aria-label="切换播放模式"
                  title={playModeTitle}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCyclePlayMode();
                  }}
                  className={[
                    'apple-dock-btn h-7 w-7',
                    playMode !== 'sequence' ? 'text-white' : 'text-white/62',
                  ].join(' ')}
                >
                  {playMode === 'loop-one' ? (
                    <Repeat1 className="h-3.5 w-3.5" strokeWidth={1.8} />
                  ) : playMode === 'shuffle' ? (
                    <Shuffle className="h-3.5 w-3.5" strokeWidth={1.8} />
                  ) : (
                    <Repeat className="h-3.5 w-3.5" strokeWidth={1.8} />
                  )}
                </button>
              </div>
            )}

            {/* Center track artwork & metadata — clicking expands full-screen lyrics */}
            <button
              type="button"
              data-testid="dock-expand-trigger"
              aria-label="展开全屏歌词"
              onClick={(e) => {
                e.stopPropagation();
                onExpandLyrics();
              }}
              className={[
                'relative z-10 flex min-w-0 flex-1 items-center rounded-full text-left transition-opacity duration-200 hover:opacity-95 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/45',
                immersiveHidden ? 'gap-2 py-0.5 pr-1' : 'gap-2 py-1 pr-1',
              ].join(' ')}
            >
              <span
                className={[
                  'relative shrink-0 overflow-hidden border border-white/18 bg-[#121318] shadow-[0_4px_12px_rgba(0,0,0,0.45)] transition-all duration-400',
                  immersiveHidden ? 'h-[18px] w-[18px] rounded-full' : 'h-7 w-7 rounded-[6px]',
                ].join(' ')}
              >
                {displayArtwork ? (
                  <img
                    src={displayArtwork}
                    alt={displayTitle}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-white/45">
                    <Disc3
                      className={immersiveHidden ? 'h-2.5 w-2.5' : 'h-4 w-4'}
                      strokeWidth={1.5}
                    />
                  </span>
                )}
              </span>

              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span
                  className={[
                    'truncate font-medium tracking-tight text-white/94',
                    immersiveHidden ? 'max-w-[68px] text-[10px]' : 'max-w-[108px] text-[12px]',
                  ].join(' ')}
                >
                  {displayTitle}
                </span>
                {!immersiveHidden && (
                  <span className="truncate text-[10.5px] text-white/52">
                    {displayArtist}
                  </span>
                )}
              </span>
            </button>

            {/* Right transport buttons (compact mini play + live wave in Dynamic Island mode) */}
            <div className="relative z-10 flex shrink-0 items-center gap-0.5">
              {immersiveHidden ? (
                <>
                  {isPlaying && (
                    <span className="mr-0.5 flex items-end gap-[2px]" aria-hidden="true">
                      <span className="vinyl-eq-bar h-2 w-[2px] rounded-full bg-white/80" />
                      <span
                        className="vinyl-eq-bar h-2.5 w-[2px] rounded-full bg-white/90"
                        style={{ animationDelay: '180ms' }}
                      />
                      <span
                        className="vinyl-eq-bar h-1.5 w-[2px] rounded-full bg-white/75"
                        style={{ animationDelay: '360ms' }}
                      />
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={isPlaying ? '暂停' : '播放'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePlay();
                    }}
                    className="apple-dock-btn h-[22px] w-[22px] bg-white/14 text-white hover:bg-white/24"
                  >
                    {isPlaying ? (
                      <Pause className="h-2.5 w-2.5 fill-current" strokeWidth={1.6} />
                    ) : (
                      <Play
                        className="h-2.5 w-2.5 translate-x-[0.5px] fill-current"
                        strokeWidth={1.6}
                      />
                    )}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    aria-label="上一首"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPrev();
                    }}
                    className="apple-dock-btn h-7 w-7"
                  >
                    <SkipBack className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
                  </button>

                  <button
                    type="button"
                    aria-label={isPlaying ? '暂停' : '播放'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePlay();
                    }}
                    className="apple-dock-btn pearl-play h-8 w-8"
                  >
                    {isPlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
                    ) : (
                      <Play
                        className="h-3.5 w-3.5 translate-x-[0.5px] fill-current"
                        strokeWidth={1.6}
                      />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label="下一首"
                    onClick={(e) => {
                      e.stopPropagation();
                      onNext();
                    }}
                    className="apple-dock-btn h-7 w-7"
                  >
                    <SkipForward className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
                  </button>

                  <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/14" />

                  <button
                    type="button"
                    data-testid="dock-queue-trigger"
                    aria-label="打开播放队列"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenQueue();
                    }}
                    className="apple-dock-btn h-7 w-7 text-white/68 hover:text-white"
                  >
                    <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
                  </button>
                </>
              )}
            </div>

            {/* Ultra-fine luminous playback progress groove driven via isolated GPU scaleX */}
            <DockProgressGroove
              immersiveHidden={immersiveHidden}
              currentTimeProp={currentTime}
              durationProp={duration}
            />
          </div>
        </div>

        {spectrum ? (
          <SpectrumCapsule
            color={spectrum.color}
            trackId={currentTrack?.id}
            playing={isPlaying}
            visible={spectrum.visible}
            onOpen={spectrum.open}
          />
        ) : (
          <div
            className={[
              'bottom-hud-index flex min-w-0 max-w-full overflow-hidden items-center justify-self-end transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
              immersiveHidden
                ? 'pointer-events-none translate-y-2 opacity-0'
                : 'pointer-events-auto translate-y-0 opacity-100',
            ].join(' ')}
          >
            <div className="apple-glass-pill flex h-9 sm:h-10 max-w-full items-center gap-1.5 rounded-full px-2.5 sm:px-3">
              <span
                data-testid="dock-index-readout"
                className="min-w-[40px] sm:min-w-[44px] text-center text-[11px] font-medium tracking-wider text-white/78 tabular-nums"
              >
                {displayCurrent} / {displayTotal}
              </span>

              <button
                type="button"
                aria-label="上一张唱片"
                disabled={safeCount <= 1 || safeCurrentIdx <= 0}
                onClick={() => onScrubIndex(Math.max(0, safeCurrentIdx - 1))}
                className="hidden h-5 w-5 items-center justify-center rounded-full text-white/55 transition-colors hover:text-white disabled:opacity-30 lg:inline-flex"
              >
                <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>

              <input
                type="range"
                aria-label="切换唱片索引"
                min={0}
                max={safeCount > 0 ? safeCount - 1 : 0}
                step={1}
                value={safeCurrentIdx}
                disabled={safeCount <= 1}
                onChange={(e) => onScrubIndex(Number(e.target.value))}
                className="apple-glass-range hidden w-12 min-[740px]:block sm:w-14 lg:w-20 disabled:opacity-35"
              />

              <button
                type="button"
                aria-label="下一张唱片"
                disabled={safeCount <= 1 || safeCurrentIdx >= safeCount - 1}
                onClick={() => onScrubIndex(Math.min(safeCount - 1, safeCurrentIdx + 1))}
                className="hidden h-5 w-5 items-center justify-center rounded-full text-white/55 transition-colors hover:text-white disabled:opacity-30 lg:inline-flex"
              >
                <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
            </div>
          </div>
        )}
      </div>
    </footer>
  );
});
