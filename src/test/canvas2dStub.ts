/**
 * Test-only Canvas 2D implementation for jsdom.
 *
 * jsdom intentionally does not implement `HTMLCanvasElement.prototype.getContext`
 * and logs a noisy "Not implemented" error for every canvas renderer mount.
 * Instead of returning `null` (which would skip all drawing code and hide
 * regressions), this stub provides a deterministic in-memory 2D context that:
 *   - records every drawing call with its arguments and paint state,
 *   - supports gradients (linear / radial / conic) with real color stops,
 *   - keeps a real RGBA pixel buffer for putImageData/getImageData/createImageData,
 *   - rasterizes solid & gradient fillRect/clearRect and canvas-to-canvas drawImage.
 *
 * It is installed once by `src/test/setup.ts`, reset before/after every test,
 * and restored to the original jsdom descriptor after each test file.
 */

export interface CanvasCallRecord {
  name: string;
  args: unknown[];
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  filter: string;
  result?: unknown;
}

export interface CanvasGradientStop {
  offset: number;
  color: string;
}

export interface TestCanvasGradient {
  kind: 'linear' | 'radial' | 'conic';
  args: number[];
  stops: CanvasGradientStop[];
  addColorStop(offset: number, color: string): void;
}

export interface TestCanvasSurface {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  data: Uint8ClampedArray;
  calls: CanvasCallRecord[];
  context: CanvasRenderingContext2D;
}

type Rgba = [number, number, number, number];

interface RenderState {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  filter: string;
  font: string;
  textAlign: string;
  textBaseline: string;
  lineCap: string;
  lineJoin: string;
  globalCompositeOperation: string;
  shadowBlur: number;
  shadowColor: string;
  shadowOffsetX: number;
  shadowOffsetY: number;
  lineDash: number[];
  lineDashOffset: number;
}

let surfaces = new Map<HTMLCanvasElement, TestCanvasSurface>();
let originalGetContextDescriptor: PropertyDescriptor | undefined;
let installed = false;
interface ParsedGradientStop {
  offset: number;
  rgba: Rgba;
}
const gradientStopCache = new WeakMap<
  TestCanvasGradient,
  { count: number; stops: ParsedGradientStop[] }
>();

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

function parseColor(value: unknown): Rgba | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toLowerCase();
  if (!raw) return null;
  if (raw === 'transparent') return [0, 0, 0, 0];

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (/^[0-9a-f]{3}$/.test(hex)) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
        255,
      ];
    }
    if (/^[0-9a-f]{4}$/.test(hex)) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
        Number.parseInt(hex[3] + hex[3], 16),
      ];
    }
    if (/^[0-9a-f]{6}$/.test(hex)) {
      return [
        Number.parseInt(hex.slice(0, 2), 16),
        Number.parseInt(hex.slice(2, 4), 16),
        Number.parseInt(hex.slice(4, 6), 16),
        255,
      ];
    }
    if (/^[0-9a-f]{8}$/.test(hex)) {
      return [
        Number.parseInt(hex.slice(0, 2), 16),
        Number.parseInt(hex.slice(2, 4), 16),
        Number.parseInt(hex.slice(4, 6), 16),
        Number.parseInt(hex.slice(6, 8), 16),
      ];
    }
    return null;
  }

  const match = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(raw);
  if (!match) return null;
  return [
    clampByte(Number(match[1])),
    clampByte(Number(match[2])),
    clampByte(Number(match[3])),
    clampByte((match[4] === undefined ? 1 : Number(match[4])) * 255),
  ];
}

function isTestGradient(value: unknown): value is TestCanvasGradient {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'kind' in value &&
      'stops' in value &&
      Array.isArray((value as TestCanvasGradient).stops),
  );
}

function getParsedStops(gradient: TestCanvasGradient): ParsedGradientStop[] {
  const cached = gradientStopCache.get(gradient);
  if (cached && cached.count === gradient.stops.length) return cached.stops;
  const parsed = gradient.stops
    .map((stop, index) => ({
      index,
      offset: stop.offset,
      rgba: parseColor(stop.color),
    }))
    .filter(
      (stop): stop is { index: number; offset: number; rgba: Rgba } => stop.rgba !== null,
    )
    .sort((a, b) => a.offset - b.offset || a.index - b.index)
    .map(({ offset, rgba }) => ({ offset, rgba }));
  gradientStopCache.set(gradient, { count: gradient.stops.length, stops: parsed });
  return parsed;
}

