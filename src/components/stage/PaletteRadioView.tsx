import { Disc3, Play, Shuffle } from 'lucide-react';
import { COLOR_BUCKETS } from '../../lib/colorPalette';
import type { AlbumCard, ColorBucketId } from '../../types/music';

interface PaletteRadioViewProps {
  cards: AlbumCard[];
  activeColor: ColorBucketId;
  currentCardId: string | null;
  isPlaying: boolean;
  onSelectColor: (color: ColorBucketId) => void;
  onPlayCard: (card: AlbumCard) => void;
  onPlayAllColorCards: (cards: AlbumCard[]) => void;
}

const BUCKET_META: Record<
  ColorBucketId,
  { title: string; tagline: string; angleDeg: number; tintHex: string }
> = {
  all: {
    title: '全彩漫游',
    tagline: '穿越所有封面色调的氛围唱片电台',
    angleDeg: 35,
    tintHex: '#D97706',
  },
  crimson: {
    title: '绯红律动',
    tagline: '热烈张力，脉搏明晰',
    angleDeg: 350,
    tintHex: '#C8324B',
  },
  amber: {
    title: '琥珀暖光',
    tagline: '落日胶片质感与醇厚原声',
    angleDeg: 42,
    tintHex: '#D97706',
  },
  emerald: {
    title: '翠林秘境',
    tagline: '清透自然，微风拂过弦音',
    angleDeg: 145,
    tintHex: '#16A36E',
  },
  ocean: {
    title: '深海蓝调',
    tagline: '静谧辽阔的夜间潮汐频率',
    angleDeg: 205,
    tintHex: '#0E78A8',
  },
  violet: {
    title: '紫罗兰梦',
    tagline: '霓虹折射与合成器慢板',
    angleDeg: 275,
    tintHex: '#7C3AED',
  },
  obsidian: {
    title: '极夜黑白',
    tagline: '克制沉静的深夜独白时刻',
    angleDeg: 315,
    tintHex: '#475569',
  },
};

const WHEEL_ORDER: Array<Exclude<ColorBucketId, 'all'>> = [
  'crimson',
  'amber',
  'emerald',
  'ocean',
  'violet',
  'obsidian',
];

