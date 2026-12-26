import { Disc3 } from 'lucide-react';

interface AcrylicVinylDiscProps {
  artwork: string;
  title: string;
  artist: string;
  dominantColor: string;
  isPlaying: boolean;
  vinylMode: boolean;
  onTogglePlay: () => void;
}

export function AcrylicVinylDisc({
  artwork,
  title,
  artist,
  dominantColor,
  isPlaying,
  vinylMode,
  onTogglePlay,
}: AcrylicVinylDiscProps) {
  if (!vinylMode) {
    return (
      <div className="relative flex items-center justify-center">
        {/* Ambient cover-tinted back-glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-8 rounded-full opacity-45 blur-3xl transition-opacity duration-500"
          style={{
            background: `radial-gradient(circle, ${dominantColor || '#4a3d34'} 0%, transparent 70%)`,
            opacity: isPlaying ? 0.56 : 0.28,
          }}
        />
        <button
          type="button"
          data-testid="pure-cover-art"
          aria-label={isPlaying ? '暂停播放' : '继续播放'}
          onClick={onTogglePlay}
          className="group relative overflow-hidden rounded-[22px] border border-white/18 bg-[#121318] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.82)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60"
          style={{
            width: 'var(--acrylic-disc-size)',
            height: 'var(--acrylic-disc-size)',
            transform: isPlaying ? 'scale(1)' : 'scale(0.93)',
            transition: 'transform 520ms var(--apple-spring), box-shadow 520ms var(--apple-spring)',
          }}
        >
          {artwork ? (
            <img
              src={artwork}
              alt={`${title} - ${artist}`}
              draggable={false}
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-white/10 to-white/[0.02] text-white/55">
              <Disc3 className="h-12 w-12" strokeWidth={1.2} />
              <span className="max-w-[75%] truncate text-[12px]">{title || 'VinylStage'}</span>
            </span>
          )}
          {/* Delicate glass top specular edge */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[22px] bg-gradient-to-b from-white/18 via-transparent to-black/20"
          />
        </button>
      </div>
    );
  }

  return (
    <div
      className="relative flex items-center justify-center select-none"
      style={{
        width: 'calc(var(--acrylic-disc-size) * 1.12)',
        height: 'var(--acrylic-disc-size)',
      }}
    >
      {/* Subtle album-tinted radial under-glow beneath crystal platter */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl transition-opacity duration-500"
        style={{
          width: 'calc(var(--acrylic-disc-size) * 1.1)',
          height: 'calc(var(--acrylic-disc-size) * 1.1)',
          background: `radial-gradient(circle, ${dominantColor || '#6b7280'} 0%, rgba(255,255,255,0.06) 44%, transparent 72%)`,
          opacity: isPlaying ? 0.5 : 0.28,
        }}
      />

      {/* Interactive crystal-acrylic transparent vinyl platter */}
      <button
        type="button"
        data-testid="acrylic-vinyl-platter"
        aria-label={isPlaying ? '暂停播放' : '继续播放'}
        onClick={onTogglePlay}
        className="acrylic-platter-surface relative -translate-x-2 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60"
        style={{
          width: 'var(--acrylic-disc-size)',
          height: 'var(--acrylic-disc-size)',
        }}
      >
        {/* Subtle prism / optical caustic rim */}
        <span
          aria-hidden="true"
          className="acrylic-prism-rim pointer-events-none absolute inset-0 rounded-full opacity-90"
        />

        {/* Rotating groove shimmer + center album artwork label */}
        <span
          className="vinyl-disc-rotor absolute inset-0 flex items-center justify-center rounded-full"
          style={{
            animationPlayState: isPlaying ? 'running' : 'paused',
          }}
        >
          {/* Rotating specular reflection arcs */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[2%] rounded-full"
            style={{
              background:
                'conic-gradient(from 0deg, transparent 0deg, rgba(255,255,255,0.16) 24deg, transparent 62deg, transparent 178deg, rgba(255,255,255,0.14) 208deg, transparent 248deg, transparent 360deg)',
            }}
          />

          {/* Inner acrylic ring bezel */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-[48%] w-[48%] rounded-full border border-white/24 bg-white/[0.04] shadow-[inset_0_1px_1px_rgba(255,255,255,0.34)]"
          />

          {/* Center circular album artwork label */}
          <span className="relative h-[43%] w-[43%] overflow-hidden rounded-full border border-white/30 bg-[#121318] shadow-[0_6px_18px_rgba(0,0,0,0.6)]">
            {artwork ? (
              <img
                src={artwork}
                alt={`${title} - ${artist}`}
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-white/50">
                <Disc3 className="h-8 w-8" strokeWidth={1.3} />
              </span>
            )}
          </span>

          {/* Metallic brushed spindle cap & hole */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-[7.5%] w-[7.5%] rounded-full border border-white/55 bg-gradient-to-br from-white/75 via-slate-300/60 to-slate-700/80 shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
          >
            <span className="absolute left-1/2 top-1/2 h-[42%] w-[42%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#09090c] shadow-[inset_0_1px_2px_rgba(0,0,0,0.9)]" />
          </span>
        </span>
      </button>

      {/* Articulated brushed-titanium & glass tonearm (all parts centered on pivot x=62%, y=14%) */}
      <div
        aria-hidden="true"
        data-testid="vinyl-tonearm"
        data-engaged={isPlaying ? 'true' : 'false'}
        className="pointer-events-none absolute right-[2%] top-[5%] z-20"
        style={{
          width: '26%',
          height: '72%',
          transformOrigin: '62% 14%',
          transform: isPlaying ? 'rotate(19deg)' : 'rotate(-6deg)',
          transition: 'transform 680ms var(--apple-spring)',
        }}
      >
        {/* Counterweight */}
        <div
          className="absolute left-[62%] -top-[4%] h-[11%] w-[16%] -translate-x-1/2 rounded-[3px] border border-white/25 bg-gradient-to-r from-slate-600 via-slate-200/80 to-slate-700 shadow-md"
        />

        {/* Tapered brushed titanium wand */}
        <div
          className="absolute left-[62%] top-[14%] h-[62%] w-[3.5px] -translate-x-1/2 rounded-full bg-gradient-to-b from-slate-100/90 via-slate-300/75 to-white/60 shadow-[0_2px_8px_rgba(0,0,0,0.65)]"
        />

        {/* Gimbal pivot mount centered exactly on transformOrigin (62%, 14%) */}
        <div
          className="absolute left-[62%] top-[14%] flex h-[24%] aspect-square -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-gradient-to-br from-white/45 via-slate-300/20 to-slate-900/80 shadow-[0_8px_18px_rgba(0,0,0,0.65)] backdrop-blur-md"
        >
          <div className="h-[46%] w-[46%] rounded-full border border-white/40 bg-gradient-to-b from-slate-200/80 to-slate-700/90" />
        </div>

        {/* Angled crystal headshell & stylus cartridge */}
        <div
          className="absolute left-[62%] top-[73%] h-[18%] w-[20%] -translate-x-1/2 origin-top rotate-[18deg] rounded-[4px] border border-white/40 bg-gradient-to-b from-white/45 via-white/18 to-slate-900/70 shadow-[0_6px_14px_rgba(0,0,0,0.65)] backdrop-blur-md"
        >
          <div className="mx-auto mt-[56%] h-[22%] w-[42%] rounded-full bg-white/85 shadow-[0_0_8px_rgba(255,255,255,0.65)]" />
        </div>
      </div>
    </div>
  );
}
