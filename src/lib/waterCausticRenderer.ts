import type { StageBackdropStyle } from '../types/music';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

export function hexToRgb(hex: string): Rgb {
  const m = HEX_RE.exec((hex || '').trim());
  if (!m) return { r: 34, g: 82, b: 88 };
  const raw = m[1];
  const full =
    raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

/** Shift RGB hue smoothly by deltaDeg while controlling luminance & chroma. */
export function shiftHueColor({ r, g, b }: Rgb, deltaDeg: number, lightnessBoost = 0.14): Rgb {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  let l = (max + min) / 2;
  let s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }

  h = (h + deltaDeg + 360) % 360;
  s = Math.min(0.84, Math.max(0.28, s * 1.2 + 0.1));
  l = Math.min(0.62, Math.max(0.2, l + lightnessBoost));

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

// Reusable ImageData buffer cache per canvas context size to avoid per-frame allocations
const imageDataCache = new WeakMap<CanvasRenderingContext2D, ImageData>();

type CanvasMode = Exclude<StageBackdropStyle, 'ambient'>;
const painters = {
  ripple: paintRippleRows,
  veil: paintVeilRows,
  satin: paintSatinRows,
  silk: paintSilkRows,
} satisfies Record<CanvasMode, typeof paintSilkRows>;
export function renderWaterCausticFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  dominantColor: string,
  mode: CanvasMode = 'ripple',
): void {
  if (width <= 0 || height <= 0) return;

  let imageData = imageDataCache.get(ctx);
  if (!imageData || imageData.width !== width || imageData.height !== height) {
    imageData = ctx.createImageData(width, height);
    imageDataCache.set(ctx, imageData);
  }
  painters[mode](imageData.data, width, height, timeSec, dominantColor, 0, height);
  ctx.putImageData(imageData, 0, 0);
}

// Two samples bracket the current display time. Compute the next field a few rows
// at a time, so presenting a frame does not require all the fold and lighting calculations at once.
export function createWaterMotion(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  start: number,
  color: string,
  mode: CanvasMode = 'ripple',
) {
  const paintRows = painters[mode];
  const period = 0.1;
  renderWaterCausticFrame(ctx, width, height, start, color, mode);
  const output = imageDataCache.get(ctx)!;
  const pixels = output.data;
  let current = pixels.slice();
  let next = new Uint8ClampedArray(pixels.length);
  let pending = new Uint8ClampedArray(pixels.length);
  let sampleTime = start;
  let rows = 0;
  paintRows(next, width, height, start + period, color, 0, height);

  return (time: number, bass = 0, treble = 0) => {
    // The caller clamps elapsed time on resume, so at most one interval passes per tick.
    if (time >= sampleTime + period) {
      if (rows < height) paintRows(pending, width, height, sampleTime + 2 * period, color, rows, height);
      const recycled = current;
      current = next;
      next = pending;
      pending = recycled;
      sampleTime += period;
      rows = 0;
    }
    const blend = Math.min(1, Math.max(0, (time - sampleTime) / period));
    const end = Math.ceil(height * blend);
    if (end > rows) {
      paintRows(pending, width, height, sampleTime + 2 * period, color, rows, end);
      rows = end;
    }
    // Alpha is always opaque. Reuse the same output and three sample buffers throughout playback.
    // Lift the lighter folds more than the shadows. Do not flash the whole screen on a beat.
    const gain = 1 + bass * (mode === 'silk' ? 0.2 : 0.12);
    const shine = treble * (mode === 'veil' ? 0.23 : 0.14) / 255;
    for (let i = 0; i < pixels.length; i += 4) {
      const red = current[i] + (next[i] - current[i]) * blend;
      const green = current[i + 1] + (next[i + 1] - current[i + 1]) * blend;
      const blue = current[i + 2] + (next[i + 2] - current[i + 2]) * blend;
      const light = gain + Math.max(red, green, blue) * shine;
      pixels[i] = red * light;
      pixels[i + 1] = green * light;
      pixels[i + 2] = blue * light;
    }
    ctx.putImageData(output, 0, 0);
  };
}

// A periodic scalar lattice keeps the domain warp deterministic across frames.
const lattice = new Float32Array(256 * 256);
let seed = 137;
for (let i = 0; i < lattice.length; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  lattice[i] = seed / 4294967296 - 0.5;
}

function noise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const row = (iy & 255) << 8;
  const below = ((iy + 1) & 255) << 8;
  const left = ix & 255;
  const right = (ix + 1) & 255;
  return (1 - v) * (lattice[row + left] * (1 - u) + lattice[row + right] * u) +
    v * (lattice[below + left] * (1 - u) + lattice[below + right] * u);
}

