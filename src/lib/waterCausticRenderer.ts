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

/**
 * Computes a domain-warped Voronoi cellular edge distance field (classic pool caustics).
 * Bright shimmering ribbons trace the borders where refracted water-wave cells meet,
 * closely matching sunlit swimming-pool caustics while staying soft and moody.
 */
function samplePoolCausticWeb(x: number, y: number, t: number): number {
  // Subtle organic domain warp so cells ripple smoothly like real water surface
  const wx =
    x +
    0.26 * Math.sin(y * 1.45 + t * 0.62) +
    0.14 * Math.cos((x + y) * 1.15 - t * 0.44);
  const wy =
    y +
    0.26 * Math.cos(x * 1.38 - t * 0.56) +
    0.14 * Math.sin((x - y) * 1.12 + t * 0.48);

  const ix = Math.floor(wx);
  const iy = Math.floor(wy);
  const fx = wx - ix;
  const fy = wy - iy;

  let d1 = 99;
  let d2 = 99;

  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const cx = ix + ox;
      const cy = iy + oy;
      // Deterministic pseudo-random seed per cell
      const h1 = Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453123;
      const h2 = Math.sin(cx * 269.5 + cy * 183.3) * 43758.5453123;
      const rx = h1 - Math.floor(h1);
      const ry = h2 - Math.floor(h2);

      // Gently animate each Voronoi caustic nucleus in a smooth Lissajous orbit
      const px = ox + 0.5 + 0.38 * Math.sin(t * 0.65 + rx * 6.2831853) - fx;
      const py = oy + 0.5 + 0.38 * Math.cos(t * 0.58 + ry * 6.2831853) - fy;
      const distSq = px * px + py * py;

      if (distSq < d1) {
        d2 = d1;
        d1 = distSq;
      } else if (distSq < d2) {
        d2 = distSq;
      }
    }
  }

  // Distance to cell ridge (0 exactly on shimmering caustic web line, larger inside water cell)
  const edge = Math.sqrt(d2) - Math.sqrt(d1);
  return Math.exp(-edge * 6.2);
}

/**
 * Renders a restrained, softly blurred, album-colored shimmering pool-caustic frame
 * directly into a low-res canvas (e.g. 200x112). GPU bilinear upscaling produces silky
 * blur with zero CSS blur FBO cost on Android WebView.
 */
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
  const data = imageData.data;

  // Slowly drift album hue (±18 deg) for calm organic color breathing
  const hueDrift = Math.sin(timeSec * 0.16) * 18;
  const rawBase = hexToRgb(dominantColor);
  const deepTint = shiftHueColor(rawBase, hueDrift * 0.4, -0.18);
  const waterMid = shiftHueColor(rawBase, hueDrift, 0.02);
  const causticGlow = shiftHueColor(rawBase, hueDrift * 1.15 + 14, 0.28);

  const deepR = Math.max(10, Math.round(deepTint.r * 0.56));
  const deepG = Math.max(12, Math.round(deepTint.g * 0.56));
  const deepB = Math.max(16, Math.round(deepTint.b * 0.6));

  // Softly luminous, non-glaring caustic ribbon color tinted by the album
  const specR = Math.min(238, Math.round(causticGlow.r * 0.72 + 54));
  const specG = Math.min(238, Math.round(causticGlow.g * 0.72 + 54));
  const specB = Math.min(242, Math.round(causticGlow.b * 0.72 + 58));

  const aspect = width / height;
  const invW = 1 / width;
  const invH = 1 / height;

  for (let py = 0; py < height; py += 1) {
    const ny = py * invH;
    const wy = ny * 3.8;
    const dy = (ny - 0.48) * 1.15;
    const dy2 = dy * dy;

    for (let px = 0; px < width; px += 1) {
      const nx = px * invW;
      const wx = nx * 3.8 * aspect;

      // Primary pool-caustic cell network + offset secondary interference web (Image-1 layered shimmer)
      const w1 = samplePoolCausticWeb(wx, wy, timeSec * 0.68);
      const w2 = samplePoolCausticWeb(wx * 1.48 + 3.7, wy * 1.48 - 2.1, -timeSec * 0.48 + 4.3);

      // Gentle swell beneath the caustic ribbons so water depth reads clearly
      const swell =
        0.5 +
        0.5 *
          Math.sin(wx * 0.9 + timeSec * 0.35 + Math.cos(wy * 1.1 - timeSec * 0.28));

      // Combine layered shimmering ribbons with soft restraint (never glaringly bright)
      const ribbon = Math.min(1, w1 * 0.72 + w2 * 0.52);
      const shaped = ribbon * ribbon * 0.78 + ribbon * 0.22;

      const dx = (nx - 0.5) * 1.12;
      const vig = Math.max(0.55, Math.min(1, 1.06 - (dx * dx + dy2) * 0.46));

      const bodyMix = (0.34 + swell * 0.32) * vig;
      const ribMix = Math.min(0.46, shaped * 0.5 * vig);

      const rCol = deepR + (waterMid.r - deepR) * bodyMix;
      const gCol = deepG + (waterMid.g - deepG) * bodyMix;
      const bCol = deepB + (waterMid.b - deepB) * bodyMix;

      const idx = (py * width + px) * 4;
      data[idx] = Math.min(255, Math.round(rCol * (1 - ribMix) + specR * ribMix));
      data[idx + 1] = Math.min(255, Math.round(gCol * (1 - ribMix) + specG * ribMix));
      data[idx + 2] = Math.min(255, Math.round(bCol * (1 - ribMix) + specB * ribMix));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imageData, 0, 0);
}