export function PaletteRadioView({
  cards,
  activeColor,
  currentCardId,
  isPlaying,
  onSelectColor,
  onPlayCard,
  onPlayAllColorCards,
}: PaletteRadioViewProps) {
  const meta = BUCKET_META[activeColor] ?? BUCKET_META.all;
  const rad = ((meta.angleDeg - 90) * Math.PI) / 180;
  const dotX = 50 + Math.cos(rad) * 41;
  const dotY = 50 + Math.sin(rad) * 41;

  const handleWheelClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360;
    // Match the wheel's conic-gradient sectors accurately (crimson spans 335..30 deg)
    let picked: Exclude<ColorBucketId, 'all'> = 'crimson';
    if (deg >= 335 || deg < 25) picked = 'crimson';
    else if (deg < 95) picked = 'amber';
    else if (deg < 175) picked = 'emerald';
    else if (deg < 245) picked = 'ocean';
    else if (deg < 305) picked = 'violet';
    else picked = 'obsidian';
    onSelectColor(picked);
  };

  const handleRandomColor = () => {
    const candidates = WHEEL_ORDER.filter((id) => id !== activeColor);
    const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? 'crimson';
    onSelectColor(pick);
  };

  return (
    <section
      data-testid="palette-radio-view"
      aria-label="黑胶色盘电台"
      className="no-scrollbar relative z-10 h-full w-full overflow-y-auto px-5 pt-24 pb-24 sm:px-10 sm:pt-28"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {/* Hero Color-Wheel Radio Card */}
        <div
          className="relative flex flex-col items-center gap-5 overflow-hidden rounded-[24px] border border-white/16 p-5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.78)] backdrop-blur-2xl sm:flex-row sm:gap-7 sm:p-6"
          style={{
            background: `linear-gradient(135deg, ${meta.tintHex}44 0%, rgba(20, 20, 26, 0.78) 65%, rgba(12, 12, 16, 0.88) 100%)`,
          }}
        >
          {/* Interactive 360-degree hue wheel */}
          <button
            type="button"
            aria-label="点击色轮切换色调"
            onClick={handleWheelClick}
            className="relative flex h-32 w-32 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-[0_14px_34px_rgba(0,0,0,0.55)] transition-transform hover:scale-[1.03] sm:h-36 sm:w-36"
            style={{
              background:
                'conic-gradient(from 0deg, #E11D48 0deg, #F59E0B 65deg, #10B981 145deg, #0EA5E9 215deg, #8B5CF6 285deg, #475569 325deg, #E11D48 360deg)',
            }}
          >
            <span className="flex h-[74%] w-[74%] flex-col items-center justify-center rounded-full border border-white/15 bg-[#121218]/92 px-2 text-center shadow-inner">
              <span className="text-[13.5px] font-semibold tracking-tight text-white">
                {meta.title}
              </span>
              <span className="mt-0.5 text-[10px] text-white/55 tabular-nums">
                {cards.length} 张同色系专辑
              </span>
            </span>
            {/* Luminous ring thumb */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/40 shadow-[0_0_12px_rgba(255,255,255,0.9)]"
              style={{ left: `${dotX}%`, top: `${dotY}%` }}
            />
          </button>

          {/* Right radio controls & color pills */}
          <div className="flex min-w-0 flex-1 flex-col items-center gap-3 text-center sm:items-start sm:text-left">
            <div>
              <p className="text-[10.5px] tracking-wide text-white/58">
                黑胶色盘电台 · 按封面色彩探索曲库
              </p>
              <h2 className="mt-1 text-[22px] font-bold tracking-tight text-white sm:text-[26px]">
                {meta.title}
              </h2>
              <p className="mt-0.5 text-[12px] text-white/62">{meta.tagline}</p>
            </div>

            <div
              role="group"
              aria-label="色盘筛选"
              className="flex flex-wrap justify-center gap-1.5 sm:justify-start"
            >
              {COLOR_BUCKETS.map((bucket) => {
                const isActive = activeColor === bucket.id;
                return (
                  <button
                    key={bucket.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onSelectColor(bucket.id)}
                    className={[
                      'apple-glass-chip flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium whitespace-nowrap',
                      isActive
                        ? 'border-white/40 bg-white/22 text-white'
                        : 'text-white/70 hover:text-white',
                    ].join(' ')}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full ring-1 ring-white/30"
                      style={{ background: bucket.swatch }}
                    />
                    <span>{bucket.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5 sm:justify-start">
              <button
                type="button"
                disabled={cards.length === 0}
                onClick={() => onPlayAllColorCards(cards)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-semibold text-[#111115] shadow-md transition-transform hover:bg-white/92 active:scale-96 disabled:opacity-45"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                播放全部同色系唱片
              </button>
              <button
                type="button"
                onClick={handleRandomColor}
                className="apple-glass-pill inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-medium text-white/84 hover:text-white"
              >
                <Shuffle className="h-3.5 w-3.5" />
                随机色调
              </button>
            </div>
          </div>
        </div>

        {/* Same-Hue Albums Grid */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 px-0.5">
            <h3 className="text-[13px] font-semibold text-white/88">同色系唱片</h3>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-white/60 tabular-nums">
              {cards.length}
            </span>
          </div>

          {cards.length === 0 ? (
            <div className="apple-glass-pill rounded-2xl px-6 py-8 text-center text-[12.5px] text-white/55">
              该色系下暂无唱片，可点击上方色轮或切换其他色调。
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
              {cards.map((card) => {
                const isCurr = currentCardId === card.id && isPlaying;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => onPlayCard(card)}
                    className="group flex flex-col gap-2 rounded-[14px] border border-white/10 bg-white/[0.04] p-2 text-left transition-all duration-250 hover:-translate-y-1 hover:border-white/24 hover:bg-white/[0.08]"
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-[9px] bg-[#101116]">
                      {card.artwork ? (
                        <img
                          src={card.artwork}
                          alt={card.title}
                          draggable={false}
                          className="h-full w-full object-cover transition-transform duration-400 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-white/35">
                          <Disc3 className="h-8 w-8" strokeWidth={1.3} />
                        </div>
                      )}
                      <span
                        className={[
                          'absolute right-1.5 bottom-1.5 flex h-7 w-7 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white backdrop-blur-sm transition-opacity',
                          isCurr ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                        ].join(' ')}
                      >
                        <Play className="h-3 w-3 translate-x-[0.5px] fill-current" />
                      </span>
                    </div>
                    <div className="min-w-0 px-0.5">
                      <p className="truncate text-[12px] font-medium text-white/92">
                        {card.title}
                      </p>
                      <p className="truncate text-[10.5px] text-white/50">
                        {card.tracks[0]?.artist || card.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
