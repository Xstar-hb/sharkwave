import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerStore } from '../store/usePlayerStore';
import type { PlayMode, Track } from '../types/music';

function makeTrack(id: string, duration = 180): Track {
  return {
    id,
    title: `Track ${id}`,
    artist: 'Test Artist',
    album: 'Test Album',
    artwork: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>',
    duration,
    platform: 'demo',
  };
}

function makeQueue(count: number): Track[] {
  return Array.from({ length: count }, (_, index) => makeTrack(`t${index}`));
}

function seedQueue(queue: Track[], queueIndex: number, playMode: PlayMode = 'shuffle') {
  const currentTrack =
    queueIndex >= 0 && queueIndex < queue.length ? queue[queueIndex] : null;
  usePlayerStore.setState({
    queue,
    queueIndex,
    currentTrack,
    currentTime: 42,
    duration: currentTrack?.duration ?? 0,
    isPlaying: false,
    playMode,
    statusMessage: 'stale',
  });
}

describe('usePlayerStore nextTrack shuffle regression', () => {
  beforeEach(() => {
    localStorage.clear();
    usePlayerStore.setState({
      currentTrack: null,
      currentCardId: null,
      queue: [],
      queueIndex: -1,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      playMode: 'shuffle',
      statusMessage: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('samples every remaining index with equal probability when current is the first index', () => {
    const queue = makeQueue(3);
    const current = 0;
    const samples = 300;
    const spy = vi.spyOn(Math, 'random');
    const counts = new Map<number, number>();

    for (let i = 0; i < samples; i += 1) {
      seedQueue(queue, current, 'shuffle');
      spy.mockReturnValue((i + 0.5) / samples);
      usePlayerStore.getState().nextTrack();
      const state = usePlayerStore.getState();
      expect(state.queueIndex).not.toBe(current);
      expect(state.currentTrack?.id).toBe(queue[state.queueIndex].id);
      counts.set(state.queueIndex, (counts.get(state.queueIndex) ?? 0) + 1);
    }

    expect(spy).toHaveBeenCalledTimes(samples);
    expect(Object.fromEntries(counts)).toEqual({ 1: 150, 2: 150 });
  });

  it('excludes the valid current index for middle/last/first positions at sampling boundaries', () => {
    const queue = makeQueue(4);
    const eps = 1e-9;
    const cases: Array<{ current: number; random: number; expected: number }> = [
      { current: 1, random: 0, expected: 0 },
      { current: 1, random: 1 / 3 - eps, expected: 0 },
      { current: 1, random: 1 / 3, expected: 2 },
      { current: 1, random: 2 / 3 - eps, expected: 2 },
      { current: 1, random: 2 / 3, expected: 3 },
      { current: 1, random: 0.999999, expected: 3 },
      { current: 0, random: 0, expected: 1 },
      { current: 0, random: 1 / 3 - eps, expected: 1 },
      { current: 0, random: 1 / 3, expected: 2 },
      { current: 0, random: 2 / 3, expected: 3 },
      { current: 0, random: 0.999999, expected: 3 },
      { current: 3, random: 0, expected: 0 },
      { current: 3, random: 1 / 3 - eps, expected: 0 },
      { current: 3, random: 1 / 3, expected: 1 },
      { current: 3, random: 2 / 3 - eps, expected: 1 },
      { current: 3, random: 2 / 3, expected: 2 },
      { current: 3, random: 0.999999, expected: 2 },
    ];

    for (const { current, random, expected } of cases) {
      seedQueue(queue, current, 'shuffle');
      const spy = vi.spyOn(Math, 'random').mockReturnValue(random);
      usePlayerStore.getState().nextTrack();
      const state = usePlayerStore.getState();
      expect(state.queueIndex).toBe(expected);
      expect(state.queueIndex).not.toBe(current);
      expect(state.currentTrack?.id).toBe(queue[expected].id);
      expect(state.currentTime).toBe(0);
      expect(state.isPlaying).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    }
  });

  it('takes exactly one random sample and never retries even when the raw sample hits the current index', () => {
    const queue = makeQueue(4);
    seedQueue(queue, 1, 'shuffle');
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.25);

    usePlayerStore.getState().nextTrack();

    const state = usePlayerStore.getState();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(state.queueIndex).toBe(0);
    expect(state.currentTrack?.id).toBe('t0');
  });

  it('samples uniformly from the full queue when no valid current index is selected', () => {
    const queue = makeQueue(3);
    const invalidIndexes = [-1, 3, 99, Number.NaN, 1.5];

    for (const current of invalidIndexes) {
      const samples = 300;
      const spy = vi.spyOn(Math, 'random');
      const counts = new Map<number, number>();

      for (let i = 0; i < samples; i += 1) {
        seedQueue(queue, current, 'shuffle');
        spy.mockReturnValue((i + 0.5) / samples);
        usePlayerStore.getState().nextTrack();
        const state = usePlayerStore.getState();
        expect(state.queueIndex).toBeGreaterThanOrEqual(0);
        expect(state.queueIndex).toBeLessThan(queue.length);
        expect(state.currentTrack?.id).toBe(queue[state.queueIndex].id);
        counts.set(state.queueIndex, (counts.get(state.queueIndex) ?? 0) + 1);
      }

      expect(spy).toHaveBeenCalledTimes(samples);
      expect(Object.fromEntries(counts)).toEqual({ 0: 100, 1: 100, 2: 100 });
      spy.mockRestore();
    }
  });

  it('maps full-queue fallback boundaries to all indexes including both ends', () => {
    const queue = makeQueue(3);
    const eps = 1e-9;
    const cases: Array<{ random: number; expected: number }> = [
      { random: 0, expected: 0 },
      { random: 1 / 3 - eps, expected: 0 },
      { random: 1 / 3, expected: 1 },
      { random: 2 / 3 - eps, expected: 1 },
      { random: 2 / 3, expected: 2 },
      { random: 0.999999, expected: 2 },
    ];

    for (const { random, expected } of cases) {
      seedQueue(queue, -1, 'shuffle');
      const spy = vi.spyOn(Math, 'random').mockReturnValue(random);
      usePlayerStore.getState().nextTrack();
      const state = usePlayerStore.getState();
      expect(state.queueIndex).toBe(expected);
      expect(state.currentTrack?.id).toBe(queue[expected].id);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    }
  });

  it('keeps a single-track shuffle queue on that track without sampling', () => {
    const queue = [makeTrack('solo', 95)];
    seedQueue(queue, 0, 'shuffle');
    const spy = vi.spyOn(Math, 'random');

    usePlayerStore.getState().nextTrack();

    const state = usePlayerStore.getState();
    expect(spy).not.toHaveBeenCalled();
    expect(state.queueIndex).toBe(0);
    expect(state.currentTrack?.id).toBe('solo');
    expect(state.currentTime).toBe(0);
    expect(state.isPlaying).toBe(true);
  });

  it('moves to the only other track in a two-track shuffle queue with one sample', () => {
    const queue = makeQueue(2);
    for (const value of [0, 0.5, 0.999999]) {
      seedQueue(queue, 0, 'shuffle');
      const spy = vi.spyOn(Math, 'random').mockReturnValue(value);
      usePlayerStore.getState().nextTrack();
      expect(usePlayerStore.getState().queueIndex).toBe(1);
      expect(usePlayerStore.getState().currentTrack?.id).toBe('t1');
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();

      seedQueue(queue, 1, 'shuffle');
      const spyBack = vi.spyOn(Math, 'random').mockReturnValue(value);
      usePlayerStore.getState().nextTrack();
      expect(usePlayerStore.getState().queueIndex).toBe(0);
      expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');
      expect(spyBack).toHaveBeenCalledTimes(1);
      spyBack.mockRestore();
    }
  });

  it('leaves an empty queue untouched in shuffle mode without sampling', () => {
    seedQueue([], -1, 'shuffle');
    const before = usePlayerStore.getState();
    const spy = vi.spyOn(Math, 'random');

    usePlayerStore.getState().nextTrack();

    expect(spy).not.toHaveBeenCalled();
    expect(usePlayerStore.getState()).toBe(before);
    expect(usePlayerStore.getState().queueIndex).toBe(-1);
    expect(usePlayerStore.getState().currentTrack).toBeNull();
  });

  it('keeps sequence and loop-one behavior unchanged without sampling', () => {
    const queue = makeQueue(3);

    seedQueue(queue, 1, 'sequence');
    const sequenceSpy = vi.spyOn(Math, 'random');
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(2);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t2');
    expect(usePlayerStore.getState().currentTime).toBe(0);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');
    expect(sequenceSpy).not.toHaveBeenCalled();
    sequenceSpy.mockRestore();

    seedQueue(queue, 1, 'loop-one');
    const loopSpy = vi.spyOn(Math, 'random');
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t1');
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(loopSpy).not.toHaveBeenCalled();
    loopSpy.mockRestore();
  });
});
