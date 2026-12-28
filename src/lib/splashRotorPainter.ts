// Sub-pixel calibrated half-vinyl geometry inside the 16:9 4K animation frame
export const DISC_CUT_LEFT_PCT = 52.54;
export const DISC_SAMPLE_INNER_PCT = 52.98;
export const DISC_CY_PCT = 36.923;
export const DISC_RX_PCT = 17.26;
export const DISC_RY_PCT = 28.02;
// True-circle horizontal radius (% of 16:9 width) matching vertical radius DISC_RY_PCT (% of height)
export const DISC_CIRCLE_RX_PCT = DISC_RY_PCT * (9 / 16);
export const DISC_MASK_RX_PCT = 17.65;
export const DISC_MASK_RY_PCT = 28.45;

const DEG_TO_RAD = Math.PI / 180;

export type StardustTier = 'micro' | 'medium' | 'bright';

export interface StardustDotSpec {
  id: number;
  ring: 'a' | 'b' | 'c';
  tier: StardustTier;
  angleDeg: number;
  radiusPct: number;
  sizePx: number;
  opacity: number;
  tone: 'copper' | 'starlight';
  twinkleDelaySec: number;
}

// 48 multi-tier celestial stars across 3 slow concentric orbital rings (micro / medium / bright)
export const CELESTIAL_STARDUST_DOTS: readonly StardustDotSpec[] = Array.from(
  { length: 48 },
  (_, idx) => {
    const ring: 'a' | 'b' | 'c' = idx < 16 ? 'a' : idx < 32 ? 'b' : 'c';
    const slotInRing = idx % 16;
    const baseAngle =
      slotInRing * (360 / 16) +
      (ring === 'b' ? 11.25 : ring === 'c' ? 5.6 : 2.2) +
      ((idx * 17) % 9) -
      4;
    const radiusPct =
      ring === 'a'
        ? 39.5 + (idx % 3) * 3.8
        : ring === 'b'
          ? 42 + ((idx + 1) % 3) * 3.4
          : 44 + ((idx + 2) % 3) * 2.8;

    let tier: StardustTier = 'micro';
    let sizePx = 1.4 + (idx % 3) * 0.4;
    let opacity = 0.26 + (idx % 4) * 0.06;

    if (idx % 6 === 0) {
      tier = 'bright';
      sizePx = 4.4 + (idx % 3) * 0.6;
      opacity = 0.85 + (idx % 3) * 0.05;
    } else if (idx % 3 === 1) {
      tier = 'medium';
      sizePx = 2.8 + (idx % 3) * 0.45;
      opacity = 0.54 + (idx % 3) * 0.09;
    }

    const tone: 'copper' | 'starlight' =
      tier === 'bright'
        ? idx % 12 === 0
          ? 'starlight'
          : 'copper'
        : idx % 3 === 0
          ? 'starlight'
          : 'copper';

    return {
      id: idx,
      ring,
      tier,
      angleDeg: baseAngle,
      radiusPct: +radiusPct.toFixed(2),
      sizePx: +sizePx.toFixed(2),
      opacity: +opacity.toFixed(2),
      tone,
      twinkleDelaySec: +((idx * 0.37) % 4.5).toFixed(2),
    };
  },
);

