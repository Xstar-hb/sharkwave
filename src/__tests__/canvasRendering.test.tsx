import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AmbientVinylDisc } from '../components/stage/AmbientVinylDisc';
import { deriveAtmosphereFromHex, hexToRgbTuple } from '../lib/albumAtmosphere';
import { paintHalfVinylRotor } from '../lib/splashRotorPainter';
import { paintAlbumCloudAttachment } from '../lib/vinylCloudAttachment';
import {
  paintVinylGrooveDisc,
  paintVinylLightingCanvas,
} from '../lib/vinylSurfaceRenderer';
import { renderWaterCausticFrame } from '../lib/waterCausticRenderer';
import {
  getCanvasCalls,
  getCanvasPixel,
  getCanvasPixels,
  getCanvasSurface,
  type TestCanvasGradient,
} from '../test/canvas2dStub';

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function get2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Expected the test 2D canvas context to be available');
  return ctx;
}

function gradientFromCall(call: { result?: unknown }): TestCanvasGradient {
  expect(call.result).toMatchObject({ kind: expect.any(String) });
  return call.result as TestCanvasGradient;
}

function expectNumbersClose(actual: unknown[], expected: number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => {
    expect(actual[index]).toBeCloseTo(value, 6);
  });
}

describe('Canvas rendering regressions', () => {
  it('pixel-backs isolated 2D contexts and records per-canvas drawing calls', () => {
    const canvasA = makeCanvas(4, 4);
    const canvasB = makeCanvas(4, 4);
    const ctxA = get2d(canvasA);
    expect(canvasA.getContext('2d')).toBe(ctxA);
    const ctxB = get2d(canvasB);
    expect(ctxB).not.toBe(ctxA);

    ctxA.fillStyle = '#102030';
    ctxA.fillRect(0, 0, 2, 2);
    expect(getCanvasCalls(canvasA, 'fillRect')).toEqual([
      expect.objectContaining({ args: [0, 0, 2, 2], fillStyle: '#102030' }),
    ]);
    expect(getCanvasCalls(canvasB, 'fillRect')).toHaveLength(0);
    expect(getCanvasPixel(canvasA, 0, 0)).toEqual([16, 32, 48, 255]);
    expect(getCanvasPixel(canvasA, 3, 3)).toEqual([0, 0, 0, 0]);
    expect(getCanvasPixel(canvasB, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(canvasA.getContext('webgl')).toBeNull();
    expect(getCanvasSurface(canvasA)).toBeDefined();
  });

  it('renderWaterCausticFrame writes deterministic album-tinted RGBA pixels and reuses cached ImageData', () => {
    const canvas = makeCanvas(240, 135);
    const ctx = get2d(canvas);

    renderWaterCausticFrame(ctx, 240, 135, 0.5, '#b84245');
    expect(getCanvasCalls(canvas, 'createImageData')).toEqual([
      expect.objectContaining({ args: [240, 135] }),
    ]);
    const firstPuts = getCanvasCalls(canvas, 'putImageData');
    expect(firstPuts).toHaveLength(1);
    expect(firstPuts[0].args.slice(1)).toEqual([0, 0]);
    expect(firstPuts[0].args[0]).toMatchObject({ width: 240, height: 135 });

    const firstPixels = getCanvasPixels(canvas);
    expect(firstPixels).toHaveLength(240 * 135 * 4);
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    const colors = new Set<number>();
    for (let i = 0; i < firstPixels.length; i += 4) {
      expect(firstPixels[i + 3]).toBe(255);
      sumR += firstPixels[i];
      sumG += firstPixels[i + 1];
      sumB += firstPixels[i + 2];
      colors.add(
        (firstPixels[i] << 16) | (firstPixels[i + 1] << 8) | firstPixels[i + 2],
      );
    }
    const pixelCount = firstPixels.length / 4;
    expect(colors.size).toBeGreaterThan(64);
    // #b84245 is red-dominant; the caustic plumes must preserve that hue.
    expect(sumR / pixelCount).toBeGreaterThan(sumG / pixelCount);
    expect(sumR / pixelCount).toBeGreaterThan(sumB / pixelCount);

    // Same timestamp + same dimensions -> identical pixels and cached ImageData.
    renderWaterCausticFrame(ctx, 240, 135, 0.5, '#b84245');
    expect(getCanvasPixels(canvas)).toEqual(firstPixels);
    expect(getCanvasCalls(canvas, 'createImageData')).toHaveLength(1);
    expect(getCanvasCalls(canvas, 'putImageData')).toHaveLength(2);

    // Advancing time animates the fluid plumes without reallocating ImageData.
    renderWaterCausticFrame(ctx, 240, 135, 4.5, '#b84245');
    expect(getCanvasPixels(canvas)).not.toEqual(firstPixels);
    expect(getCanvasCalls(canvas, 'createImageData')).toHaveLength(1);
    expect(getCanvasCalls(canvas, 'putImageData')).toHaveLength(3);

    // Invalid dimensions are rejected before allocating or writing pixels.
    renderWaterCausticFrame(ctx, 0, 135, 1, '#b84245');
    expect(getCanvasCalls(canvas, 'createImageData')).toHaveLength(1);
    expect(getCanvasCalls(canvas, 'putImageData')).toHaveLength(3);
  });

  it('paintVinylGrooveDisc paints deterministic multi-band grooves, partial arcs and 520 grain specks', () => {
    const canvas = makeCanvas(896, 896);
    paintVinylGrooveDisc(canvas, 896);

    expect(getCanvasCalls(canvas, 'clearRect')).toEqual([
      expect.objectContaining({ args: [0, 0, 896, 896] }),
    ]);
    const arcs = getCanvasCalls(canvas, 'arc');
    const strokes = getCanvasCalls(canvas, 'stroke');
    expect(arcs.length).toBeGreaterThan(150);
    expect(strokes).toHaveLength(arcs.length);
    const outerRadius = 896 * 0.492;
    for (const arc of arcs) {
      const radius = arc.args[2] as number;
      expect(radius).toBeGreaterThan(outerRadius * 0.5);
      expect(radius).toBeLessThanOrEqual(outerRadius);
    }
    // Smooth track-gap rings use 2.6px stroke and partial arcs end mid-circle.
    expect(
      strokes.some(
        (call) =>
          call.strokeStyle === 'rgba(0, 0, 0, 0.56)' &&
          Math.abs((call.lineWidth as number) - 2.6) < 1e-9,
      ),
    ).toBe(true);
    const partialArcs = arcs.filter(
      (call) => Math.abs((call.args[4] as number) - (call.args[3] as number)) < Math.PI * 2,
    );
    expect(partialArcs.length).toBeGreaterThanOrEqual(48);

    const grains = getCanvasCalls(canvas, 'fillRect');
    expect(grains).toHaveLength(520);
    for (const grain of grains) {
      expect(grain.args[2]).toBeCloseTo(1.3, 5);
      expect(grain.args[3]).toBeCloseTo(1.3, 5);
      const x = grain.args[0] as number;
      const y = grain.args[1] as number;
      expect(Math.hypot(x - 448, y - 448)).toBeLessThanOrEqual(outerRadius);
    }
    const grainStyles = new Set(grains.map((grain) => grain.fillStyle));
    expect(grainStyles.size).toBeGreaterThan(10);
    expect(
      Array.from(grainStyles).some(
        (style) => typeof style === 'string' && style.startsWith('rgba(255, 255, 255,'),
      ),
    ).toBe(true);
    expect(
      Array.from(grainStyles).some(
        (style) => typeof style === 'string' && style.startsWith('rgba(0, 0, 0,'),
      ),
    ).toBe(true);

    // Seed is fixed: a second paint on a fresh canvas produces identical geometry/colors.
    const secondCanvas = makeCanvas(896, 896);
    paintVinylGrooveDisc(secondCanvas, 896);
    const serialize = (calls: ReturnType<typeof getCanvasCalls>) =>
      calls.map((call) => [call.name, call.args, call.strokeStyle, call.fillStyle, call.lineWidth]);
    expect(serialize(getCanvasCalls(secondCanvas))).toEqual(serialize(getCanvasCalls(canvas)));
  });

  it('paintVinylLightingCanvas paints album-tinted conic fans, rim glow and label ring, with radial fallback', () => {
    const atmosphere = deriveAtmosphereFromHex('#2f6b48');
    expect(atmosphere.isMonochrome).toBe(false);
    const sheenRgb = hexToRgbTuple(atmosphere.sheen);
    const accentRgb = hexToRgbTuple(atmosphere.accent);
    const crestRgb = accentRgb.map((value) => Math.min(255, Math.round(value + 34)));
    const canvas = makeCanvas(896, 896);

    paintVinylLightingCanvas(canvas, atmosphere, 896);
    expect(getCanvasCalls(canvas, 'clearRect')).toEqual([
      expect.objectContaining({ args: [0, 0, 896, 896] }),
    ]);
    expect(getCanvasCalls(canvas, 'createRadialGradient')).toHaveLength(3);
    const conicCalls = getCanvasCalls(canvas, 'createConicGradient');
    expect(conicCalls).toHaveLength(1);
    expect(conicCalls[0].args).toEqual([-0.18, 448, 448]);
    const conicGradient = gradientFromCall(conicCalls[0]);
    expect(conicGradient.kind).toBe('conic');
    expect(conicGradient.stops).toHaveLength(18);
    expect(conicGradient.stops[0]).toEqual({ offset: 0, color: 'rgba(2, 3, 5, 0.62)' });
    expect(conicGradient.stops[1]).toEqual({
      offset: 0.08,
      color: `rgba(${sheenRgb.join(', ')}, 0.190)`,
    });
    expect(conicGradient.stops[3]).toEqual({
      offset: 0.155,
      color: `rgba(${crestRgb.join(', ')}, 0.580)`,
    });
    expect(conicGradient.stops[17]).toEqual({ offset: 1, color: 'rgba(2, 3, 5, 0.62)' });

    const fillRects = getCanvasCalls(canvas, 'fillRect');
    expect(fillRects).toHaveLength(2);
    expect(fillRects[0].args).toEqual([0, 0, 896, 896]);
    expect(fillRects[0].fillStyle).toBe(conicGradient);
    expect(gradientFromCall({ result: fillRects[1].fillStyle }).kind).toBe('radial');

    const arcs = getCanvasCalls(canvas, 'arc');
    expect(arcs.some((call) => (call.args[2] as number) === 896 * 0.492)).toBe(true);
    expect(arcs.some((call) => Math.abs((call.args[2] as number) - 896 * 0.492 * 0.575) < 1e-9)).toBe(
      true,
    );
    expect(getCanvasCalls(canvas, 'fill')).toHaveLength(2);
    const labelStroke = getCanvasCalls(canvas, 'stroke');
    expect(labelStroke).toHaveLength(1);
    expect(labelStroke[0].strokeStyle).toBe(`rgba(${accentRgb.join(', ')}, 0.220)`);
    expect(labelStroke[0].lineWidth).toBeCloseTo(1.1, 6);

    // Contexts without createConicGradient (older WebViews) use the radial glow fallback.
    const fallbackCanvas = makeCanvas(896, 896);
    const fallbackCtx = get2d(fallbackCanvas);
    delete (fallbackCtx as unknown as { createConicGradient?: unknown }).createConicGradient;
    paintVinylLightingCanvas(fallbackCanvas, atmosphere, 896);
    expect(getCanvasCalls(fallbackCanvas, 'createConicGradient')).toHaveLength(0);
    expect(getCanvasCalls(fallbackCanvas, 'createRadialGradient')).toHaveLength(4);
    const fallbackFills = getCanvasCalls(fallbackCanvas, 'fillRect');
    expect(fallbackFills).toHaveLength(2);
    const fallbackGlow = gradientFromCall({ result: fallbackFills[0].fillStyle });
    expect(fallbackGlow.kind).toBe('radial');
    expect(fallbackGlow.stops).toEqual([
      { offset: 0, color: `rgba(${sheenRgb.join(', ')}, 0.420)` },
      { offset: 1, color: 'rgba(0, 0, 0, 0)' },
    ]);
  });

  it('paintAlbumCloudAttachment renders feathered album mist, cover passes, and tainted-canvas recovery', () => {
    const atmosphere = deriveAtmosphereFromHex('#2f6b48');
    const mist = hexToRgbTuple(atmosphere.cloudMist);
    const sheen = hexToRgbTuple(atmosphere.sheen);
    const ambient = hexToRgbTuple(atmosphere.ambient);

    const canvas = makeCanvas(10, 10);
    paintAlbumCloudAttachment(canvas, null, atmosphere, false);
    expect(canvas.width).toBe(480);
    expect(canvas.height).toBe(300);
    expect(getCanvasCalls(canvas, 'clearRect')).toEqual([
      expect.objectContaining({ args: [0, 0, 480, 300] }),
    ]);
    const linearCalls = getCanvasCalls(canvas, 'createLinearGradient');
    expect(linearCalls).toHaveLength(1);
    expect(linearCalls[0].args).toEqual([0, 0, 480, 0]);
    const fallbackGradient = gradientFromCall(linearCalls[0]);
    expect(fallbackGradient.stops).toEqual([
      { offset: 0, color: `rgb(${mist.join(', ')})` },
      { offset: 0.65, color: `rgb(${sheen.join(', ')})` },
      { offset: 1, color: `rgb(${ambient.join(', ')})` },
    ]);
    expect(getCanvasCalls(canvas, 'fillRect')).toEqual([
      expect.objectContaining({ args: [0, 0, 480, 300], fillStyle: fallbackGradient }),
    ]);
    expect(getCanvasCalls(canvas, 'getImageData')).toEqual([
      expect.objectContaining({ args: [0, 0, 480, 300] }),
    ]);
    expect(getCanvasCalls(canvas, 'putImageData')).toHaveLength(1);

    const pixels = getCanvasPixels(canvas);
    expect(pixels).toHaveLength(480 * 300 * 4);
    expect(getCanvasPixel(canvas, 0, 150)[3]).toBe(0); // Album-side entry feather
    expect(getCanvasPixel(canvas, 479, 150)[3]).toBe(0); // Clear-UI cutoff near controls
    let visibleCount = 0;
    let coloredCount = 0;
    const alphaValues = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 0) {
        visibleCount += 1;
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 0) coloredCount += 1;
        alphaValues.add(pixels[i + 3]);
      }
    }
    expect(visibleCount).toBeGreaterThan(0);
    expect(visibleCount).toBeLessThan(480 * 300);
    expect(coloredCount).toBe(visibleCount);
    expect(alphaValues.size).toBeGreaterThan(20);

    // Portrait + loaded cover uses two filtered/bloomed drawImage passes with alpha 0.62.
    const portrait = makeCanvas(10, 10);
    const coverImg = {
      complete: true,
      naturalWidth: 64,
      naturalHeight: 64,
    } as unknown as HTMLImageElement;
    paintAlbumCloudAttachment(portrait, coverImg, atmosphere, true);
    expect(portrait.width).toBe(320);
    expect(portrait.height).toBe(420);
    expect(getCanvasCalls(portrait, 'createLinearGradient')).toHaveLength(0);
    const draws = getCanvasCalls(portrait, 'drawImage');
    expect(draws).toHaveLength(2);
    expect(draws[0].args[0]).toBe(coverImg);
    expectNumbersClose(draws[0].args.slice(1), [-19.2, -75.6, 358.4, 403.2]);
    expect(draws[0].filter).toBe('blur(9px) saturate(1.12)');
    expect(draws[0].globalAlpha).toBe(1);
    expect(draws[1].args[0]).toBe(coverImg);
    expectNumbersClose(draws[1].args.slice(1), [-6.4, -92.4, 332.8, 369.6]);
    expect(draws[1].filter).toBe('blur(2px)');
    expect(draws[1].globalAlpha).toBe(0.62);
    expect(getCanvasCalls(portrait, 'save')).toHaveLength(1);
    expect(getCanvasCalls(portrait, 'restore')).toHaveLength(1);
    const portraitRead = getCanvasCalls(portrait, 'getImageData');
    expect(portraitRead).toHaveLength(1);
    expect(portraitRead[0].filter).toBe('none');
    expect(portraitRead[0].globalAlpha).toBe(1);

    // A SecurityError from tainted getImageData recovers with an untainted mist fill and still sculpts.
    const tainted = makeCanvas(480, 300);
    const taintedCtx = get2d(tainted);
    const originalGetImageData = taintedCtx.getImageData.bind(taintedCtx);
    const getSpy = vi
      .spyOn(taintedCtx, 'getImageData')
      .mockImplementationOnce(() => {
        throw new DOMException('Tainted canvases may not be exported', 'SecurityError');
      })
      .mockImplementation(originalGetImageData);
    paintAlbumCloudAttachment(tainted, null, atmosphere, false);
    expect(getSpy).toHaveBeenCalledTimes(2);
    getSpy.mockRestore();
    const taintedCalls = getCanvasCalls(tainted);
    expect(taintedCalls.filter((call) => call.name === 'clearRect')).toHaveLength(2);
    const taintedFills = taintedCalls.filter((call) => call.name === 'fillRect');
    expect(taintedFills).toHaveLength(2);
    const taintedLinear = gradientFromCall(
      getCanvasCalls(tainted, 'createLinearGradient')[0],
    );
    expect(taintedLinear.stops).toEqual(fallbackGradient.stops);
    expect(taintedFills[0].fillStyle).toBe(taintedLinear);
    expect(taintedFills[1].fillStyle).toBe(`rgb(${mist.join(', ')})`);
    expect(getCanvasCalls(tainted, 'putImageData')).toHaveLength(1);
    expect(getCanvasPixel(tainted, 0, 150)[3]).toBe(0);
  });

  it('paintHalfVinylRotor samples a settled frame, synthesizes the left half, and returns true', () => {
    const source = makeCanvas(640, 360);
    const sourceCtx = get2d(source);
    sourceCtx.fillStyle = '#c58b64';
    sourceCtx.fillRect(0, 0, 640, 360);
    Object.defineProperties(source, {
      videoWidth: { value: 640, configurable: true },
      videoHeight: { value: 360, configurable: true },
      currentTime: { value: 2.5, configurable: true },
      ended: { value: false, configurable: true },
    });

    const rotor = makeCanvas(10, 10);
    const sampled = paintHalfVinylRotor(rotor, source as unknown as HTMLVideoElement);
    expect(sampled).toBe(true);
    expect(rotor.width).toBe(720);
    expect(rotor.height).toBe(720);

    const drawCalls = getCanvasCalls(rotor, 'drawImage');
    expect(drawCalls).toHaveLength(1);
    expect(drawCalls[0].args).toEqual([
      source,
      640 * (52.583 / 100),
      360 * (36.921 / 100) - 360 * (27.894 / 100),
      640 * (17.344 / 100),
      360 * (27.894 / 100) * 2,
      360,
      0,
      360,
      720,
    ]);
    expect(getCanvasCalls(rotor, 'getImageData')).toEqual([
      expect.objectContaining({ args: [0, 0, 720, 720] }),
    ]);
    const puts = getCanvasCalls(rotor, 'putImageData');
    expect(puts).toHaveLength(1);
    expect(puts[0].args.slice(1)).toEqual([0, 0]);
    expect(getCanvasCalls(rotor, 'fillRect')).toHaveLength(1);
    expect(getCanvasCalls(rotor, 'createRadialGradient')).toHaveLength(0);

    // Right half comes from sampled copper frame; left half is synthesized with the same copper hue.
    const rightPixel = getCanvasPixel(rotor, 540, 360);
    const leftPixel = getCanvasPixel(rotor, 180, 360);
    for (const pixel of [rightPixel, leftPixel]) {
      expect(pixel[3]).toBe(255);
      expect(pixel[0]).toBeGreaterThan(pixel[1]);
      expect(pixel[1]).toBeGreaterThan(pixel[2]);
      expect(pixel[0]).toBeGreaterThan(120);
    }
    expect(leftPixel[0]).toBeLessThanOrEqual(rightPixel[0] + 2);
  });

  it('AmbientVinylDisc crossfades and repaints the inactive lighting canvas when the album palette changes', () => {
    const green = deriveAtmosphereFromHex('#2f6b48');
    const blue = deriveAtmosphereFromHex('#2f5b9c');
    expect(green.isMonochrome).toBe(false);
    expect(blue.isMonochrome).toBe(false);
    const greenSheen = hexToRgbTuple(green.sheen).join(', ');
    const blueSheen = hexToRgbTuple(blue.sheen).join(', ');

    const { container, rerender } = render(
      <AmbientVinylDisc isPlaying={false} atmosphere={green} />,
    );
    const canvases = Array.from(container.querySelectorAll('canvas')) as HTMLCanvasElement[];
    expect(canvases).toHaveLength(3);
    expect(canvases[0].style.opacity).toBe('1');
    expect(canvases[1].style.opacity).toBe('0');
    expect(getCanvasCalls(canvases[0], 'createConicGradient')).toHaveLength(1);
    expect(getCanvasCalls(canvases[1], 'createConicGradient')).toHaveLength(1);
    const greenStops = gradientFromCall(
      getCanvasCalls(canvases[0], 'createConicGradient')[0],
    ).stops;
    expect(greenStops[1].color).toContain(`rgba(${greenSheen}, 0.190)`);

    rerender(<AmbientVinylDisc isPlaying={false} atmosphere={blue} />);
    expect(getCanvasCalls(canvases[0], 'createConicGradient')).toHaveLength(1);
    expect(getCanvasCalls(canvases[1], 'createConicGradient')).toHaveLength(2);
    const blueStops = gradientFromCall(
      getCanvasCalls(canvases[1], 'createConicGradient')[1],
    ).stops;
    expect(blueStops[1].color).toContain(`rgba(${blueSheen}, 0.190)`);
    expect(canvases[0].style.opacity).toBe('0');
    expect(canvases[1].style.opacity).toBe('1');
  });
});