function sampleGradient(gradient: TestCanvasGradient, x: number, y: number): Rgba | null {
  const stops = getParsedStops(gradient);
  if (stops.length === 0) return null;

  let t = 0;
  if (gradient.kind === 'linear') {
    const [x0, y0, x1, y1] = gradient.args;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    t = lenSq > 0 ? ((x - x0) * dx + (y - y0) * dy) / lenSq : 0;
  } else if (gradient.kind === 'radial') {
    const [, , r0, x1, y1, r1] = gradient.args;
    const dist = Math.hypot(x - x1, y - y1);
    t = r1 !== r0 ? (dist - r0) / (r1 - r0) : 0;
  } else {
    const [startAngle, cx, cy] = gradient.args;
    const angle = Math.atan2(y - cy, x - cx) - startAngle;
    const twoPi = Math.PI * 2;
    const normalized = ((angle % twoPi) + twoPi) % twoPi;
    t = normalized / twoPi;
  }
  t = Math.max(0, Math.min(1, t));

  if (t <= stops[0].offset) return stops[0].rgba;
  if (t >= stops[stops.length - 1].offset) return stops[stops.length - 1].rgba;

  for (let i = 0; i < stops.length - 1; i += 1) {
    const from = stops[i];
    const to = stops[i + 1];
    if (t >= from.offset && t <= to.offset) {
      const span = to.offset - from.offset;
      const local = span > 0 ? (t - from.offset) / span : 0;
      const a = from.rgba;
      const b = to.rgba;
      return [
        clampByte(a[0] + (b[0] - a[0]) * local),
        clampByte(a[1] + (b[1] - a[1]) * local),
        clampByte(a[2] + (b[2] - a[2]) * local),
        clampByte(a[3] + (b[3] - a[3]) * local),
      ];
    }
  }
  return stops[stops.length - 1].rgba;
}

function syncSurfaceSize(surface: TestCanvasSurface): void {
  const nextWidth = Math.max(0, Math.floor(Number(surface.canvas.width) || 0));
  const nextHeight = Math.max(0, Math.floor(Number(surface.canvas.height) || 0));
  if (nextWidth === surface.width && nextHeight === surface.height) return;
  surface.width = nextWidth;
  surface.height = nextHeight;
  surface.data = new Uint8ClampedArray(nextWidth * nextHeight * 4);
}

function writePixel(surface: TestCanvasSurface, x: number, y: number, color: Rgba): void {
  if (x < 0 || y < 0 || x >= surface.width || y >= surface.height) return;
  const srcA = color[3] / 255;
  if (srcA <= 0) return;
  const idx = (y * surface.width + x) * 4;
  const dstA = surface.data[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) {
    surface.data[idx] = 0;
    surface.data[idx + 1] = 0;
    surface.data[idx + 2] = 0;
    surface.data[idx + 3] = 0;
    return;
  }
  surface.data[idx] = clampByte(
    (color[0] * srcA + surface.data[idx] * dstA * (1 - srcA)) / outA,
  );
  surface.data[idx + 1] = clampByte(
    (color[1] * srcA + surface.data[idx + 1] * dstA * (1 - srcA)) / outA,
  );
  surface.data[idx + 2] = clampByte(
    (color[2] * srcA + surface.data[idx + 2] * dstA * (1 - srcA)) / outA,
  );
  surface.data[idx + 3] = clampByte(outA * 255);
}

function createGradient(
  surface: TestCanvasSurface,
  kind: TestCanvasGradient['kind'],
  args: number[],
): TestCanvasGradient {
  const gradient: TestCanvasGradient = {
    kind,
    args,
    stops: [],
    addColorStop(offset: number, color: string) {
      gradient.stops.push({ offset, color });
    },
  };
  surface.calls.push({
    name:
      kind === 'linear'
        ? 'createLinearGradient'
        : kind === 'radial'
          ? 'createRadialGradient'
          : 'createConicGradient',
    args,
    fillStyle: null,
    strokeStyle: null,
    lineWidth: 0,
    globalAlpha: 0,
    filter: '',
    result: gradient,
  });
  return gradient;
}

