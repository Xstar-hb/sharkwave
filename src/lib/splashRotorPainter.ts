// Sub-pixel calibrated half-vinyl geometry inside the 16:9 4K animation frame
// Measured directly from sharkwave-startup-4k.mp4 (3840x2160 settled frame):
// center (cx=2019.2px / 52.583%, cy=797.5px / 36.921%), rx=666.0px (17.344%), ry=602.5px (27.894%)
export const DISC_CUT_LEFT_PCT = 52.583;
export const DISC_SAMPLE_INNER_PCT = 52.583;
export const DISC_CY_PCT = 36.921;
export const DISC_VIDEO_RX_PCT = 17.344;
// Backwards-compatible alias for any callers referencing the settled video horizontal radius
export const DISC_RX_PCT = DISC_VIDEO_RX_PCT;
export const DISC_RY_PCT = 27.894;
// True-circle horizontal radius (% of 16:9 width) matching vertical radius DISC_RY_PCT (% of height)
export const DISC_CIRCLE_RX_PCT = DISC_RY_PCT * (9 / 16);
// Exact X-axis scale factor to match the 4K video's settled ellipse at handoff (0.0px shift)
export const DISC_VIDEO_ASPECT_X = DISC_VIDEO_RX_PCT / DISC_CIRCLE_RX_PCT;
// True-circle vertical radius (% of 16:9 height) matching horizontal radius DISC_VIDEO_RX_PCT (% of width)
// Keeps the right disc edge permanently connected to the right copper waveform (52.583% + 17.344% = 69.927%)
export const DISC_CIRCLE_RY_PCT = DISC_VIDEO_RX_PCT * (16 / 9);
// Exact Y-axis scale factor to match the 4K video's settled ellipse at handoff (0.0px shift)
export const DISC_VIDEO_ASPECT_Y = DISC_RY_PCT / DISC_CIRCLE_RY_PCT;
// Strictly smaller than DISC_VIDEO_RX_PCT so the black occlusion mask never bites into the right waveform
export const DISC_MASK_RX_PCT = 17.26;
export const DISC_MASK_RY_PCT = 28.2;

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
  // Radially symmetric brushed copper base so no directional glare spins with the disc
  const sheen = ctx.createRadialGradient(half, half, size * 0.14, half, half, half);
  sheen.addColorStop(0, '#966140');
  sheen.addColorStop(0.28, '#c58b64');
  sheen.addColorStop(0.62, '#cf946d');
  sheen.addColorStop(0.86, '#bc815a');
  sheen.addColorStop(1, '#9c6644');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.arc(half, half, half - 2, 0, Math.PI * 2);
  ctx.fill();

  for (let r = size * 0.18; r < half - 8; r += 8) {
    ctx.beginPath();
    ctx.arc(half, half, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.2)';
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
 * Crops the exact video half-disc bounding box (rxVideo, ry) so handoff at scaleX(DISC_VIDEO_ASPECT_X)
 * aligns pixel-for-pixel with zero shift before smoothly relaxing to a strict 1:1 circle.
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
      const rxSrc = Math.min(
        video.videoWidth * (DISC_VIDEO_RX_PCT / 100),
        Math.max(1, video.videoWidth - sampleX),
      );
      const rySrc = video.videoHeight * (DISC_RY_PCT / 100);

      // Right half mapped from the exact settled video half-disc bounding box -> (half, 0, half, size)
      ctx.drawImage(video, sampleX, cy - rySrc, rxSrc, rySrc * 2, half, 0, half, size);

      // Read right half-disc and equalize baked directional glare rings into uniform brushed copper
      // so light sheen stays stationary on the overlay instead of spinning noisily with the disc.
      const imgData = ctx.getImageData(0, 0, size, size);
      const px = imgData.data;
      const minR = size * 0.142;
      const maxR = half - 1;
      const maxIdx = size - 1;
      const ringBins = Math.ceil(maxR) + 2;
      const sumR = new Float32Array(ringBins);
      const sumG = new Float32Array(ringBins);
      const sumB = new Float32Array(ringBins);
      const cnt = new Uint32Array(ringBins);

      // Pass 1: accumulate per-radius average copper color across lit right-half pixels
      for (let y = 0; y < size; y += 1) {
        const dy = y - half;
        for (let x = half; x < size; x += 1) {
          const dx = x - half;
          const r = Math.hypot(dx, dy);
          if (r < minR || r >= maxR) continue;
          const off = (y * size + x) * 4;
          const pr = px[off];
          const pg = px[off + 1];
          const pb = px[off + 2];
          const luma = 0.299 * pr + 0.587 * pg + 0.114 * pb;
          if (luma > 80) {
            const rBin = Math.min(ringBins - 1, Math.floor(r));
            sumR[rBin] += pr;
            sumG[rBin] += pg;
            sumB[rBin] += pb;
            cnt[rBin] += 1;
          }
        }
      }

      const avgR = new Float32Array(ringBins);
      const avgG = new Float32Array(ringBins);
      const avgB = new Float32Array(ringBins);
      let lastR = 196;
      let lastG = 140;
      let lastB = 104;
      for (let rBin = Math.floor(minR); rBin < ringBins; rBin += 1) {
        if (cnt[rBin] > 0) {
          lastR = sumR[rBin] / cnt[rBin];
          lastG = sumG[rBin] / cnt[rBin];
          lastB = sumB[rBin] / cnt[rBin];
        }
        avgR[rBin] = lastR;
        avgG[rBin] = lastG;
        avgB[rBin] = lastB;
      }

      // Pass 2: angularly equalize lit copper pixels while keeping black sawtooth cutout crisp
      for (let y = 0; y < size; y += 1) {
        const dy = y - half;
        for (let x = half; x < size; x += 1) {
          const dx = x - half;
          const r = Math.hypot(dx, dy);
          if (r < minR || r >= maxR) continue;
          const off = (y * size + x) * 4;
          const pr = px[off];
          const pg = px[off + 1];
          const pb = px[off + 2];
          const luma = 0.299 * pr + 0.587 * pg + 0.114 * pb;
          // Crush dark H.264 shadow fringes around the sawtooth cutout to pure #000000
          // so no reddish-brown halo lingers around the black edge.
          if (luma <= 62) {
            px[off] = 0;
            px[off + 1] = 0;
            px[off + 2] = 0;
            px[off + 3] = 255;
            continue;
          }
          const lt = Math.max(0, Math.min(1, (luma - 62) / (98 - 62)));
          const smoothLt = lt * lt * (3 - 2 * lt);
          const rBin = Math.min(ringBins - 1, Math.floor(r));
          px[off] = Math.round(avgR[rBin] * smoothLt);
          px[off + 1] = Math.round(avgG[rBin] * smoothLt);
          px[off + 2] = Math.round(avgB[rBin] * smoothLt);
          px[off + 3] = 255;
        }
      }

      // Synthesize the left half cleanly from the now-equalized sawtooth-free copper sectors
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
              ? ((theta + Math.PI * 0.5) / (-Math.PI * 0.5)) * 0.5
              : 0.5 + ((Math.PI - theta) / (Math.PI * 0.5)) * 0.5;
          const clampedU = Math.max(0, Math.min(1, u));
          const w = clampedU * clampedU * (3 - 2 * clampedU);

          const arcSweep = 22 * Math.sin(Math.PI * clampedU);
          // Stay slightly inside the right half-disc cut line so 12 & 6 o'clock joins never sample dark edge pixels
          const topRad = (-81 + arcSweep) * DEG_TO_RAD;
          const botRad = (81 - arcSweep) * DEG_TO_RAD;

          const minSampleX = half + 8;
          const topX = Math.max(minSampleX, Math.min(maxIdx, Math.round(half + Math.cos(topRad) * r)));
          const topY = Math.max(0, Math.min(maxIdx, Math.round(half + Math.sin(topRad) * r)));
          const botX = Math.max(minSampleX, Math.min(maxIdx, Math.round(half + Math.cos(botRad) * r)));
          const botY = Math.max(0, Math.min(maxIdx, Math.round(half + Math.sin(botRad) * r)));

          const topOff = (topY * size + topX) * 4;
          const botOff = (botY * size + botX) * 4;
          const dstOff = (y * size + x) * 4;

          // Strictly uniform sheen=1.0 so no directional bright spot spins with the left half
          px[dstOff] = Math.min(255, Math.round((1 - w) * px[topOff] + w * px[botOff]));
          px[dstOff + 1] = Math.min(255, Math.round((1 - w) * px[topOff + 1] + w * px[botOff + 1]));
          px[dstOff + 2] = Math.min(255, Math.round((1 - w) * px[topOff + 2] + w * px[botOff + 2]));
          px[dstOff + 3] = 255;
        }
      }
      // Feather the vertical seam [half-2..half+6] so the synthesized left half blends invisibly into the 4K right half
      for (let y = 0; y < size; y += 1) {
        const dy = y - half;
        for (let x = half - 2; x <= half + 6; x += 1) {
          const dx = x - half;
          const r = Math.hypot(dx, dy);
          if (r < minR || r >= maxR) continue;
          const refLeftX = Math.max(0, half - 4);
          const refRightX = Math.min(maxIdx, half + 8);
          const leftOff = (y * size + refLeftX) * 4;
          const rightOff = (y * size + refRightX) * 4;
          const t = (x - (half - 2)) / 8;
          const smooth = t * t * (3 - 2 * t);
          const dstOff = (y * size + x) * 4;
          px[dstOff] = Math.round((1 - smooth) * px[leftOff] + smooth * px[rightOff]);
          px[dstOff + 1] = Math.round((1 - smooth) * px[leftOff + 1] + smooth * px[rightOff + 1]);
          px[dstOff + 2] = Math.round((1 - smooth) * px[leftOff + 2] + smooth * px[rightOff + 2]);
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
