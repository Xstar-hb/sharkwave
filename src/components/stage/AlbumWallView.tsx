import { Disc3, Pause, Play } from 'lucide-react';
import type { AlbumCard } from '../../types/music';

interface AlbumWallViewProps {
  cards: AlbumCard[];
  activeCardId: string | null;
  currentCardId: string | null;
  isPlaying: boolean;
  paletteOpen?: boolean;
  onSelectCard: (card: AlbumCard, index: number) => void;
}

export function AlbumWallView({
  cards,
  activeCardId,
  currentCardId,
  isPlaying,
  paletteOpen = false,
  onSelectCard,
}: AlbumWallViewProps) {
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
            当前筛选条件下没有专辑，可切换色盘或导入音源插件与本地音乐。
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      data-testid="album-wall-view"
      aria-label="专辑墙"
      className={[
        'no-scrollbar relative z-10 flex h-full w-full items-start justify-center overflow-y-auto px-6 pb-24 sm:px-10',
        paletteOpen ? 'pt-36 md:pt-40' : 'pt-28 md:pt-32',
      ].join(' ')}
    >
      <div className="grid w-full max-w-5xl grid-cols-2 gap-x-5 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {cards.map((card, index) => {
          const isCurrentPlaying = currentCardId === card.id && isPlaying;
          const isHighlighted = activeCardId === card.id || currentCardId === card.id;
          const artistLabel = card.tracks[0]?.artist || card.subtitle;

          return (
            <button
              key={card.id}
              type="button"
              aria-label={`${isCurrentPlaying ? '暂停' : '播放'} ${card.title}`}
              onClick={() => onSelectCard(card, index)}
              className="group flex flex-col items-start gap-2.5 text-left transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1.5"
            >
              <div
                className={[
                  'relative aspect-square w-full overflow-hidden rounded-[10px] border bg-[#111217] transition-all duration-300',
                  isHighlighted
                    ? 'border-white/32 shadow-[0_22px_40px_-14px_rgba(0,0,0,0.85)]'
                    : 'border-white/12 shadow-[0_14px_28px_-14px_rgba(0,0,0,0.78)] group-hover:border-white/25',
                ].join(' ')}
                style={
                  isHighlighted
                    ? {
                        boxShadow: `0 22px 42px -12px rgba(0,0,0,0.88), 0 0 36px -14px ${card.dominantColor}`,
                      }
                    : undefined
                }
              >
                {card.artwork ? (
                  <img
                    src={card.artwork}
                    alt={card.title}
                    draggable={false}
                    className="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-white/5 text-white/35">
                    <Disc3 className="h-10 w-10" strokeWidth={1.3} />
                  </div>
                )}

                {/* Subtle glass play badge on hover or when playing */}
                <span
                  aria-hidden="true"
                  className={[
                    'absolute inset-0 flex items-center justify-center bg-black/22 transition-opacity duration-250',
                    isCurrentPlaying ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                  ].join(' ')}
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/35 bg-black/40 text-white shadow-lg">
                    {isCurrentPlaying ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="h-4 w-4 translate-x-[1px] fill-current" />
                    )}
                  </span>
                </span>
              </div>

              <div className="w-full px-0.5">
                <p className="truncate text-[13px] font-medium tracking-tight text-white/92">
                  {card.title}
                </p>
                <p className="truncate text-[11px] text-white/48">
                  {artistLabel} · {card.tracks.length} 首
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
