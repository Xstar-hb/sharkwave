import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAY_HISTORY_LIMIT, usePlayerStore } from '../store/usePlayerStore';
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

function makeQueue(count: number, prefix = 't'): Track[] {
  return Array.from({ length: count }, (_, index) => makeTrack(`${prefix}${index}`));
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

describe('usePlayerStore shuffle previous history regression', () => {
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
      playHistory: [],
      playHistoryIndex: -1,
      playHistoryContextKey: '',
      statusMessage: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('walks back through actual shuffle playback history instead of adjacent queue indexes', () => {
    const queue = makeQueue(5);
    seedQueue(queue, 0, 'shuffle');
    const spy = vi.spyOn(Math, 'random');

    // From index 0, offset 2 maps to index 3.
    spy.mockReturnValue(2.5 / 4);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(3);

    // From index 3, offset 1 maps to index 1.
    spy.mockReturnValue(1.5 / 4);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t1');

    const samplesBeforePrev = spy.mock.calls.length;
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(3);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t3');
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');

    // No earlier history remains: stay on the current track and restart it.
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(spy).toHaveBeenCalledTimes(samplesBeforePrev);
  });

  it('keeps history intact across shuffle next selections so prev returns the immediate predecessor', () => {
    const queue = makeQueue(4);
    seedQueue(queue, 0, 'shuffle');
    const spy = vi.spyOn(Math, 'random');

    // 0 -> 3 (offset 2)
    spy.mockReturnValue(2.5 / 3);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(3);

    // 3 -> 1 (offset 1)
    spy.mockReturnValue(1.5 / 3);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(1);

    // 1 -> 0 (offset 0)
    spy.mockReturnValue(0.1 / 3);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    const historyAfterNext = usePlayerStore.getState().playHistory;
    expect(historyAfterNext).toEqual(['t0', 't3', 't1', 't0']);
    expect(spy).toHaveBeenCalledTimes(3);

    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t1');
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t3');
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');
  });

  it('resets history on play mode switches', () => {
    const queue = makeQueue(5);
    seedQueue(queue, 0, 'shuffle');
    const spy = vi.spyOn(Math, 'random');
    spy.mockReturnValue(2.5 / 4); // 0 -> 3
    usePlayerStore.getState().nextTrack();
    spy.mockReturnValue(1.5 / 4); // 3 -> 1
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t1');

    // shuffle -> sequence -> loop-one -> shuffle
    usePlayerStore.getState().cyclePlayMode();
    usePlayerStore.getState().cyclePlayMode();
    usePlayerStore.getState().cyclePlayMode();
    expect(usePlayerStore.getState().playMode).toBe('shuffle');
    expect(usePlayerStore.getState().playHistory).toEqual([]);

    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t1');
    expect(usePlayerStore.getState().queueIndex).toBe(1);
  });

  it('resets history when the queue changes, but preserves it when the same queue is synced again', () => {
    const queue = makeQueue(5);
    seedQueue(queue, 0, 'shuffle');
    const spy = vi.spyOn(Math, 'random');
    spy.mockReturnValue(2.5 / 4); // 0 -> 3
    usePlayerStore.getState().nextTrack();
    spy.mockReturnValue(1.5 / 4); // 3 -> 1
    usePlayerStore.getState().nextTrack();

    // Repeated sync with the same queue contents must not clear history.
    usePlayerStore.getState().replaceQueuePreservingCurrent([...queue], 'album', 'card-a');
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t1');
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t3');
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');

    // Replaying from the same queue preserves history and appends the new play.
    usePlayerStore.getState().playTrack(queue[4], [...queue], 'card-a', 'album');
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t4');
    expect(usePlayerStore.getState().playHistory).toEqual(['t0', 't4']);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');

    // Replacing the queue clears the old playback trail.
    usePlayerStore.getState().replaceQueuePreservingCurrent(
      [queue[0], queue[4], queue[2]],
      'album',
      'card-b',
    );
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');
    expect(usePlayerStore.getState().playHistory).toEqual([]);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t0');

    // Switching to a different queue via playTrack also drops the previous history.
    const nextQueue = [queue[2], queue[3]];
    usePlayerStore.getState().playTrack(nextQueue[0], nextQueue, 'card-c', 'album');
    expect(usePlayerStore.getState().playHistory).toEqual([queue[2].id]);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe(queue[2].id);
  });

  it('ignores stale history left behind by external queue or mode state changes', () => {
    const oldQueue = makeQueue(5);
    seedQueue(oldQueue, 0, 'shuffle');
    const spy = vi.spyOn(Math, 'random');
    spy.mockReturnValue(2.5 / 4); // 0 -> 3
    usePlayerStore.getState().nextTrack();
    spy.mockReturnValue(1.5 / 4); // 3 -> 1
    usePlayerStore.getState().nextTrack();

    const newQueue = makeQueue(4, 'n');
    seedQueue(newQueue, 2, 'shuffle');
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('n2');
    expect(usePlayerStore.getState().queueIndex).toBe(2);
  });

  it('caps playback history and stops retreating at the oldest retained entry', () => {
    const queue = makeQueue(PLAY_HISTORY_LIMIT + 10);
    usePlayerStore.getState().playTrack(queue[0], queue, null, 'album');
    for (let i = 1; i < queue.length; i += 1) {
      usePlayerStore.getState().playTrack(queue[i], queue, null, 'album');
    }
    expect(usePlayerStore.getState().playHistory).toHaveLength(PLAY_HISTORY_LIMIT);
    expect(usePlayerStore.getState().currentTrack?.id).toBe(queue[queue.length - 1].id);

    let moves = 0;
    let previousTrackId = usePlayerStore.getState().currentTrack?.id;
    for (let i = 0; i < PLAY_HISTORY_LIMIT + 5; i += 1) {
      usePlayerStore.getState().prevTrack();
      const state = usePlayerStore.getState();
      if (state.currentTrack?.id === previousTrackId) {
        break;
      }
      previousTrackId = state.currentTrack?.id;
      moves += 1;
    }
    expect(moves).toBe(PLAY_HISTORY_LIMIT - 1);
    expect(usePlayerStore.getState().currentTrack?.id).toBe(
      queue[queue.length - PLAY_HISTORY_LIMIT].id,
    );
  });

  it('keeps sequence and loop-one previous/next behavior unchanged', () => {
    const queue = makeQueue(4);

    seedQueue(queue, 1, 'sequence');
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(0);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(3);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    seedQueue(queue, 2, 'loop-one');
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t2');
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('t2');
    expect(usePlayerStore.getState().currentTime).toBe(0);
  });
});