function paintSilkRows(
  data: Uint8ClampedArray, width: number, height: number, timeSec: number,
  dominantColor: string, firstRow: number, endRow: number,
) {

  // Advect a broad pool of album colour through a second, finer field.
  // The light is concentrated near the lower left and rolls into the shadows.
  const dye = shiftHueColor(hexToRgb(dominantColor), 0, 0.015);
  const scale = 162 / Math.max(dye.r, dye.g, dye.b, 1);
  const r = dye.r * scale * 0.88 + 16;
  const g = dye.g * scale * 0.88 + 16;
  const b = dye.b * scale * 0.88 + 19;
  const t = timeSec * 0.38;
  const drift = Math.sin(t * 0.72);
  const source = 0.18 + 0.14 * Math.sin(t - 0.6);
  for (let py = firstRow; py < endRow; py++) {
    const ny = py / height;
    const y = ny * 4.35;
    for (let px = 0; px < width; px++) {
      const nx = px / width;
      const x = nx * 7.74;
      const curl = noise(x * 0.71 + t * 0.28, y * 0.8 + t * 0.53);
      const eddy = noise(y * 0.83 + 4.3 - t * 0.33, x * 0.69 - t * 0.56);
      const u = x + 1.67 * curl + 0.51 * noise(1.72 * x - t, 1.8 * y + t * 0.24);
      const v = y + 1.9 * eddy + 0.46 * noise(1.98 * y + t * 0.55, 1.47 * x - t * 0.46);
      const plume = 0.7 * noise(0.76 * u - 0.38 * v + t * 0.35, 0.4 * u + 0.76 * v - t * 0.42) + 0.30 * noise(1.4 * u - t * 0.4, 1.64 * v + t * 0.22);
      const fold = noise(x * 0.9 + 1.9 * plume - t * 0.5, y * 0.85 - 1.55 * curl + t * 0.76);
      const wash = noise(0.48 * x - 0.4 * t + 1.4, 0.51 * y + 0.4 * curl + 1.6);
      const crest = 0.6 / (1 + 40 * fold * fold) + 0.4 / (1 + 74 * plume * plume);
      const dx = nx - source - 0.16 * curl;
      const dy = ny - 0.82 - 0.13 * drift;
      const glow = 1 / (1 + 6 * dx * dx + 4 * dy * dy);
      const body = 0.73 + 0.21 * wash + 0.12 * eddy + 0.11 * curl + 0.14 * plume;
      const shine = (0.10 + 0.56 * glow * glow) * crest * crest + 0.055 * glow;
      const i = (py * width + px) * 4;
      data[i] = r * (body + shine * 1.55);
      data[i + 1] = g * (body + shine * 1.35);
      data[i + 2] = b * (body + shine * 1.4);
      data[i + 3] = 255;
    }
  }
}

/**
 * Fast deterministic integer hash returning [0..1] for smooth 2D value noise.
 */
function hash2D(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Smooth Hermite-interpolated 2D value noise returning [0..1].
 */
function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * 3-octave fractal Brownian motion (FBM) for broad organic fluid-mist plumes.
 */
function fbm3(x: number, y: number): number {
  let value = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 3; i += 1) {
    value += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.49;
  }
  return value;
}

