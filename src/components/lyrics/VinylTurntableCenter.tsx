import { Disc3, Loader2, Play, Star } from 'lucide-react';
import { formatTime } from '../../lib/platformMeta';
import { useState } from 'react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { useDecodedArtwork } from '../../lib/useDecodedArtwork';
import type { StagePlayerTheme, Track } from '../../types/music';

interface VinylTurntableCenterProps {
  track: Track | null;
  sleeveArtwork?: string;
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
  sleeveArtwork,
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
  const coverSrc = useDecodedArtwork(track?.artwork || albumTracks[0]?.artwork, true);
  // The origin image is already on screen. Keep it fully opaque until the
  // decoded track image beneath it is present and the crossfade is complete.
  const [origin, setOrigin] = useState(() => getOptimizedArtworkUrl(sleeveArtwork, 500));
  const [paintedSrc, setPaintedSrc] = useState('');
  const totalSec = albumTracks.reduce((sum, t) => sum + (Number.isFinite(t.duration) ? t.duration : 0), 0);

  return (
    <div
      data-testid="vinyl-turntable-center"
      data-player-theme={playerTheme}
      data-vinyl-mode={vinylMode ? 'true' : 'false'}
      onClick={(e) => e.stopPropagation()}
      className="relative flex items-center justify-center select-none"
      style={{
        // Sleeve stays centered when vinylMode=false; shifts cleanly left when disc glides out
        transform: vinylMode ? 'translate3d(-22%, 0, 0)' : 'translate3d(0, 0, 0) scale(1.04)',
        transition: 'transform 620ms var(--apple-spring-snappy)',
        willChange: 'transform',
      }}
    >
      {/* Left Square Sleeve / Frosted Album Tracklist (Fig 3 <-> Fig 4) */}
      <div
        data-sleeve-face=""
        className="relative z-20 shrink-0"
        style={{
          width: 'clamp(160px, 50vh, 268px)',
          height: 'clamp(160px, 50vh, 268px)',
        }}
      >
        {showTracklist ? (
          <div
            data-testid="vinyl-sleeve-tracklist"
            className={[
              'modal-pop-in flex h-full w-full flex-col overflow-hidden rounded-[8px] border p-3 text-left shadow-[0_26px_64px_-12px_rgba(0,0,0,0.72)] backdrop-blur-2xl',
              isWalnut
                ? 'border-amber-200/24 bg-[#261209]/78'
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
              'group relative h-full w-full cursor-pointer overflow-hidden rounded-[6px] border shadow-[0_26px_64px_-12px_rgba(0,0,0,0.82)] transition-transform duration-300 ease-[var(--apple-spring-snappy)] hover:scale-[1.018] active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60',
              isWalnut ? 'border-amber-200/30' : 'border-white/16',
            ].join(' ')}
            style={{
              backgroundColor: `rgb(${Math.max(18, Math.round(r * 0.35))}, ${Math.max(18, Math.round(g * 0.35))}, ${Math.max(22, Math.round(b * 0.38))})`,
            }}
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                onLoad={origin ? async event => {
                  // The preload cache can outlive the WebView's decoded image.
                  // Wait for this visible element, including a possible HD upgrade.
                  const image = event.currentTarget;
                  try {
                    await image.decode?.();
                  } catch {
                    return;
                  }
                  // Keep the sleeve intact while WebView is still moving its tiles.
                  // A thumbnail can upgrade to HD during the same flight.
                  const table = image.closest('[data-vinyl-mode]');
                  const flight = table?.getAnimations?.() ?? [];
                  await Promise.allSettled(flight.map(animation => animation.finished));
                  if (image.isConnected && image.naturalWidth && image.getAttribute('src') === coverSrc) {
                    setPaintedSrc(coverSrc);
                  }
                } : undefined}
                alt={track?.title || albumTitle}
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-white/38">
                <Disc3 className="h-14 w-14" strokeWidth={1.2} />
              </span>
            )}
            {origin && (
              <img
                src={origin}
                alt=""
                draggable={false}
                className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${paintedSrc && paintedSrc === coverSrc ? 'sleeve-handoff' : ''}`}
                onAnimationEnd={() => setOrigin('')}
              />
            )}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_rgba(255,255,255,0.26)]"
            />
          </button>
        )}
      </div>

      {/* Right Half-Tucked Vinyl / Rotating Walnut Disc + Tonearm (smooth retract & fade when switching to pure cover) */}
      <div
        data-platter-slide=""
        aria-hidden={!vinylMode}
        className="absolute top-1/2 left-[56%] z-10 flex shrink-0 items-center"
        style={{
          width: 'clamp(162px, 50vh, 272px)',
          height: 'clamp(154px, 48vh, 260px)',
          opacity: vinylMode ? 1 : 0,
          pointerEvents: vinylMode ? 'auto' : 'none',
          transform: vinylMode
            ? 'translate3d(0, -50%, 0) scale(1)'
            : 'translate3d(-38%, -50%, 0) scale(0.86)',
          transition: vinylMode
            ? 'transform 640ms var(--apple-spring-bouncy), opacity 360ms var(--apple-spring)'
            : 'transform 460ms cubic-bezier(0.32, 0, 0.67, 0), opacity 300ms ease-out',
          willChange: 'transform, opacity',
        }}
      >
        <button
          type="button"
          tabIndex={vinylMode ? 0 : -1}
          aria-hidden={!vinylMode}
          data-testid="acrylic-vinyl-platter"
          data-visible={vinylMode ? 'true' : 'false'}
          data-disc-material={isWalnut ? 'walnut' : 'vinyl'}
          aria-label={isPlaying ? '暂停播放' : '继续播放'}
          onClick={onTogglePlay}
          className={[
            'relative h-full aspect-square cursor-pointer overflow-hidden rounded-full transition-transform duration-200 active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60',
            isWalnut ? 'vinyl-walnut-disc' : '',
          ].join(' ')}
          style={
            isWalnut
              ? undefined
              : {
                  // Pure layered radial gradients (no backdrop-filter) so Android Skia never clips the sleeve
                  background: `
                    radial-gradient(circle at 50% 50%,
                      rgba(${brightR}, ${brightG}, ${brightB}, 0.34) 0%,
                      rgba(${r}, ${g}, ${b}, 0.42) 36%,
                      rgba(${brightR}, ${brightG}, ${brightB}, 0.54) 68%,
                      rgba(${r}, ${g}, ${b}, 0.68) 94%,
                      rgba(255, 255, 255, 0.42) 98.5%,
                      rgba(0, 0, 0, 0.58) 100%
                    ),
                    repeating-radial-gradient(circle at 50% 50%,
                      rgba(255, 255, 255, 0.09) 0px,
                      rgba(255, 255, 255, 0.09) 1px,
                      rgba(0, 0, 0, 0.12) 1.5px,
                      rgba(0, 0, 0, 0.12) 3.2px
                    )
                  `,
                  boxShadow:
                    'inset 0 0 0 1px rgba(255,255,255,0.34), inset 0 0 24px rgba(255,255,255,0.12), 0 22px 48px -12px rgba(0,0,0,0.72)',
                }
          }
        >
          {/* Rotating colored vinyl or walnut wood-grain disc + center record label */}
          <span
            className={[
              'vinyl-disc-rotor absolute inset-0 flex items-center justify-center rounded-full',
              isWalnut ? 'vinyl-walnut-grain' : '',
            ].join(' ')}
            style={{ animationPlayState: isPlaying && vinylMode ? 'running' : 'paused' }}
          >
            {/* Diagonal glossy specular light cones */}
            <span
              aria-hidden="true"
              className="vinyl-rotating-gloss pointer-events-none absolute inset-[2%] rounded-full"
              style={{
                background: isWalnut
                  ? 'conic-gradient(from 18deg, transparent 0deg, rgba(255,222,182,0.22) 28deg, transparent 68deg, transparent 182deg, rgba(255,212,164,0.18) 216deg, transparent 260deg, transparent 360deg)'
                  : 'conic-gradient(from 18deg, transparent 0deg, rgba(255,255,255,0.28) 28deg, transparent 64deg, transparent 182deg, rgba(255,255,255,0.24) 216deg, transparent 256deg, transparent 360deg)',
              }}
            />

            {/* Outer & mid concentric groove accent rings */}
            <span
              aria-hidden="true"
              className={[
                'pointer-events-none absolute inset-[12%] rounded-full border',
                isWalnut ? 'border-amber-100/20' : 'border-white/15',
              ].join(' ')}
            />
            <span
              aria-hidden="true"
              className={[
                'pointer-events-none absolute inset-[24%] rounded-full border',
                isWalnut ? 'border-amber-100/16' : 'border-white/12',
              ].join(' ')}
            />

            {/* Tinted center paper / brushed brass-walnut record label */}
            <span
              className={[
                'relative flex h-[40%] w-[40%] items-center justify-center rounded-full border text-center shadow-[0_4px_14px_rgba(0,0,0,0.42)]',
                isWalnut ? 'border-amber-200/50' : 'border-white/30',
              ].join(' ')}
              style={{
                background: isWalnut
                  ? 'radial-gradient(circle, #5e3418 0%, #3a1d0d 62%, #241106 100%)'
                  : `radial-gradient(circle, rgba(${r}, ${g}, ${b}, 0.88) 0%, rgba(${Math.round(r * 0.65)}, ${Math.round(g * 0.65)}, ${Math.round(b * 0.65)}, 0.94) 100%)`,
              }}
            >
              <span
                className={[
                  'absolute inset-x-1 top-[17%] truncate text-[5px] leading-none tracking-[0.14em] uppercase',
                  isWalnut ? 'text-amber-200/82' : 'text-white/78',
                ].join(' ')}
              >
                SIDE A · 33⅓
              </span>

              <span className="absolute inset-x-2 bottom-[13%] flex flex-col items-center leading-tight">
                <span
                  className={[
                    'max-w-full truncate text-[7.5px] font-semibold',
                    isWalnut ? 'text-amber-50/95' : 'text-white/95',
                  ].join(' ')}
                >
                  {track?.title || albumTitle || 'SharkWave'}
                </span>
                <span
                  className={[
                    'max-w-full truncate text-[5.5px]',
                    isWalnut ? 'text-amber-200/74' : 'text-white/74',
                  ].join(' ')}
                >
                  {track?.artist || ''}
                </span>
              </span>

              {/* Center spindle hole */}
              <span
                aria-hidden="true"
                className={[
                  'pointer-events-none absolute left-1/2 top-1/2 h-[11%] w-[11%] -translate-x-1/2 -translate-y-1/2 rounded-full border bg-[#0b0d10]/90',
                  isWalnut ? 'border-amber-200/55' : 'border-white/40',
                ].join(' ')}
              />
            </span>
          </span>
        </button>

        {/* Articulated metallic turntable tonearm (switches to warm brushed champagne-brass on walnut theme) */}
        <div
          aria-hidden="true"
          data-tonearm=""
          data-testid="vinyl-tonearm"
          data-engaged={isPlaying && vinylMode ? 'true' : 'false'}
          className="pointer-events-none absolute -right-[10%] top-[2%] z-30"
          style={{
            width: '28%',
            height: '76%',
            transformOrigin: '62% 14%',
            transform: isPlaying && vinylMode ? 'rotate(16deg)' : 'rotate(-10deg)',
            transition: 'transform 680ms var(--apple-spring-snappy)',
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
    </div>
  );
}
