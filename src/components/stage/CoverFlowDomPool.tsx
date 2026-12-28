import { memo } from 'react';

export const UPPER_POOL_SIZE = 19;
export const REFLECT_POOL_SIZE = 7;

interface CoverFlowDomPoolProps {
  upperSlotRefs: React.MutableRefObject<Array<HTMLImageElement | null>>;
  reflectSlotRefs: React.MutableRefObject<Array<HTMLImageElement | null>>;
  onSlotClick: (slotIndex: number) => void;
  onSlotKeyDown: (slotIndex: number, e: React.KeyboardEvent<HTMLImageElement>) => void;
}

const UPPER_INDICES = Array.from({ length: UPPER_POOL_SIZE }, (_, i) => i);
const REFLECT_INDICES = Array.from({ length: REFLECT_POOL_SIZE }, (_, i) => i);

/**
 * Permanent zero-FBO single-leaf <img> pool for 3D CoverFlow and its obsidian floor reflection.
 * Locked via memo(() => true) so React never touches DOM nodes mid-swipe; all transforms,
 * visibility, z-index, and off-screen src assignments happen directly in requestAnimationFrame.
 */
export const CoverFlowDomPool = memo(
  function CoverFlowDomPool({
    upperSlotRefs,
    reflectSlotRefs,
    onSlotClick,
    onSlotKeyDown,
  }: CoverFlowDomPoolProps) {
    return (
      <>
        {/* Upper shelf cards: single leaf <img> elements (drawn_descendant_count == 1 -> zero offscreen FBO) */}
        <div className="relative h-full w-full">
          {UPPER_INDICES.map((slotIdx) => (
            <img
              key={slotIdx}
              ref={(node) => {
                upperSlotRefs.current[slotIdx] = node;
              }}
              data-pool-slot={slotIdx}
              src={undefined}
              alt=""
              draggable={false}
              decoding="async"
              loading="eager"
              onClick={() => onSlotClick(slotIdx)}
              onKeyDown={(e) => onSlotKeyDown(slotIdx, e)}
              className="absolute left-1/2 top-0 cursor-pointer rounded-[6px] border border-white/15 bg-[#101116] object-cover"
              style={{
                width: 'var(--card-size)',
                height: 'var(--card-size)',
                marginLeft: 'calc(var(--card-size) * -0.5)',
                opacity: 0,
                visibility: 'hidden',
                pointerEvents: 'none',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              }}
            />
          ))}
        </div>

        {/* Glossy obsidian mirror reflection strictly clipped above the bottom dock */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 overflow-hidden"
          style={{
            top: 'calc(100% + 2px)',
            height:
              'min(calc(var(--card-size) * 0.36), max(40px, calc(50vh - var(--card-size) * 0.5 - 64px)))',
            contain: 'layout style paint',
          }}
        >
          <div
            className="relative w-full"
            style={{
              height: 'var(--card-size)',
              transform: 'scaleY(-1) translateZ(0)',
              transformOrigin: 'center top',
              marginTop: 'var(--card-size)',
            }}
          >
            {REFLECT_INDICES.map((slotIdx) => (
              <img
                key={slotIdx}
                ref={(node) => {
                  reflectSlotRefs.current[slotIdx] = node;
                }}
                data-reflect-slot={slotIdx}
                src={undefined}
                alt=""
                draggable={false}
                decoding="async"
                loading="eager"
                className="absolute left-1/2 top-0 rounded-[6px] bg-[#101116] object-cover"
                style={{
                  width: 'var(--card-size)',
                  height: 'var(--card-size)',
                  marginLeft: 'calc(var(--card-size) * -0.5)',
                  opacity: 0,
                  visibility: 'hidden',
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                }}
              />
            ))}
          </div>
          <div className="coverflow-reflection-veil pointer-events-none absolute inset-0 z-[230]" />
        </div>
      </>
    );
  },
  () => true,
);