function paintRippleRows(
  data: Uint8ClampedArray, width: number, height: number, timeSec: number,
  dominantColor: string, firstRow: number, endRow: number,
) {

  // Slowly drift album hue (±14 deg) for calm organic color breathing
  const hueDrift = Math.sin(timeSec * 0.14) * 14;
  const rawBase = hexToRgb(dominantColor);
  const deepTint = shiftHueColor(rawBase, hueDrift * 0.35, -0.22);
  const fluidMid = shiftHueColor(rawBase, hueDrift, -0.02);
  const mistCrest = shiftHueColor(rawBase, hueDrift * 1.1 + 10, 0.22);

  const deepR = Math.max(8, Math.round(deepTint.r * 0.44));
  const deepG = Math.max(12, Math.round(deepTint.g * 0.48));
  const deepB = Math.max(16, Math.round(deepTint.b * 0.52));

  const midR = Math.min(210, Math.round(fluidMid.r * 0.86));
  const midG = Math.min(218, Math.round(fluidMid.g * 0.9));
  const midB = Math.min(224, Math.round(fluidMid.b * 0.92));

  // Softly luminous mist ribbons tinted by the album (clear organic detail, never glaring)
  const crestR = Math.min(228, Math.round(mistCrest.r * 0.78 + 38));
  const crestG = Math.min(234, Math.round(mistCrest.g * 0.8 + 42));
  const crestB = Math.min(238, Math.round(mistCrest.b * 0.82 + 44));

  const aspect = width / height;
  const invW = 1 / width;
  const invH = 1 / height;
  const t = timeSec * 0.85;

  for (let py = firstRow; py < endRow; py += 1) {
    const ny = py * invH;
    const baseY = ny * 2.15;
    const dy = (ny - 0.5) * 1.05;
    const dy2 = dy * dy;

    for (let px = 0; px < width; px += 1) {
      const nx = px * invW;
      const baseX = nx * 2.15 * aspect;

      // 2-level domain-warped FBM creating billowing underwater silk / mist plumes
      const qx = fbm3(baseX + t * 0.07, baseY + t * 0.045);
      const qy = fbm3(baseX + 5.2 - t * 0.055, baseY + 1.3 + t * 0.06);

      const rx = fbm3(baseX + 2.1 * qx + 1.7 + t * 0.045, baseY + 2.1 * qy + 9.2 - t * 0.038);
      const plume = fbm3(baseX + 1.65 * rx - t * 0.03, baseY + 1.65 * qy + t * 0.028);

      // Shape billowing mid-currents and luminous silk crests with soft contrast
      const bodyRaw = Math.max(0, Math.min(1, (plume - 0.22) / 0.62));
      const bodyMix = bodyRaw * bodyRaw * (3 - 2 * bodyRaw);

      const crestSignal = Math.max(0, Math.min(1, (plume * 0.68 + rx * 0.36 - 0.46) / 0.4));
      const crestMix = crestSignal * crestSignal * (3 - 2 * crestSignal) * 0.66;

      // Subtle atmospheric depth framing (keeps flowing plumes vivid across the full frame)
      const dx = (nx - 0.48) * 1.08;
      const vig = Math.max(0.68, Math.min(1.0, 1.06 - (dx * dx + dy2) * 0.34));

      const bFactor = Math.min(1, bodyMix * vig);
      const cFactor = Math.min(0.64, crestMix * vig);

      const rCol = deepR + (midR - deepR) * bFactor;
      const gCol = deepG + (midG - deepG) * bFactor;
      const bCol = deepB + (midB - deepB) * bFactor;

      const idx = (py * width + px) * 4;
      data[idx] = Math.min(255, Math.round(rCol * (1 - cFactor) + crestR * cFactor));
      data[idx + 1] = Math.min(255, Math.round(gCol * (1 - cFactor) + crestG * cFactor));
      data[idx + 2] = Math.min(255, Math.round(bCol * (1 - cFactor) + crestB * cFactor));
      data[idx + 3] = 255;
    }
  }

}

function paintVeilRows(
  data: Uint8ClampedArray, width: number, height: number, timeSec: number,
  dominantColor: string, firstRow: number, endRow: number,
) {

  // Each strip twists about a drifting spine. Its projected width, grazing
  // highlight and thread density change together as the cloth turns edge-on.
  const dye = hexToRgb(dominantColor);
  const t = timeSec * 0.26;
  const ink = shiftHueColor(dye, -13, -0.16);
  const face = shiftHueColor(dye, Math.sin(t * 0.65) * 14, 0.08);
  const rim = shiftHueColor(dye, 26, 0.2);
  const far = shiftHueColor(dye, -32, 0.07);
  const sway = Math.sin(t * 0.75);
  const drift = Math.cos(t * 0.92);
  for (let px = 0; px < width; px++) {
    const x = px / width;
    const arc = 5.15 * x - 0.72 + 0.68 * sway;
    const bow = 0.53 + 0.225 * Math.sin(arc + 0.27 * drift) + 0.095 * Math.sin(arc * 1.61 - t * 0.62);
    const twist = Math.sin(arc - 1.06 + 0.6 * drift);
    const spread = 0.255 * twist;
    const wake = bow - 0.05 - 0.12 * Math.cos(arc - t * 0.45);
    const farEdge = 0.58 + 0.35 * Math.sin(3.8 * x + 1.84 - 0.52 * sway);
    const side = 0.35 + 0.65 * Math.abs(2 * x - 1);
    const sheen = side * (0.88 + 0.32 * Math.sin(x * 11 - t));
    const widthA = Math.sqrt(0.00045 + spread * spread);
    const widthB = 0.125 + 0.075 * Math.sin(7 * x - t * 0.83);
    const shimmer = 0.034 * Math.sin(8 * x + t);
    for (let py = firstRow; py < endRow; py++) {
      const y = py / height;
      const u = (y - bow) / widthA;
      const v = (y - wake) / widthB;
      const w = y - farEdge;
      const a2 = u * u;
      const b2 = v * v;
      const a6 = a2 * a2 * a2;
      const b4 = b2 * b2;
      const haze = 1 / (1 + 14 * (y - 0.45) ** 2 + 5 * (x - 0.27 - 0.15 * sway) ** 2);
      const edge = Math.abs(y - bow - spread);
      const lip = Math.abs(y - bow + spread);
      const weft = Math.cos(32 * u + 3.7 * Math.sin(5 * u + shimmer * 30) + t);
      const silk = (0.14 + 0.30 * a2 + 0.062 * weft + 0.04 * Math.sin(u * 12 - t + x * 6)) /
        (1 + a6 * a6);
      const gleam = 0.68 / (1 + 9400 * edge * edge) + 0.25 / (1 + 1800 * lip * lip);
      const veil = (0.09 + 0.13 * b2 + 0.03 * Math.sin(v * 16 - t)) / (1 + b4 * b4);
      const ray = 0.46 / (1 + 5400 * (y - wake + widthB) ** 2);
      const falloff = 1 - 1.7 * (y - 0.5) ** 2;
      const primary = (silk + 0.12 / (1 + 10 * u * u)) * sheen * falloff;
      const secondary = (veil + ray + 0.26 / (1 + 50 * w * w)) * side * falloff;
      const spec = gleam * sheen * falloff;
      const base = 0.075 + 0.45 * haze;
      const idx = (py * width + px) * 4;
      data[idx] = 4 + base * ink.r + primary * face.r + secondary * far.r + spec * (rim.r * 0.7 + 88);
      data[idx + 1] = 7 + base * ink.g + primary * face.g + secondary * far.g + spec * (rim.g * 0.7 + 88);
      data[idx + 2] = 14 + base * ink.b + primary * face.b + secondary * far.b + spec * (rim.b * 0.7 + 88);
      data[idx + 3] = 255;
    }
  }
}