function paintCopperSectorFallback(
  ctx: CanvasRenderingContext2D,
  size: number,
  half: number,
): void {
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

  for (let r = size * 0.18; r < half - 8; r += 8) {
    ctx.beginPath();
    ctx.arc(half, half, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Strictly ONE single right-side sawtooth cutout matching the 4K artwork orientation
  ctx.fillStyle = '#050404';
  ctx.beginPath();
  ctx.moveTo(half, half);
  const steps = 22;
  for (let i = 0; i <= steps; i += 1) {
    const a = -0.35 + (i / steps) * 1.45;
    const spike = i % 2 === 0 ? 0.44 : 0.25 + 0.14 * Math.abs(Math.sin(i * 1.7));
    const rad = size * spike;
    ctx.lineTo(half + Math.cos(a) * rad, half + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Samples the settled 4K frame's copper half-vinyl semicircle onto a 720x720 circular canvas.
 * Preserves ONLY the original single sawtooth waveform on the right half while synthesizing
 * C1-continuous clean brushed-copper grooves onto the left half via polar pixel interpolation.
 */
export function paintHalfVinylRotor(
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
      const sampleX = video.videoWidth * (DISC_SAMPLE_INNER_PCT / 100);
      const cy = video.videoHeight * (DISC_CY_PCT / 100);
      // Strictly 1:1 pixel aspect crop so the circular rotor texture never squashes horizontally
      const rySrc = video.videoHeight * (DISC_RY_PCT / 100);
      const rxSrc = Math.min(rySrc, Math.max(1, video.videoWidth - sampleX));

      // Right half from live 4K frame (keeps exact original single sawtooth & vinyl grooves)
      ctx.drawImage(video, sampleX, cy - rySrc, rxSrc, rySrc * 2, half - 1, 0, half + 1, size);

      // Synthesize the left half cleanly from the sawtooth-free copper sectors [-88..-52] & [+52..+88]
      const imgData = ctx.getImageData(0, 0, size, size);
      const px = imgData.data;
      const minR = size * 0.142;
      const maxR = half - 1;
      const maxIdx = size - 1;

      for (let y = 0; y < size; y += 1) {
        const dy = y - half;
        for (let x = 0; x < half; x += 1) {
          const dx = x - half;
          const r = Math.hypot(dx, dy);
          if (r < minR || r >= maxR) continue;

          // Map left-side angle [top -pi/2 .. 9 o'clock +/-pi .. bottom +pi/2] -> u in [0..1]
          const theta = Math.atan2(dy, dx);
          const u =
            theta <= 0
              ? (theta + Math.PI * 0.5) / (-Math.PI * 0.5) * 0.5
              : 0.5 + (Math.PI - theta) / (Math.PI * 0.5) * 0.5;
          const clampedU = Math.max(0, Math.min(1, u));
          const w = clampedU * clampedU * (3 - 2 * clampedU);

          const arcSweep = 22 * Math.sin(Math.PI * clampedU);
          const topRad = (-86.5 + arcSweep) * DEG_TO_RAD;
          const botRad = (86.5 - arcSweep) * DEG_TO_RAD;

          const topX = Math.max(half, Math.min(maxIdx, Math.round(half + Math.cos(topRad) * r)));
          const topY = Math.max(0, Math.min(maxIdx, Math.round(half + Math.sin(topRad) * r)));
          const botX = Math.max(half, Math.min(maxIdx, Math.round(half + Math.cos(botRad) * r)));
          const botY = Math.max(0, Math.min(maxIdx, Math.round(half + Math.sin(botRad) * r)));

          const topOff = (topY * size + topX) * 4;
          const botOff = (botY * size + botX) * 4;
          const dstOff = (y * size + x) * 4;

          // Multiplier is strictly 1.00 at u=0 and u=1 (seamless 12 & 6 o'clock joins)
          const sheen = 1.0 + 0.06 * Math.sin(Math.PI * clampedU);
          px[dstOff] = Math.min(255, Math.round(((1 - w) * px[topOff] + w * px[botOff]) * sheen));
          px[dstOff + 1] = Math.min(
            255,
            Math.round(((1 - w) * px[topOff + 1] + w * px[botOff + 1]) * sheen),
          );
          px[dstOff + 2] = Math.min(
            255,
            Math.round(((1 - w) * px[topOff + 2] + w * px[botOff + 2]) * sheen),
          );
          px[dstOff + 3] = 255;
        }
      }
      ctx.putImageData(imgData, 0, 0);
      sampledFromVideo = true;
    } catch {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, size, size);
      sampledFromVideo = false;
    }
  }

  if (!sampledFromVideo) {
    paintCopperSectorFallback(ctx, size, half);
  }

  ctx.beginPath();
  ctx.arc(half, half, size * 0.145, 0, Math.PI * 2);
  ctx.fillStyle = '#000000';
  ctx.fill();

  ctx.restore();
  return sampledFromVideo;
}
