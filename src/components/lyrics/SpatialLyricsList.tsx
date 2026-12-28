import { useEffect, useMemo, useRef } from 'react';
import { findActiveLyricIndex, parseLrc } from '../../lib/lrcParser';

interface SpatialLyricsListProps {
  rawLrc?: string;
  currentTime: number;
  loading?: boolean;
  showTranslation?: boolean;
  lyricOffsetSec?: number;
  onSeek: (time: number) => void;
}

function getLineVisualStyle(distance: number, isActive: boolean, hasActive: boolean) {
  if (isActive) {
    return {
      opacity: 1,
      transform: 'scale(1.04)',
      filter: 'blur(0px)',
    };
  }
  if (!hasActive) {
    const preOpacity = Math.max(0.24, 0.72 - distance * 0.14);
    const preBlur = Math.min(1.4, distance * 0.35);
    return {
      opacity: preOpacity,
      transform: 'scale(0.985)',
      filter: `blur(${preBlur}px)`,
    };
  }
  if (distance === 1) {
    return { opacity: 0.56, transform: 'scale(0.985)', filter: 'blur(0.4px)' };
  }
  if (distance === 2) {
    return { opacity: 0.34, transform: 'scale(0.97)', filter: 'blur(1px)' };
  }
  return { opacity: 0.2, transform: 'scale(0.955)', filter: 'blur(1.6px)' };
}

export function SpatialLyricsList({
  rawLrc,
  currentTime,
  loading = false,
  showTranslation = true,
  lyricOffsetSec = 0,
  onSeek,
}: SpatialLyricsListProps) {
  const lines = useMemo(() => parseLrc(rawLrc ?? ''), [rawLrc]);
  const activeIndex = useMemo(
    () => findActiveLyricIndex(lines, Math.max(0, currentTime + lyricOffsetSec)),
    [lines, currentTime, lyricOffsetSec],
  );
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }
    const target = lineRefs.current[activeIndex];
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIndex]);

  if (loading && lines.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center px-6 text-center">
        <p className="text-[14px] tracking-wide text-white/55">正在加载同步歌词…</p>
      </div>
    );
  }

  if (lines.length === 0) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-[16px] font-medium tracking-wide text-white/75">
          纯音乐 / 暂无同步歌词
        </p>
        <p className="text-[12px] text-white/42">
          可导入本地同名 .lrc 文件或启用歌词插件
        </p>
      </div>
    );
  }

  const hasActive = activeIndex >= 0;

  return (
    <div
      data-testid="spatial-lyrics-list"
      className="lyrics-fade-mask glass-scroll h-full w-full overflow-y-auto px-4 sm:px-6"
    >
      <div className="flex flex-col gap-3 py-[28vh] landscape:py-[18vh] sm:py-[22vh]">
        {lines.map((line, index) => {
          const isActive = index === activeIndex;
          const distance = hasActive ? Math.abs(index - activeIndex) : index;
          const style = getLineVisualStyle(distance, isActive, hasActive);

          return (
            <button
              key={`${line.time}-${index}`}
              ref={(el) => {
                lineRefs.current[index] = el;
              }}
              type="button"
              data-active={isActive ? 'true' : 'false'}
              aria-current={isActive ? 'true' : undefined}
              onClick={(e) => {
                e.stopPropagation();
                onSeek(Math.max(0, line.time - lyricOffsetSec));
              }}
              style={{
                opacity: style.opacity,
                transform: style.transform,
                filter: style.filter,
                transformOrigin: 'left center',
                transition:
                  'opacity 380ms var(--apple-spring), transform 420ms var(--apple-spring), filter 380ms ease',
              }}
              className={[
                'group flex w-full cursor-pointer flex-col items-start rounded-xl px-3 py-1.5 text-left hover:bg-white/[0.06] hover:opacity-100! hover:blur-0! focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/50',
                isActive ? 'text-white' : 'text-white/88',
              ].join(' ')}
            >
              <span
                className={[
                  'text-[18px] leading-[1.42] tracking-tight sm:text-[21px] max-[460px]:text-[16px]',
                  isActive
                    ? 'font-semibold drop-shadow-[0_2px_16px_rgba(255,255,255,0.28)]'
                    : 'font-medium',
                ].join(' ')}
              >
                {line.text}
              </span>
              {showTranslation && line.translation && (
                <span
                  className={[
                    'mt-0.5 text-[12.5px] leading-[1.4] sm:text-[13.5px]',
                    isActive ? 'text-white/76' : 'text-white/55',
                  ].join(' ')}
                >
                  {line.translation}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