function paintSatinRows(
  data: Uint8ClampedArray, width: number, height: number, timeSec: number,
  dominantColor: string, firstRow: number, endRow: number,
) {

  // A slowly shearing sheet. Fold spacing and the direction of reflected light
  // vary independently, giving each crest a narrow satin edge and a long soft falloff.
  const dye = hexToRgb(dominantColor);
  const t = timeSec * 0.26;
  const base = shiftHueColor(dye, Math.sin(t * 0.34) * 7, -0.025);
  const glint = shiftHueColor(dye, 9, 0.18);
  const edgeR = 78 + glint.r * 0.52;
  const edgeG = 78 + glint.g * 0.52;
  const edgeB = 82 + glint.b * 0.52;
  const sway = Math.sin(t * 0.65);
  const drift = Math.cos(t * 0.8);
  for (let py = firstRow; py < endRow; py += 1) {
    const y = py / height - 0.5;
    for (let px = 0; px < width; px += 1) {
      const x = (px - width * 0.5) / height;
      const arc = Math.sin(3.4 * x + 1.65 * y + 0.88 * sway);
      const curl = Math.sin(4.8 * y - 2.6 * x + 0.96 * drift);
      const u = x + 0.15 * curl + 0.075 * Math.sin(5 * y + 2.7 * x - t);
      const v = y + 0.235 * arc - 0.14 * curl + 0.07 * Math.sin(5 * x - 3 * y + t * 0.8);
      const phase = 18.2 * v - 7.9 * u + 2.25 * Math.sin(4.5 * u + 2.8 * v + t * 0.65);
      const fold = phase + 0.36 * Math.sin(phase * 1.83 + u * 3.4 + t * 0.55);
      const body = 0.5 + 0.5 * Math.sin(fold);
      const ridge = 0.5 + 0.5 * Math.cos(fold - 0.62);
      const rim = ridge * ridge * ridge * ridge;
      const light = 0.5 + 0.5 * Math.cos(4.6 * u + 2.8 * v - t + arc * 1.2);
      const shade = 0.94 - 0.22 * x * x - 0.67 * y * y;
      const echo = 0.5 + 0.5 * Math.cos(phase * 2.1 - 1.2 * arc + 0.62 * curl + t * 0.72);
      const thread = echo * echo * echo * echo;
      const diffuse = (0.11 + 0.42 * body + 0.075 * curl + 0.08 * echo) * shade;
      const gloss = (rim * (0.17 + 0.52 * light) * (0.38 + 0.62 * rim * rim) +
        0.19 * thread * thread * (1 - light) * body) * shade;
      const idx = (py * width + px) * 4;
      data[idx] = 6 + base.r * diffuse + edgeR * gloss;
      data[idx + 1] = 8 + base.g * diffuse + edgeG * gloss;
      data[idx + 2] = 13 + base.b * diffuse + edgeB * gloss;
      data[idx + 3] = 255;
    }
  }
}
