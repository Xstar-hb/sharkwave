import { hexToRgbTuple, type AlbumAtmosphere } from './albumAtmosphere';

/** Fast deterministic 2D hash noise + 5-octave domain-warped FBM for realistic cloud wisps. */
function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbmCloud(x: number, y: number, seed: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < 5; i += 1) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + i * 97);
    norm += amp;
    amp *= 0.52;
    freq *= 2.03;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Renders an organic cloud-like extension of the album artwork & album-tinted vapour
 * onto `canvas` (`z-[8]`, layered OVER the left/upper grooves of the spinning vinyl disc).
 *
 * Uses pure Canvas RGBA pixel alpha (zero CSS mix-blend-mode / mask-image FBOs -> zero flicker)
 * so real colors & forms of the album billow across the vinyl boundary and cling to the
 * grooves like drifting clouds while leaving the clock/player area crystal-clear.
 */
export function paintAlbumCloudAttachment(
  canvas: HTMLCanvasElement,
  coverImg: HTMLImageElement | null,
  atmosphere: AlbumAtmosphere,
  isPortrait: boolean,
): void {
  const w = isPortrait ? 320 : 480;
  const h = isPortrait ? 420 : 300;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);

  const mistRgb = hexToRgbTuple(atmosphere.cloudMist);
  const sheenRgb = hexToRgbTuple(atmosphere.sheen);
  const ambientRgb = hexToRgbTuple(atmosphere.ambient);

  // 1. Base colour field: real album cover softly diffused into the vinyl overlap zone
  if (coverImg && coverImg.complete && coverImg.naturalWidth > 0) {
    ctx.save();
    // Soft atmospheric bloom pass extending the cover's imagery onto the vinyl
    if (typeof ctx.filter === 'string') {
      ctx.filter = 'blur(9px) saturate(1.12)';
    }
    if (isPortrait) {
      ctx.drawImage(coverImg, -w * 0.06, -h * 0.18, w * 1.12, h * 0.96);
    } else {
      ctx.drawImage(coverImg, -w * 0.22, -h * 0.06, w * 1.06, h * 1.12);
    }

    // Finer texture pass so recognizable album shapes cling inside the cloud lobes
    if (typeof ctx.filter === 'string') {
      ctx.filter = 'blur(2px)';
    }
    ctx.globalAlpha = 0.62;
    if (isPortrait) {
      ctx.drawImage(coverImg, -w * 0.02, -h * 0.22, w * 1.04, h * 0.88);
    } else {
      ctx.drawImage(coverImg, -w * 0.26, -h * 0.03, w * 0.98, h * 1.06);
    }
    ctx.restore();
  } else {
    // Fallback rich album-colored nebula when no cover image is loaded
    const fallbackGrad = ctx.createLinearGradient(0, 0, isPortrait ? 0 : w, isPortrait ? h : 0);
    fallbackGrad.addColorStop(0, `rgb(${mistRgb[0]}, ${mistRgb[1]}, ${mistRgb[2]})`);
    fallbackGrad.addColorStop(0.65, `rgb(${sheenRgb[0]}, ${sheenRgb[1]}, ${sheenRgb[2]})`);
    fallbackGrad.addColorStop(1, `rgb(${ambientRgb[0]}, ${ambientRgb[1]}, ${ambientRgb[2]})`);
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(0, 0, w, h);
  }

  // 2. Sculpt RGBA pixels with domain-warped 5-octave FBM cloud plumes & mist tint
  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(0, 0, w, h);
  } catch {
    // Guard against unexpected tainted canvas: redraw untainted album mist and sculpt
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = `rgb(${mistRgb[0]}, ${mistRgb[1]}, ${mistRgb[2]})`;
    ctx.fillRect(0, 0, w, h);
    imgData = ctx.getImageData(0, 0, w, h);
  }

  const { data } = imgData;
  const seed = 739;

  for (let y = 0; y < h; y += 1) {
    const ny = y / h;
    for (let x = 0; x < w; x += 1) {
      const nx = x / w;
      const idx = (y * w + x) * 4;

      // Progress `u` from album side (0) across vinyl rim (~0.36) onto vinyl grooves (0.36..0.95)
      const u = isPortrait ? ny : nx;
      const v = isPortrait ? nx : ny;

      // Keep outer top/bottom (or left/right) margins softly feathered, never rectangular
      const crossFade = smoothstep(0.0, 0.14, v) * (1 - smoothstep(0.84, 1.0, v));
      // Entry ramp on album side + smooth vanish before reaching right-side clock & controls
      const entryRamp = smoothstep(0.02, 0.24, u);
      const clearUiCutoff = 1 - smoothstep(0.76, 0.98, u);
      const spatialEnvelope = crossFade * entryRamp * clearUiCutoff;

      if (spatialEnvelope <= 0.004) {
        data[idx + 3] = 0;
        continue;
      }

      // Domain-warped FBM creates billowing cloud banks & detached floating wisps over grooves
      const warpX = fbmCloud(nx * 3.1 + 1.7, ny * 3.1 + 0.4, seed);
      const warpY = fbmCloud(nx * 3.1 + 5.2, ny * 3.1 + 3.8, seed + 41);
      const n = fbmCloud(nx * 4.4 + (warpX - 0.5) * 1.35, ny * 4.4 + (warpY - 0.5) * 1.35, seed + 113);

      // Rising threshold with `u`: dense cloud bridge over the vinyl edge, detached cloud islands further on the vinyl
      const threshold = 0.24 + u * 0.44;
      const cloudDensity = smoothstep(threshold, threshold + 0.26, n);
      const alpha = spatialEnvelope * cloudDensity * 0.84;

      if (alpha <= 0.005) {
        data[idx + 3] = 0;
        continue;
      }

      // Infuse cloud wisps toward the vinyl side with soft album vapour sheen so they look like luminous mist
      const vapourMix = smoothstep(0.32, 0.86, u) * (0.42 + (1 - cloudDensity) * 0.28);
      const tintR = mistRgb[0] * 0.65 + sheenRgb[0] * 0.35;
      const tintG = mistRgb[1] * 0.65 + sheenRgb[1] * 0.35;
      const tintB = mistRgb[2] * 0.65 + sheenRgb[2] * 0.35;

      data[idx] = Math.round(data[idx] * (1 - vapourMix) + tintR * vapourMix);
      data[idx + 1] = Math.round(data[idx + 1] * (1 - vapourMix) + tintG * vapourMix);
      data[idx + 2] = Math.round(data[idx + 2] * (1 - vapourMix) + tintB * vapourMix);
      data[idx + 3] = Math.round(Math.min(255, alpha * 255));
    }
  }

  ctx.putImageData(imgData, 0, 0);
}
