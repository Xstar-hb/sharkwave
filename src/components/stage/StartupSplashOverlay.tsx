import { ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface StartupSplashOverlayProps {
  open: boolean;
  onEnter: () => void;
}

// Pure #000000 1x1 GIF prevents Android WebView's default grey play-button poster before frame 0 decodes
const BLACK_POSTER_DATA_URI =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAAAAACwAAAAAAQABAAACAkQBADs=';

// Sub-pixel calibrated half-vinyl geometry inside the 16:9 4K animation frame
const DISC_CUT_LEFT_PCT = 52.54;
const DISC_SAMPLE_INNER_PCT = 52.98;
const DISC_CY_PCT = 36.923;
const DISC_RX_PCT = 17.08;
const DISC_RY_PCT = 27.86;

/**
 * Samples the settled 4K frame's copper half-vinyl semicircle (symmetric 180-deg point wrap)
 * onto an offscreen circular canvas — or draws a faithful metallic copper fallback in tests/headless —
 * so the half-vinyl spins continuously until the user clicks "点击进入".
 */
function paintHalfVinylRotor(
  canvas: HTMLCanvasElement | null,
  video: HTMLVideoElement | null,
): boolean {
  if (!canvas) return false;
  const size = 720;
  if (canvas.width !== size) canvas.width = size;
  if (canvas.height !== size) canvas.height = size;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return false;

  const half = size / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(half, half, half - 1, 0, Math.PI * 2);
  ctx.clip();

  // Solid black backing ensures opaque replacement over the static video frame behind the rotor
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  let sampledFromVideo = false;
  const videoSettledForSample = Boolean(
    video &&
      video.videoWidth >= 320 &&
      video.videoHeight >= 180 &&
      (video.currentTime >= 2.0 || video.ended),
  );
  if (video && videoSettledForSample) {
    try {
      // Skip the 4px left-edge black anti-alias margin (52.54%..52.98%) so both halves join with zero diagonal seam
      const sampleX = video.videoWidth * (DISC_SAMPLE_INNER_PCT / 100);
      const cy = video.videoHeight * (DISC_CY_PCT / 100);
      const rxSrc = video.videoWidth * ((DISC_CUT_LEFT_PCT + DISC_RX_PCT - DISC_SAMPLE_INNER_PCT) / 100);
      const rySrc = video.videoHeight * (DISC_RY_PCT / 100);

      // Right half from live 4K frame (overlaps center seam by 2px so no hairline gap ever forms)
      ctx.drawImage(
        video,
        sampleX,
        cy - rySrc,
        rxSrc,
        rySrc * 2,
        half - 2,
        0,
        half + 2,
        size,
      );

      // Mirror by 180-deg point rotation onto the left half for seamless polar copper shading
      ctx.save();
      ctx.translate(half, half);
      ctx.rotate(Math.PI);
      ctx.translate(-half, -half);
      ctx.drawImage(
        video,
        sampleX,
        cy - rySrc,
        rxSrc,
        rySrc * 2,
        half - 2,
        0,
        half + 2,
        size,
      );
      ctx.restore();

      // Clean center label hub circle
      ctx.beginPath();
      ctx.arc(half, half, size * 0.145, 0, Math.PI * 2);
      ctx.fillStyle = '#000000';
      ctx.fill();

      sampledFromVideo = true;
    } catch {
      sampledFromVideo = false;
    }
  }

  if (!sampledFromVideo) {
    // High-craft rose-copper metallic vinyl fallback (tests / constrained environments)
    const sheen = ctx.createLinearGradient(0, 0, size, size);
    sheen.addColorStop(0, '#734a31');
    sheen.addColorStop(0.28, '#d99e74');
    sheen.addColorStop(0.52, '#f0be96');
    sheen.addColorStop(0.76, '#9b6544');
    sheen.addColorStop(1, '#68412a');
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.fill();

    // Concentric fine vinyl micro-grooves
    for (let r = size * 0.18; r < half - 8; r += 8) {
      ctx.beginPath();
      ctx.arc(half, half, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Radial jagged soundwave motif mirroring the 4K artwork
    ctx.fillStyle = '#050404';
    ctx.beginPath();
    const spikes = 72;
    for (let i = 0; i <= spikes; i += 1) {
      const a = (i / spikes) * Math.PI * 2;
      const amp = size * (0.21 + 0.13 * Math.abs(Math.sin(i * 1.9 + 0.4)));
      const px = half + Math.cos(a) * amp;
      const py = half + Math.sin(a) * amp;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.arc(half, half, size * 0.145, 0, Math.PI * 2);
    ctx.fillStyle = '#000000';
    ctx.fill();
  }

  ctx.restore();
  return sampledFromVideo;
}

/**
 * Fullscreen lossless 4K startup animation overlay (#000000 canvas) with:
 * - Zero play-button flash before frame 0 decodes
 * - Continuously spinning half-circle copper vinyl rotor once settled (~2.18s) until user clicks "点击进入"
 * - Copper Liquid Glass "点击进入" CTA centered right above the "SharkWave" wordmark
 */
export function StartupSplashOverlay({ open, onEnter }: StartupSplashOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rotorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const enterBtnRef = useRef<HTMLButtonElement | null>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const exitingRef = useRef(false);
  const rotorPaintedRef = useRef(false);
  const rotorSampledFromVideoRef = useRef(false);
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
      rotorPaintedRef.current = false;
      rotorSampledFromVideoRef.current = false;
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      return;
    }

    exitingRef.current = false;
    rotorPaintedRef.current = false;
    rotorSampledFromVideoRef.current = false;
    setExiting(false);
    setVideoReady(false);
    setRotorActive(false);
    setButtonVisible(false);

    // Activate continuous vinyl spin & CTA automatically at ~2.6s even if autoplay stalls
    const revealTimer = window.setTimeout(() => {
      setVideoReady(true);
      activateRotorAndCta();
    }, 2600);

    const video = videoRef.current;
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
      window.clearTimeout(revealTimer);
      window.removeEventListener('keydown', onKeyDown);
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    };
  }, [activateRotorAndCta, handleEnter, open]);

  useEffect(() => {
    if (open && buttonVisible && !exiting) {
      enterBtnRef.current?.focus({ preventScroll: true });
    }
  }, [buttonVisible, exiting, open]);

  if (!open) return null;

  const clipRemainW = 100 - DISC_CUT_LEFT_PCT; // 47.46%
  const rotorWidthInClipPct = ((DISC_RX_PCT * 2) / clipRemainW) * 100; // ~71.49%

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
          muted
          playsInline
          preload="auto"
          onPlaying={() => setVideoReady(true)}
          onLoadedData={() => setVideoReady(true)}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            if (!videoReady && t > 0.01) {
              setVideoReady(true);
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

        {/* Right half-plane clip + exact ellipse silhouette so only the copper half-vinyl rotates indefinitely */}
        <div
          aria-hidden="true"
          data-testid="startup-half-vinyl-clip"
          className={[
            'pointer-events-none absolute top-0 bottom-0 right-0 overflow-hidden transition-opacity duration-400',
            rotorActive ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
          style={{ left: `${DISC_CUT_LEFT_PCT}%` }}
        >
          <div
            className="absolute overflow-hidden rounded-full bg-black"
            style={{
              left: '0%',
              top: `${DISC_CY_PCT}%`,
              width: `${rotorWidthInClipPct.toFixed(3)}%`,
              height: `${(DISC_RY_PCT * 2).toFixed(3)}%`,
              transform: 'translate(-50%, -50%)',
            }}
          >
            <canvas
              ref={rotorCanvasRef}
              data-testid="startup-vinyl-rotor"
              className="startup-vinyl-spin h-full w-full rounded-full"
              style={{ animationPlayState: rotorActive ? 'running' : 'paused' }}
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