function createContext(surface: TestCanvasSurface): CanvasRenderingContext2D {
  const state: RenderState = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    filter: 'none',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineCap: 'butt',
    lineJoin: 'miter',
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowColor: 'rgba(0, 0, 0, 0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineDash: [],
    lineDashOffset: 0,
  };
  const stack: RenderState[] = [];

  const record = (name: string, args: unknown[], result?: unknown): void => {
    surface.calls.push({
      name,
      args,
      fillStyle: state.fillStyle,
      strokeStyle: state.strokeStyle,
      lineWidth: state.lineWidth,
      globalAlpha: state.globalAlpha,
      filter: state.filter,
      ...(result !== undefined ? { result } : {}),
    });
  };

  const resolvePaintStyle = (style: unknown, x: number, y: number): Rgba | null => {
    if (isTestGradient(style)) return sampleGradient(style, x, y);
    return parseColor(style);
  };

  const fillRectPixels = (x: number, y: number, width: number, height: number): void => {
    syncSurfaceSize(surface);
    const startX = Math.max(0, Math.floor(x));
    const startY = Math.max(0, Math.floor(y));
    const endX = Math.min(surface.width, Math.ceil(x + width));
    const endY = Math.min(surface.height, Math.ceil(y + height));
    const gradient = isTestGradient(state.fillStyle) ? state.fillStyle : null;
    const area = (endX - startX) * (endY - startY);
    const stride = gradient && area > 200_000 ? 4 : 1;
    for (let py = startY; py < endY; py += stride) {
      const bandEndY = Math.min(endY, py + stride);
      for (let px = startX; px < endX; px += stride) {
        const paint = resolvePaintStyle(state.fillStyle, px + stride / 2, py + stride / 2);
        if (!paint) continue;
        const color: Rgba = [
          paint[0],
          paint[1],
          paint[2],
          clampByte(paint[3] * state.globalAlpha),
        ];
        const bandEndX = Math.min(endX, px + stride);
        for (let fillY = py; fillY < bandEndY; fillY += 1) {
          for (let fillX = px; fillX < bandEndX; fillX += 1) {
            writePixel(surface, fillX, fillY, color);
          }
        }
      }
    }
  };

  const clearRectPixels = (x: number, y: number, width: number, height: number): void => {
    syncSurfaceSize(surface);
    const startX = Math.max(0, Math.floor(x));
    const startY = Math.max(0, Math.floor(y));
    const endX = Math.min(surface.width, Math.ceil(x + width));
    const endY = Math.min(surface.height, Math.ceil(y + height));
    for (let py = startY; py < endY; py += 1) {
      for (let px = startX; px < endX; px += 1) {
        const idx = (py * surface.width + px) * 4;
        surface.data[idx] = 0;
        surface.data[idx + 1] = 0;
        surface.data[idx + 2] = 0;
        surface.data[idx + 3] = 0;
      }
    }
  };

  const makeImageData = (width: number, height: number): ImageData & {
    data: Uint8ClampedArray;
  } => ({
    data: new Uint8ClampedArray(Math.max(0, width) * Math.max(0, height) * 4),
    width: Math.max(0, width),
    height: Math.max(0, height),
    colorSpace: 'srgb',
  } as unknown as ImageData);

  const ctx: Record<string, unknown> = {};
  Object.defineProperties(ctx, {
    canvas: { value: surface.canvas, enumerable: true },
    fillStyle: {
      get: () => state.fillStyle,
      set: (value: unknown) => {
        state.fillStyle = value;
      },
      enumerable: true,
    },
    strokeStyle: {
      get: () => state.strokeStyle,
      set: (value: unknown) => {
        state.strokeStyle = value;
      },
      enumerable: true,
    },
    lineWidth: {
      get: () => state.lineWidth,
      set: (value: number) => {
        state.lineWidth = value;
      },
      enumerable: true,
    },
    globalAlpha: {
      get: () => state.globalAlpha,
      set: (value: number) => {
        state.globalAlpha = value;
      },
      enumerable: true,
    },
    filter: {
      get: () => state.filter,
      set: (value: string) => {
        state.filter = value;
      },
      enumerable: true,
    },
    font: {
      get: () => state.font,
      set: (value: string) => {
        state.font = value;
      },
      enumerable: true,
    },
    textAlign: {
      get: () => state.textAlign,
      set: (value: string) => {
        state.textAlign = value;
      },
      enumerable: true,
    },
    textBaseline: {
      get: () => state.textBaseline,
      set: (value: string) => {
        state.textBaseline = value;
      },
      enumerable: true,
    },
    lineCap: {
      get: () => state.lineCap,
      set: (value: string) => {
        state.lineCap = value;
      },
      enumerable: true,
    },
    lineJoin: {
      get: () => state.lineJoin,
      set: (value: string) => {
        state.lineJoin = value;
      },
      enumerable: true,
    },
    globalCompositeOperation: {
      get: () => state.globalCompositeOperation,
      set: (value: string) => {
        state.globalCompositeOperation = value;
      },
      enumerable: true,
    },
    shadowBlur: {
      get: () => state.shadowBlur,
      set: (value: number) => {
        state.shadowBlur = value;
      },
      enumerable: true,
    },
    shadowColor: {
      get: () => state.shadowColor,
      set: (value: string) => {
        state.shadowColor = value;
      },
      enumerable: true,
    },
    shadowOffsetX: {
      get: () => state.shadowOffsetX,
      set: (value: number) => {
        state.shadowOffsetX = value;
      },
      enumerable: true,
    },
    shadowOffsetY: {
      get: () => state.shadowOffsetY,
      set: (value: number) => {
        state.shadowOffsetY = value;
      },
      enumerable: true,
    },
    lineDashOffset: {
      get: () => state.lineDashOffset,
      set: (value: number) => {
        state.lineDashOffset = value;
      },
      enumerable: true,
    },
  });

  Object.assign(ctx, {
    save() {
      record('save', []);
      stack.push({
        ...state,
        lineDash: [...state.lineDash],
      });
    },
    restore() {
      record('restore', []);
      const previous = stack.pop();
      if (!previous) return;
      Object.assign(state, previous, { lineDash: [...previous.lineDash] });
    },
    beginPath() {
      record('beginPath', []);
    },
    closePath() {
      record('closePath', []);
    },
    moveTo(x: number, y: number) {
      record('moveTo', [x, y]);
    },
    lineTo(x: number, y: number) {
      record('lineTo', [x, y]);
    },
    arc(
      x: number,
      y: number,
      radius: number,
      startAngle: number,
      endAngle: number,
      counterclockwise?: boolean,
    ) {
      record(
        'arc',
        counterclockwise === undefined
          ? [x, y, radius, startAngle, endAngle]
          : [x, y, radius, startAngle, endAngle, counterclockwise],
      );
    },
    arcTo(x1: number, y1: number, x2: number, y2: number, radius: number) {
      record('arcTo', [x1, y1, x2, y2, radius]);
    },
    ellipse(
      x: number,
      y: number,
      radiusX: number,
      radiusY: number,
      rotation: number,
      startAngle: number,
      endAngle: number,
      counterclockwise?: boolean,
    ) {
      record('ellipse', [
        x,
        y,
        radiusX,
        radiusY,
        rotation,
        startAngle,
        endAngle,
        counterclockwise,
      ]);
    },
    rect(x: number, y: number, width: number, height: number) {
      record('rect', [x, y, width, height]);
    },
    roundRect(
      x: number,
      y: number,
      width: number,
      height: number,
      radii?: number | number[],
    ) {
      record('roundRect', [x, y, width, height, radii]);
    },
    clip() {
      record('clip', []);
    },
    fill() {
      record('fill', []);
    },
    stroke() {
      record('stroke', []);
    },
    clearRect(x: number, y: number, width: number, height: number) {
      record('clearRect', [x, y, width, height]);
      clearRectPixels(x, y, width, height);
    },
    fillRect(x: number, y: number, width: number, height: number) {
      record('fillRect', [x, y, width, height]);
      fillRectPixels(x, y, width, height);
    },
    strokeRect(x: number, y: number, width: number, height: number) {
      record('strokeRect', [x, y, width, height]);
    },
    fillText(text: string, x: number, y: number, maxWidth?: number) {
      record('fillText', [text, x, y, maxWidth]);
    },
    strokeText(text: string, x: number, y: number, maxWidth?: number) {
      record('strokeText', [text, x, y, maxWidth]);
    },
    measureText(text: string) {
      return { width: String(text).length * 6 } as TextMetrics;
    },
    drawImage(...args: unknown[]) {
      record('drawImage', args);
      const source = args[0];
      if (!(source instanceof HTMLCanvasElement)) return;
      const sourceSurface = surfaces.get(source);
      if (!sourceSurface) return;
      syncSurfaceSize(sourceSurface);
      syncSurfaceSize(surface);

      let sx = 0;
      let sy = 0;
      let sw = sourceSurface.width;
      let sh = sourceSurface.height;
      let dx = 0;
      let dy = 0;
      let dw = sw;
      let dh = sh;
      if (args.length === 3) {
        dx = Number(args[1]);
        dy = Number(args[2]);
      } else if (args.length === 5) {
        dx = Number(args[1]);
        dy = Number(args[2]);
        dw = Number(args[3]);
        dh = Number(args[4]);
      } else if (args.length >= 9) {
        sx = Number(args[1]);
        sy = Number(args[2]);
        sw = Number(args[3]);
        sh = Number(args[4]);
        dx = Number(args[5]);
        dy = Number(args[6]);
        dw = Number(args[7]);
        dh = Number(args[8]);
      } else {
        return;
      }
      if (sw <= 0 || sh <= 0 || dw === 0 || dh === 0) return;

      const startX = Math.max(0, Math.floor(dx));
      const startY = Math.max(0, Math.floor(dy));
      const endX = Math.min(surface.width, Math.ceil(dx + dw));
      const endY = Math.min(surface.height, Math.ceil(dy + dh));
      for (let py = startY; py < endY; py += 1) {
        const v = Math.max(0, Math.min(1, (py + 0.5 - dy) / dh));
        const srcY = Math.max(0, Math.min(sourceSurface.height - 1, Math.floor(sy + v * sh)));
        for (let px = startX; px < endX; px += 1) {
          const u = Math.max(0, Math.min(1, (px + 0.5 - dx) / dw));
          const srcX = Math.max(0, Math.min(sourceSurface.width - 1, Math.floor(sx + u * sw)));
          const srcIdx = (srcY * sourceSurface.width + srcX) * 4;
          writePixel(surface, px, py, [
            sourceSurface.data[srcIdx],
            sourceSurface.data[srcIdx + 1],
            sourceSurface.data[srcIdx + 2],
            sourceSurface.data[srcIdx + 3],
          ]);
        }
      }
    },
    createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
      return createGradient(surface, 'linear', [x0, y0, x1, y1]);
    },
    createRadialGradient(
      x0: number,
      y0: number,
      r0: number,
      x1: number,
      y1: number,
      r1: number,
    ) {
      return createGradient(surface, 'radial', [x0, y0, r0, x1, y1, r1]);
    },
    createConicGradient(startAngle: number, x: number, y: number) {
      return createGradient(surface, 'conic', [startAngle, x, y]);
    },
    createImageData(width: number, height: number) {
      const imageData = makeImageData(Math.floor(width), Math.floor(height));
      record('createImageData', [width, height], imageData);
      return imageData;
    },
    getImageData(sx: number, sy: number, sw: number, sh: number) {
      record('getImageData', [sx, sy, sw, sh]);
      syncSurfaceSize(surface);
      const out = makeImageData(sw, sh);
      for (let row = 0; row < sh; row += 1) {
        const srcY = sy + row;
        if (srcY < 0 || srcY >= surface.height) continue;
        for (let col = 0; col < sw; col += 1) {
          const srcX = sx + col;
          if (srcX < 0 || srcX >= surface.width) continue;
          const srcIdx = (srcY * surface.width + srcX) * 4;
          const dstIdx = (row * sw + col) * 4;
          out.data[dstIdx] = surface.data[srcIdx];
          out.data[dstIdx + 1] = surface.data[srcIdx + 1];
          out.data[dstIdx + 2] = surface.data[srcIdx + 2];
          out.data[dstIdx + 3] = surface.data[srcIdx + 3];
        }
      }
      return out;
    },
    putImageData(imageData: ImageData, dx: number, dy: number) {
      record('putImageData', [imageData, dx, dy]);
      syncSurfaceSize(surface);
      const source = imageData.data;
      for (let row = 0; row < imageData.height; row += 1) {
        const dstY = dy + row;
        if (dstY < 0 || dstY >= surface.height) continue;
        for (let col = 0; col < imageData.width; col += 1) {
          const dstX = dx + col;
          if (dstX < 0 || dstX >= surface.width) continue;
          const srcIdx = (row * imageData.width + col) * 4;
          const dstIdx = (dstY * surface.width + dstX) * 4;
          surface.data[dstIdx] = source[srcIdx];
          surface.data[dstIdx + 1] = source[srcIdx + 1];
          surface.data[dstIdx + 2] = source[srcIdx + 2];
          surface.data[dstIdx + 3] = source[srcIdx + 3];
        }
      }
    },
    setLineDash(segments: number[]) {
      state.lineDash = [...segments];
      record('setLineDash', [segments]);
    },
    getLineDash() {
      return [...state.lineDash];
    },
    translate(x: number, y: number) {
      record('translate', [x, y]);
    },
    rotate(angle: number) {
      record('rotate', [angle]);
    },
    scale(x: number, y: number) {
      record('scale', [x, y]);
    },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      record('transform', [a, b, c, d, e, f]);
    },
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      record('setTransform', [a, b, c, d, e, f]);
    },
    resetTransform() {
      record('resetTransform', []);
    },
    isPointInPath() {
      return false;
    },
    createPattern() {
      return null;
    },
  });

  return ctx as unknown as CanvasRenderingContext2D;
}

