import { COLOR_BUCKETS } from '../../lib/colorPalette';
import type { ColorBucketId } from '../../types/music';

interface ColorPaletteBarProps {
  activeColor: ColorBucketId;
  onSelectColor: (color: ColorBucketId) => void;
}

export function ColorPaletteBar({
  activeColor,
  onSelectColor,
}: ColorPaletteBarProps) {
  return (
    <div
      role="group"
      aria-label="色盘筛选"
      className="no-scrollbar pointer-events-auto flex max-w-[92vw] items-center gap-1.5 overflow-x-auto px-2 py-0.5"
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
              'apple-glass-chip flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium tracking-wide whitespace-nowrap',
              isActive
                ? 'border-white/35 bg-white/18 text-white shadow-[0_0_18px_-4px_var(--swatch-glow)]'
                : 'text-white/70 hover:text-white/95',
            ].join(' ')}
            style={
              isActive
                ? ({
                    '--swatch-glow': bucket.glow,
                    background:
                      'linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.10) 100%)',
                  } as React.CSSProperties)
                : undefined
            }
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-full ring-1 ring-white/25"
              style={{
                background: bucket.swatch,
                boxShadow: isActive ? `0 0 10px ${bucket.glow}` : undefined,
              }}
            />
            <span>{bucket.label}</span>
          </button>
        );
      })}
    </div>
  );
}
