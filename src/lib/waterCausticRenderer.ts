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

// Render a dye-tinted sheet of liquid silk, upscaled by the compositor.
export function renderWaterCausticFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  dominantColor: string,
): void {
  if (width <= 0 || height <= 0) return;

  let imageData = imageDataCache.get(ctx);
  if (!imageData || imageData.width !== width || imageData.height !== height) {
    imageData = ctx.createImageData(width, height);
    imageDataCache.set(ctx, imageData);
  }
  paintRows(imageData.data, width, height, timeSec, dominantColor, 0, height);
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
) {
  const period = 0.1;
  renderWaterCausticFrame(ctx, width, height, start, color);
  const output = imageDataCache.get(ctx)!;
  const pixels = output.data;
  let current = pixels.slice();
  let next = new Uint8ClampedArray(pixels.length);
  let pending = new Uint8ClampedArray(pixels.length);
  let sampleTime = start;
  let rows = 0;
  paintRows(next, width, height, start + period, color, 0, height);

  return (time: number) => {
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
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = current[i] + (next[i] - current[i]) * blend;
      pixels[i + 1] = current[i + 1] + (next[i + 1] - current[i + 1]) * blend;
      pixels[i + 2] = current[i + 2] + (next[i + 2] - current[i + 2]) * blend;
    }
    ctx.putImageData(output, 0, 0);
  };
}

function paintRows(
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