function ensureSurface(canvas: HTMLCanvasElement): TestCanvasSurface {
  const existing = surfaces.get(canvas);
  if (existing) {
    syncSurfaceSize(existing);
    return existing;
  }
  const width = Math.max(0, Math.floor(Number(canvas.width) || 0));
  const height = Math.max(0, Math.floor(Number(canvas.height) || 0));
  const surface: TestCanvasSurface = {
    canvas,
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
    calls: [],
    context: null as unknown as CanvasRenderingContext2D,
  };
  surface.context = createContext(surface);
  surfaces.set(canvas, surface);
  return surface;
}

export function installCanvas2DTestStub(): void {
  if (installed || typeof HTMLCanvasElement === 'undefined') return;
  originalGetContextDescriptor = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    'getContext',
  );
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value: function getContext(this: HTMLCanvasElement, contextId: string) {
      if (contextId !== '2d') return null;
      return ensureSurface(this).context;
    },
  });
  installed = true;
}

export function uninstallCanvas2DTestStub(): void {
  if (!installed || typeof HTMLCanvasElement === 'undefined') return;
  if (originalGetContextDescriptor) {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      'getContext',
      originalGetContextDescriptor,
    );
  } else {
    delete (HTMLCanvasElement.prototype as unknown as { getContext?: unknown }).getContext;
  }
  originalGetContextDescriptor = undefined;
  installed = false;
  surfaces = new Map();
}

