import { ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import {
  CELESTIAL_STARDUST_DOTS,
  DISC_RY_PCT,
  DISC_CY_PCT,
  DISC_CUT_LEFT_PCT,
  DISC_MASK_RX_PCT,
  DISC_MASK_RY_PCT,
  DISC_VIDEO_ASPECT_Y,
  DISC_CIRCLE_RX_PCT,
  paintHalfVinylRotor,
} from '../../lib/splashRotorPainter';

interface StartupSplashOverlayProps {
  open: boolean;
  onEnter: () => void;
}

// Pure #000000 1x1 GIF prevents Android WebView's default grey play-button poster before frame 0 decodes
const BLACK_POSTER_DATA_URI =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAAAAACwAAAAAAQABAAACAkQBADs=';

/**
 * Fullscreen lossless 4K startup animation overlay (#000000 canvas) with:
 * - Zero play-button flash before frame 0 decodes
 * - Two brief accents follow the leading edges of the copper strokes
 * - Single-sawtooth half-circle copper vinyl rotor spinning until user clicks "点击进入"
 * - Subtle outer-orbiting celestial stardust particles that never obscure the centerpiece
 */
export function StartupSplashOverlay({ open, onEnter }: StartupSplashOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rotorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const enterBtnRef = useRef<HTMLButtonElement | null>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const exitingRef = useRef(false);
  const rotorPaintedRef = useRef(false);
  const rotorSampledFromVideoRef = useRef(false);
  const nextAccentRef = useRef(0);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  const [videoReady, setVideoReady] = useState(false);
  const [rotorActive, setRotorActive] = useState(false);
  const [buttonVisible, setButtonVisible] = useState(false);
  const [exiting, setExiting] = useState(false);

  const activateRotorAndCta = useCallback(() => {
    const video = videoRef.current;
    const canSampleVideoNow = Boolean(
      video &&
        video.videoWidth >= 320 &&
        video.videoHeight >= 180 &&
        (video.currentTime >= 2.0 || video.ended),
    );
    if (!rotorPaintedRef.current || (canSampleVideoNow && !rotorSampledFromVideoRef.current)) {
      const sampled = paintHalfVinylRotor(rotorCanvasRef.current, video);
      rotorPaintedRef.current = true;
      if (sampled) {
        rotorSampledFromVideoRef.current = true;
      }
    }
    setRotorActive(true);
    setButtonVisible(true);
  }, []);

  // Frames 5 and 13 of the 30 fps intro. Skip missed cues instead of buzzing after a seek/stall.
  const syncAccents = useCallback((time: number) => {
    if (exitingRef.current || document.hidden) return;
    const cues = [5 / 30, 13 / 30];
    while (nextAccentRef.current < cues.length && time >= cues[nextAccentRef.current]) {
      const index = nextAccentRef.current++;
      if (time - cues[index] < 0.12) audioEngine.playStartupHaptics(index === 0 ? 'first' : 'second');
    }
  }, []);

  const handleEnter = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setExiting(true);
    audioEngine.cancelStartupHaptics();
    audioEngine.hapticTick();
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
      rotorPaintedRef.current = false;
      rotorSampledFromVideoRef.current = false;
      nextAccentRef.current = 0;
      audioEngine.cancelStartupHaptics();
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      return;
    }

    exitingRef.current = false;
    rotorPaintedRef.current = false;
    rotorSampledFromVideoRef.current = false;
    nextAccentRef.current = 0;
    setExiting(false);
    setVideoReady(false);
    setRotorActive(false);
    setButtonVisible(false);

    const video = videoRef.current;
    let frameId: number | undefined;
    if (video && typeof video.requestVideoFrameCallback === 'function') {
      const followFrame: VideoFrameRequestCallback = (_, frame) => {
        syncAccents(frame.mediaTime);
        if (!exitingRef.current && nextAccentRef.current < 2) {
          frameId = video.requestVideoFrameCallback(followFrame);
        }
      };
      frameId = video.requestVideoFrameCallback(followFrame);
    }
    // Keep the entry button available on slow decoders without painting a second disc
    // on top of a partially expanded video frame.
    const revealTimer = window.setTimeout(() => {
      setVideoReady(true);
      setButtonVisible(true);
      if (!video || video.ended || video.error || video.currentTime >= 2.18) activateRotorAndCta();
    }, 2600);

    if (video && typeof video.play === 'function') {
      void Promise.resolve(video.play()).catch(() => {
        setVideoReady(true);
        activateRotorAndCta();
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
      if (frameId !== undefined) video?.cancelVideoFrameCallback(frameId);
      window.clearTimeout(revealTimer);
      window.removeEventListener('keydown', onKeyDown);
      audioEngine.cancelStartupHaptics();
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    };
  }, [activateRotorAndCta, handleEnter, open, syncAccents]);

  useEffect(() => {
    if (open && buttonVisible && !exiting) {
      enterBtnRef.current?.focus({ preventScroll: true });
    }
  }, [buttonVisible, exiting, open]);

  if (!open) return null;

  const clipRemainW = 100 - DISC_CUT_LEFT_PCT; // 47.417%
  const rotorWidthInClipPct = ((DISC_CIRCLE_RX_PCT * 2) / clipRemainW) * 100;
  const maskWidthInClipPct = ((DISC_MASK_RX_PCT * DISC_VIDEO_ASPECT_Y * 2) / clipRemainW) * 100;

  const orbitRings = [
    {
      key: 'a' as const,
      sizePct: 48,
      className: 'startup-stardust-orbit-a',
      dots: CELESTIAL_STARDUST_DOTS.filter((d) => d.ring === 'a'),
    },
    {
      key: 'b' as const,
      sizePct: 58,
      className: 'startup-stardust-orbit-b',
      dots: CELESTIAL_STARDUST_DOTS.filter((d) => d.ring === 'b'),
    },
    {
      key: 'c' as const,
      sizePct: 68,
      className: 'startup-stardust-orbit-c',
      dots: CELESTIAL_STARDUST_DOTS.filter((d) => d.ring === 'c'),
    },
  ];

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
      {/* Exact 16:9 lossless coordinate stage so video is never cropped and overlays align pixel-for-pixel */}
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
          poster={BLACK_POSTER_DATA_URI}
          autoPlay
          // Correct the encoded ellipse about the seam before the first frame.
          style={{ transformOrigin: `${DISC_CUT_LEFT_PCT}% 50%`, transform: `scaleX(${DISC_VIDEO_ASPECT_Y})` }}
          muted
          playsInline
          preload="auto"
          onPlaying={() => {
            setVideoReady(true);
          }}
          onLoadedData={() => setVideoReady(true)}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            if (t > 0.01) {
              if (!videoReady) {
                setVideoReady(true);
              }
              if (typeof e.currentTarget.requestVideoFrameCallback !== 'function') syncAccents(t);
            }
            if (t >= 2.18) {
              activateRotorAndCta();
            }
          }}
          onEnded={() => {
            setVideoReady(true);
            activateRotorAndCta();
          }}
          onError={() => {
            setVideoReady(true);
            activateRotorAndCta();
          }}
          className={[
            'startup-video-clean h-full w-full object-contain transition-opacity duration-200',
            videoReady ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
        />

        {/* Multi-tier celestial stardust orbital halo (never overlaps central vinyl or bottom wordmark) */}
        <div
          aria-hidden="true"
          data-testid="startup-celestial-field"
          className={[
            'pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-700',
            videoReady ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
        >
          {orbitRings.map((ring) => (
            <div
              key={ring.key}
              className="absolute"
              style={{
                left: '50%',
                top: `${DISC_CY_PCT}%`,
                width: `${ring.sizePct}%`,
                aspectRatio: '1 / 1',
                transform: 'translate(-50%, -50%)',
              }}
            >
              <div className={`${ring.className} absolute inset-0`}>
                {ring.dots.map((dot) => {
                  const rad = (dot.angleDeg * Math.PI) / 180;
                  const leftPct = 50 + Math.cos(rad) * dot.radiusPct;
                  const topPct = 50 + Math.sin(rad) * dot.radiusPct;
                  const bgColor =
                    dot.tone === 'starlight'
                      ? dot.tier === 'bright'
                        ? 'rgba(255, 248, 238, 0.98)'
                        : 'rgba(255, 240, 224, 0.9)'
                      : dot.tier === 'bright'
                        ? 'rgba(244, 196, 152, 0.96)'
                        : 'rgba(222, 172, 130, 0.86)';
                  const shadow =
                    dot.tier === 'bright'
                      ? dot.tone === 'starlight'
                        ? '0 0 12px 2px rgba(255, 244, 226, 0.82), 0 0 4px rgba(255, 255, 255, 0.95)'
                        : '0 0 12px 2px rgba(236, 174, 122, 0.78), 0 0 4px rgba(255, 224, 192, 0.9)'
                      : dot.tier === 'medium'
                        ? '0 0 7px rgba(240, 196, 158, 0.58)'
                        : '0 0 4px rgba(226, 179, 138, 0.38)';
                  return (
                    <span
                      key={dot.id}
                      data-testid="startup-stardust-dot"
                      data-star-tier={dot.tier}
                      className={[
                        'startup-stardust-dot',
                        dot.tier === 'bright' ? 'startup-star-twinkle' : '',
                      ].join(' ')}
                      style={{
                        left: `${leftPct.toFixed(2)}%`,
                        top: `${topPct.toFixed(2)}%`,
                        width: `${dot.sizePx}px`,
                        height: `${dot.sizePx}px`,
                        opacity: dot.opacity,
                        backgroundColor: bgColor,
                        boxShadow: shadow,
                        animationDelay:
                          dot.tier === 'bright' ? `${dot.twinkleDelaySec}s` : undefined,
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Right half-plane clip + black rim occlusion + rotating single-sawtooth copper vinyl */}
        <div
          aria-hidden="true"
          data-testid="startup-half-vinyl-clip"
          className={[
            'pointer-events-none absolute top-0 bottom-0 right-0 overflow-hidden transition-opacity duration-400',
            rotorActive ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
          style={{ left: `${DISC_CUT_LEFT_PCT}%` }}
        >
          {/* Black backing mask prevents static 4K outer crescent from peeking behind the rotor */}
          <div
            className="absolute rounded-full bg-black"
            style={{
              left: '0%',
              top: `${DISC_CY_PCT}%`,
              width: `${maskWidthInClipPct.toFixed(3)}%`,
              height: `${(DISC_MASK_RY_PCT * 2).toFixed(3)}%`,
              transform: 'translate(-50%, -50%)',
            }}
          />
          <div
            data-testid="startup-vinyl-rotor-frame"
            className="absolute overflow-hidden rounded-full bg-black"
            style={{
              left: '0%',
              top: `${DISC_CY_PCT}%`,
              width: `${rotorWidthInClipPct.toFixed(3)}%`,
              height: `${(DISC_RY_PCT * 2).toFixed(3)}%`,
              isolation: 'isolate',
              transform: 'translate(-50%, -50%)',
            }}
          >
            <canvas
              ref={rotorCanvasRef}
              data-testid="startup-vinyl-rotor"
              className="startup-vinyl-spin h-full w-full rounded-full"
              style={{ animationPlayState: rotorActive ? 'running' : 'paused' }}
            />
            {/* Stationary zero-chroma-shift studio lighting:
                1. Neutral achromatic multiply layer carves smooth light/shadow without shifting copper hue
                2. Subtle cool-champagne color-dodge layer adds specular glint while keeping #000000 sawtooth pure black */}
            <div
              aria-hidden="true"
              data-testid="startup-vinyl-fixed-shadow"
              className="pointer-events-none absolute inset-0 rounded-full"
              style={{
                mixBlendMode: 'multiply',
                background:
                  'conic-gradient(from -32deg at 50% 50%, #ffffff 0deg, #efefef 28deg, #bcbcbc 76deg, #d8d8d8 122deg, #fafafa 174deg, #ececec 210deg, #bdbdbd 260deg, #dcdcdc 312deg, #ffffff 360deg)',
                maskImage:
                  'radial-gradient(circle, transparent 28.5%, black 30%, black 98%, transparent 100%)',
                WebkitMaskImage:
                  'radial-gradient(circle, transparent 28.5%, black 30%, black 98%, transparent 100%)',
              }}
            />
            <div
              aria-hidden="true"
              data-testid="startup-vinyl-fixed-sheen"
              className="pointer-events-none absolute inset-0 rounded-full"
              style={{
                mixBlendMode: 'color-dodge',
                background:
                  'conic-gradient(from -32deg at 50% 50%, rgba(255,248,242,0.26) 0deg, rgba(255,248,242,0.08) 26deg, rgba(0,0,0,0) 68deg, rgba(0,0,0,0) 130deg, rgba(255,246,238,0.2) 174deg, rgba(255,246,238,0.05) 204deg, rgba(0,0,0,0) 246deg, rgba(0,0,0,0) 318deg, rgba(255,248,242,0.26) 360deg)',
                maskImage:
                  'radial-gradient(circle, transparent 28.5%, black 30%, black 98%, transparent 100%)',
                WebkitMaskImage:
                  'radial-gradient(circle, transparent 28.5%, black 30%, black 98%, transparent 100%)',
              }}
            />
          </div>
        </div>

        {/* Copper-tinted Apple Liquid Glass CTA center-anchored right above the "SharkWave" wordmark */}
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
