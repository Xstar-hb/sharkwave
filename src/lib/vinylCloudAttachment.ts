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

// Only palette colours reach the mist layer. Never stretch a second copy of a face
// or lettering over the grooves. Density depends on geometry, not the album.
const densities = new Map<boolean, Uint8ClampedArray>();

export function paintAlbumCloudAttachment(
  canvas: HTMLCanvasElement,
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

  const imgData = ctx.createImageData(w, h);
  const { data } = imgData;
  let density = densities.get(isPortrait);
  if (!density) {
    density = buildDensity(w, h, isPortrait);
    densities.set(isPortrait, density);
  }
  for (let i = 0; i < density.length; i++) {
    const alpha = density[i];
    if (!alpha) continue;
    const distance = isPortrait ? Math.floor(i / w) / h : (i % w) / w;
    const glow = 0.16 + 0.5 * distance + 0.22 * (1 - alpha / 255);
    for (let c = 0; c < 3; c++) {
      const shadow = ambientRgb[c] * 0.52 + sheenRgb[c] * 0.48;
      data[i * 4 + c] = shadow + (mistRgb[c] - shadow) * glow;
    }
    data[i * 4 + 3] = alpha;
  }
  ctx.putImageData(imgData, 0, 0);
}

function buildDensity(w: number, h: number, isPortrait: boolean) {
  const density = new Uint8ClampedArray(w * h);
  const seed = 739;

  for (let y = 0; y < h; y += 1) {
    const ny = y / h;
    for (let x = 0; x < w; x += 1) {
      const nx = x / w;
      const idx = y * w + x;

      // Progress `u` from album side (0) across vinyl rim (~0.36) onto vinyl grooves (0.36..0.95)
      const u = isPortrait ? ny : nx;
      const v = isPortrait ? nx : ny;

      // Keep outer top/bottom (or left/right) margins softly feathered, never rectangular
      const crossFade = smoothstep(0.0, 0.14, v) * (1 - smoothstep(0.84, 1.0, v));
      // Entry ramp on album side + smooth vanish before reaching right-side clock & controls
      const entryRamp = smoothstep(0.08, 0.31, u);
      const clearUiCutoff = 1 - smoothstep(0.76, 0.98, u);
      const spatialEnvelope = crossFade * entryRamp * clearUiCutoff;

      if (spatialEnvelope <= 0.004) continue;

      // Domain-warped FBM creates billowing cloud banks & detached floating wisps over grooves
      const warpX = fbmCloud(nx * 3.1 + 1.7, ny * 3.1 + 0.4, seed);
      const warpY = fbmCloud(nx * 3.1 + 5.2, ny * 3.1 + 3.8, seed + 41);
      const n = fbmCloud(nx * 4.4 + (warpX - 0.5) * 1.35, ny * 4.4 + (warpY - 0.5) * 1.35, seed + 113);

      // Rising threshold with `u`: dense cloud bridge over the vinyl edge, detached cloud islands further on the vinyl
      const threshold = 0.24 + u * 0.44;
      const cloudDensity = smoothstep(threshold, threshold + 0.26, n);
      density[idx] = 255 * spatialEnvelope * (0.62 * cloudDensity + 0.09 * (1 - u));
    }
  }
  return density;
}