export function resetCanvas2DTestState(): void {
  surfaces = new Map();
}

export function getCanvasSurface(canvas: HTMLCanvasElement): TestCanvasSurface | undefined {
  const surface = surfaces.get(canvas);
  if (surface) syncSurfaceSize(surface);
  return surface;
}

export function getCanvasCalls(
  canvas: HTMLCanvasElement,
  name?: string,
): CanvasCallRecord[] {
  const surface = surfaces.get(canvas);
  if (!surface) return [];
  return name ? surface.calls.filter((call) => call.name === name) : surface.calls.slice();
}

export function getCanvasPixels(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const surface = surfaces.get(canvas);
  if (!surface) {
    throw new Error('Canvas has no recorded 2D surface; getContext("2d") was never called');
  }
  syncSurfaceSize(surface);
  return surface.data.slice();
}

export function getCanvasPixel(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
): [number, number, number, number] {
  const surface = surfaces.get(canvas);
  if (!surface) {
    throw new Error('Canvas has no recorded 2D surface; getContext("2d") was never called');
  }
  syncSurfaceSize(surface);
  if (x < 0 || y < 0 || x >= surface.width || y >= surface.height) {
    throw new RangeError(`Pixel (${x}, ${y}) outside ${surface.width}x${surface.height} canvas`);
  }
  const idx = (y * surface.width + x) * 4;
  return [
    surface.data[idx],
    surface.data[idx + 1],
    surface.data[idx + 2],
    surface.data[idx + 3],
  ];
}
