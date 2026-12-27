import { ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface StartupSplashOverlayProps {
  open: boolean;
  onEnter: () => void;
}

/**
 * Fullscreen lossless 4K startup animation overlay (#000000 canvas) with an
 * Apple Liquid Glass "点击进入" CTA positioned cleanly above the "SharkWave"
 * wordmark inside the exact 16:9 video coordinate frame across all screen ratios.
 */
export function StartupSplashOverlay({ open, onEnter }: StartupSplashOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const enterBtnRef = useRef<HTMLButtonElement | null>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const exitingRef = useRef(false);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  const [buttonVisible, setButtonVisible] = useState(false);
  const [exiting, setExiting] = useState(false);

  const handleEnter = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setExiting(true);
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
    }
    dismissTimerRef.current = window.setTimeout(() => {
      dismissTimerRef.current = null;
      onEnterRef.current();
    }, 440);
  }, []);

  useEffect(() => {
    if (!open) {
      exitingRef.current = false;
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      return;
    }

    exitingRef.current = false;
    setExiting(false);
    setButtonVisible(false);

    // Reveal CTA smoothly in sync with the "SharkWave" wordmark fade-in (~2.25s),
    // with a 2.6s fallback timer so entry is always reachable even if autoplay stalls.
    const revealTimer = window.setTimeout(() => {
      setButtonVisible(true);
    }, 2600);

    const video = videoRef.current;
    if (video && typeof video.play === 'function') {
      void Promise.resolve(video.play()).catch(() => {
        setButtonVisible(true);
      });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleEnter();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(revealTimer);
      window.removeEventListener('keydown', onKeyDown);
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    };
  }, [handleEnter, open]);

  useEffect(() => {
    if (open && buttonVisible && !exiting) {
      enterBtnRef.current?.focus({ preventScroll: true });
    }
  }, [buttonVisible, exiting, open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SharkWave 开屏动画"
      data-testid="startup-splash-overlay"
      className={[
        'fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-black select-none transition-all duration-450 ease-[cubic-bezier(0.22,1,0.36,1)]',
        exiting ? 'pointer-events-none opacity-0 scale-[1.03]' : 'opacity-100 scale-100',
      ].join(' ')}
    >
      {/* Exact 16:9 lossless coordinate stage so video is never cropped and CTA stays locked above "SharkWave" */}
      <div
        className="relative overflow-hidden bg-black"
        style={{
          width: 'min(100vw, calc(100vh * 16 / 9))',
          height: 'min(100vh, calc(100vw * 9 / 16))',
        }}
      >
        <video
          ref={videoRef}
          data-testid="startup-splash-video"
          src="./assets/sharkwave-startup-4k.mp4"
          autoPlay
          muted
          playsInline
          preload="auto"
          onTimeUpdate={(e) => {
            if (!buttonVisible && e.currentTarget.currentTime >= 2.25) {
              setButtonVisible(true);
            }
          }}
          onEnded={() => setButtonVisible(true)}
          onError={() => setButtonVisible(true)}
          className="h-full w-full object-contain"
        />

        {/* Refined copper-tinted Apple Liquid Glass CTA center-anchored cleanly above the "SharkWave" wordmark */}
        <div
          className="pointer-events-none absolute inset-x-0 flex -translate-y-1/2 justify-center"
          style={{ top: '75.5%' }}
        >
          <button
            ref={enterBtnRef}
            type="button"
            disabled={!buttonVisible}
            data-testid="startup-enter-btn"
            onClick={handleEnter}
            className={[
              'startup-enter-pill inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1 text-[11px] font-medium tracking-[0.22em] text-[#f5e3d3]/95 transition-all duration-600 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.04] active:scale-[0.96] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#e2b38a]/70 sm:px-5 sm:py-1.5 sm:text-[12.5px]',
              buttonVisible
                ? 'pointer-events-auto translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-2 opacity-0',
            ].join(' ')}
          >
            <span className="pl-1">点击进入</span>
            <ChevronRight className="h-3.5 w-3.5 text-[#e2b38a]/85" strokeWidth={1.9} />
          </button>
        </div>
      </div>
    </div>
  );
}
