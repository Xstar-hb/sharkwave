import { Disc3, Loader2, Play, Star } from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { formatTime } from '../../lib/platformMeta';
import type { StagePlayerTheme, Track } from '../../types/music';

interface VinylTurntableCenterProps {
  track: Track | null;
  albumTitle: string;
  albumTracks: Track[];
  publishYear?: string;
  loadingTracks?: boolean;
  dominantColor: string;
  isPlaying: boolean;
  vinylMode?: boolean;
  playerTheme?: StagePlayerTheme;
  showTracklist: boolean;
  onToggleTracklist: () => void;
  onTogglePlay: () => void;
  onSelectTrack: (track: Track, list: Track[]) => void;
}

const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

function hexToRgb(hex: string) {
  const m = HEX_RE.exec((hex || '').trim());
  if (!m) return { r: 74, g: 132, b: 138 };
  const raw = m[1];
  const full =
    raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

/**
 * Vinyl Fig 3 / Fig 4 centerpiece:
 * - Left square: crisp Album Cover Sleeve; tapping flips into translucent Album Tracklist (Fig 4).
 * - Right disc: half-tucked cover-tinted translucent colored vinyl + articulated metallic tonearm;
 *   tapping pauses / resumes playback (Fig 3 & Fig 4).
 */
export function VinylTurntableCenter({
  track,
  albumTitle,
  albumTracks,
  publishYear,
  loadingTracks = false,
  dominantColor,
  isPlaying,
  vinylMode = true,
  playerTheme = 'classic',
  showTracklist,
  onToggleTracklist,
  onTogglePlay,
  onSelectTrack,
}: VinylTurntableCenterProps) {
  const isWalnut = playerTheme === 'walnut';
  const { r, g, b } = hexToRgb(dominantColor);
  const brightR = Math.min(255, Math.round(r * 1.25 + 48));
  const brightG = Math.min(255, Math.round(g * 1.25 + 48));
  const brightB = Math.min(255, Math.round(b * 1.25 + 48));
  const coverSrc = getOptimizedArtworkUrl(track?.artwork || albumTracks[0]?.artwork, 500);
  const totalSec = albumTracks.reduce((sum, t) => sum + (Number.isFinite(t.duration) ? t.duration : 0), 0);

  return (
    <div
      data-testid="vinyl-turntable-center"
      data-player-theme={playerTheme}
      onClick={(e) => e.stopPropagation()}
      className={[
        'relative flex items-center justify-center select-none transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        isWalnut
          ? 'vinyl-walnut-plinth rounded-[20px] px-4 py-3.5 sm:px-5 sm:py-4'
          : '',
      ].join(' ')}
    >
      {/* Four brushed champagne-brass corner rivets on walnut turntable plinth */}
      {isWalnut && (
        <>
          <span aria-hidden="true" className="vinyl-walnut-rivet pointer-events-none absolute top-2.5 left-2.5" />
          <span aria-hidden="true" className="vinyl-walnut-rivet pointer-events-none absolute top-2.5 right-2.5" />
          <span aria-hidden="true" className="vinyl-walnut-rivet pointer-events-none absolute bottom-2.5 left-2.5" />
          <span aria-hidden="true" className="vinyl-walnut-rivet pointer-events-none absolute bottom-2.5 right-2.5" />
          {/* Subtle top sheen along wood bevel */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-0 h-px rounded-full bg-gradient-to-r from-transparent via-amber-200/45 to-transparent"
          />
        </>
      )}

      {/* Left Square Sleeve / Frosted Album Tracklist (Fig 3 <-> Fig 4) */}
      <div
        className="relative z-20 shrink-0"
        style={{
          width: isWalnut ? 'clamp(146px, 44vh, 246px)' : 'clamp(160px, 50vh, 268px)',
          height: isWalnut ? 'clamp(146px, 44vh, 246px)' : 'clamp(160px, 50vh, 268px)',
        }}
      >
        {showTracklist ? (
          <div
            data-testid="vinyl-sleeve-tracklist"
            className={[
              'flex h-full w-full flex-col overflow-hidden rounded-[8px] border p-3 text-left shadow-[0_26px_64px_-12px_rgba(0,0,0,0.72)] backdrop-blur-2xl',
              isWalnut
                ? 'border-amber-200/24 bg-[#261209]/76'
                : 'border-white/18 bg-white/[0.09]',
            ].join(' ')}
          >
            {/* Clicking header flips back to crisp album cover */}
            <button
              type="button"
              aria-label="返回专辑封面"
              onClick={onToggleTracklist}
              className="mb-2 flex w-full flex-col gap-1 border-b border-white/10 pb-2 text-left transition-opacity hover:opacity-85"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-bold text-white/95">
                  {albumTitle || track?.album || track?.title || '专辑曲库'}
                </span>
                {loadingTracks && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-white/70" />}
              </div>
              <span className="truncate text-[10.5px] text-white/62">
                {track?.artist || albumTracks[0]?.artist || ''}
              </span>
              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9px] text-white/65 tabular-nums">
                {publishYear && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5">{publishYear}</span>
                )}
                <span className="rounded bg-white/10 px-1.5 py-0.5">
                  {albumTracks.length} 首
                </span>
                {totalSec > 0 && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5">{formatTime(totalSec)}</span>
                )}
              </div>
            </button>

            <div className="glass-scroll min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {albumTracks.length === 0 ? (
                <p className="py-5 text-center text-[10.5px] text-white/50">暂无可播放曲目</p>
              ) : (
                albumTracks.map((item, idx) => {
                  const active = track?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTrack(item, albumTracks)}
                      className={[
                        'flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1 text-left transition-colors',
                        active
                          ? 'bg-white/18 text-white'
                          : 'text-white/76 hover:bg-white/10 hover:text-white',
                      ].join(' ')}
                    >
                      <span className="flex w-4 shrink-0 items-center justify-center text-[9.5px] tabular-nums">
                        {active ? (
                          <Star className="h-2.5 w-2.5 fill-amber-300 text-amber-300" />
                        ) : (
                          <span className="text-white/45">{String(idx + 1).padStart(2, '0')}</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[10.5px] font-medium">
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
          <button
            type="button"
            data-testid="vinyl-left-cover"
            aria-label="查看专辑曲库"
            onClick={onToggleTracklist}
            className={[
              'group relative h-full w-full cursor-pointer overflow-hidden rounded-[6px] border bg-[#101218] shadow-[0_26px_64px_-12px_rgba(0,0,0,0.82)] transition-transform duration-300 hover:scale-[1.015] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60',
              isWalnut ? 'border-amber-200/30' : 'border-white/16',
            ].join(' ')}
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={track?.title || albumTitle}
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-white/38">
                <Disc3 className="h-14 w-14" strokeWidth={1.2} />
              </span>
            )}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_rgba(255,255,255,0.26)]"
            />
          </button>
        )}
      </div>

      {/* Right Half-Tucked Translucent Colored Vinyl + Tonearm (hidden in pure 封面 mode) */}
      {vinylMode && (
      <div
        className="relative z-10 -ml-[16%] flex shrink-0 items-center"
        style={{
          width: isWalnut ? 'clamp(148px, 44vh, 250px)' : 'clamp(162px, 50vh, 272px)',
          height: isWalnut ? 'clamp(142px, 42vh, 238px)' : 'clamp(154px, 48vh, 260px)',
        }}
      >
        <button
          type="button"
          data-testid="acrylic-vinyl-platter"
          aria-label={isPlaying ? '暂停播放' : '继续播放'}
          onClick={onTogglePlay}
          className={[
            'relative h-full aspect-square cursor-pointer rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60',
            isWalnut ? 'vinyl-walnut-well' : '',
          ].join(' ')}
          style={{
            background: `
              radial-gradient(circle at 50% 50%,
                rgba(${brightR}, ${brightG}, ${brightB}, 0.28) 0%,
                rgba(${r}, ${g}, ${b}, 0.34) 36%,
                rgba(${brightR}, ${brightG}, ${brightB}, 0.44) 68%,
                rgba(${r}, ${g}, ${b}, 0.56) 94%,
                rgba(255, 255, 255, 0.36) 98.5%,
                rgba(0, 0, 0, 0.52) 100%
              ),
              repeating-radial-gradient(circle at 50% 50%,
                rgba(255, 255, 255, 0.09) 0px,
                rgba(255, 255, 255, 0.09) 1px,
                rgba(0, 0, 0, 0.1) 1.5px,
                rgba(0, 0, 0, 0.1) 3.2px
              )
            `,
            backdropFilter: 'blur(6px) saturate(145%)',
            WebkitBackdropFilter: 'blur(6px) saturate(145%)',
            boxShadow: isWalnut
              ? undefined
              : 'inset 0 0 0 1px rgba(255,255,255,0.34), inset 0 0 24px rgba(255,255,255,0.12), 0 22px 48px -12px rgba(0,0,0,0.72)',
          }}
        >
          {/* Rotating colored vinyl grooves + center record label */}
          <span
            className="vinyl-disc-rotor absolute inset-0 flex items-center justify-center rounded-full"
            style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
          >
            {/* Diagonal glossy specular light cones (exact Vinyl pressing shimmer) */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-[2%] rounded-full"
              style={{
                background:
                  'conic-gradient(from 18deg, transparent 0deg, rgba(255,255,255,0.28) 28deg, transparent 64deg, transparent 182deg, rgba(255,255,255,0.24) 216deg, transparent 256deg, transparent 360deg)',
              }}
            />

            {/* Outer & mid concentric groove accent rings */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-[12%] rounded-full border border-white/15"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-[24%] rounded-full border border-white/12"
            />

            {/* Tinted center paper record label (spindle hole sits cleanly between top RPM & bottom title) */}
            <span
              className="relative flex h-[40%] w-[40%] items-center justify-center rounded-full border border-white/30 text-center shadow-[0_4px_14px_rgba(0,0,0,0.38)]"
              style={{
                background: `radial-gradient(circle, rgba(${r}, ${g}, ${b}, 0.88) 0%, rgba(${Math.round(r * 0.65)}, ${Math.round(g * 0.65)}, ${Math.round(b * 0.65)}, 0.94) 100%)`,
              }}
            >
              <span className="absolute inset-x-1 top-[17%] truncate text-[5px] leading-none tracking-[0.14em] text-white/78 uppercase">
                SIDE A · 33⅓
              </span>

              <span className="absolute inset-x-2 bottom-[13%] flex flex-col items-center leading-tight">
                <span className="max-w-full truncate text-[7.5px] font-semibold text-white/95">
                  {track?.title || albumTitle || 'SharkWave'}
                </span>
                <span className="max-w-full truncate text-[5.5px] text-white/74">
                  {track?.artist || ''}
                </span>
              </span>

              {/* Center spindle hole */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 h-[11%] w-[11%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/40 bg-[#0b0d10]/85"
              />
            </span>
          </span>
        </button>

        {/* Articulated metallic turntable tonearm (switches to warm brushed champagne-brass on walnut theme) */}
        <div
          aria-hidden="true"
          data-testid="vinyl-tonearm"
          data-engaged={isPlaying ? 'true' : 'false'}
          className="pointer-events-none absolute -right-[10%] top-[2%] z-30"
          style={{
            width: '28%',
            height: '76%',
            transformOrigin: '62% 14%',
            transform: isPlaying ? 'rotate(16deg)' : 'rotate(-10deg)',
            transition: 'transform 680ms var(--apple-spring)',
          }}
        >
          {/* Counterweight */}
          <div
            className={[
              'absolute left-[62%] -top-[4%] h-[11%] w-[20%] -translate-x-1/2 rounded-[3px] border shadow-md',
              isWalnut
                ? 'border-amber-200/45 bg-gradient-to-r from-[#6a451f] via-[#f4d7a8] to-[#7a5024]'
                : 'border-white/25 bg-gradient-to-r from-zinc-700 via-zinc-300/90 to-zinc-800',
            ].join(' ')}
          />

          {/* Tapered metallic arm wand */}
          <div
            className={[
              'absolute left-[62%] top-[14%] h-[62%] w-[3.5px] -translate-x-1/2 rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.65)]',
              isWalnut
                ? 'bg-gradient-to-b from-[#f4d7a8] via-[#c79455] to-[#6a451f]'
                : 'bg-gradient-to-b from-zinc-100 via-zinc-300 to-zinc-400',
            ].join(' ')}
          />

          {/* Precision gimbal pivot centered on transformOrigin (62%, 14%) */}
          <div
            className={[
              'absolute left-[62%] top-[14%] flex aspect-square h-[24%] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border shadow-[0_8px_18px_rgba(0,0,0,0.7)]',
              isWalnut
                ? 'border-amber-200/45 bg-gradient-to-br from-[#f4d7a8]/80 via-[#8d5f2c]/90 to-[#3c230f]'
                : 'border-white/30 bg-gradient-to-br from-zinc-300/60 via-zinc-700/80 to-zinc-950',
            ].join(' ')}
          >
            <div
              className={[
                'h-[46%] w-[46%] rounded-full border',
                isWalnut
                  ? 'border-amber-100/55 bg-gradient-to-b from-[#f4d7a8] to-[#6a451f]'
                  : 'border-white/35 bg-gradient-to-b from-zinc-200 to-zinc-700',
              ].join(' ')}
            />
          </div>

          {/* Angled cartridge headshell */}
          <div
            className={[
              'absolute left-[62%] top-[73%] h-[19%] w-[24%] -translate-x-1/2 origin-top rotate-[20deg] rounded-[4px] border shadow-[0_6px_14px_rgba(0,0,0,0.75)]',
              isWalnut
                ? 'border-amber-200/40 bg-gradient-to-b from-[#4c2e16] via-[#2a170a] to-[#120903]'
                : 'border-white/30 bg-gradient-to-b from-zinc-800 via-zinc-900 to-black',
            ].join(' ')}
          >
            <div
              className={[
                'mx-auto mt-[54%] h-[20%] w-[42%] rounded-full',
                isWalnut ? 'bg-[#f4d7a8]/90' : 'bg-white/85',
              ].join(' ')}
            />
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
