import { beforeEach, describe, expect, it, vi } from 'vitest';

const nativeMocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const removeSpy = vi.fn(async () => undefined);
  return {
    isNative: true,
    platform: 'android',
    listeners,
    removeSpy,
    setSleepTimer: vi.fn(async (_opts: unknown) => undefined),
    addListener: vi.fn(async (eventName: string, cb: (data: unknown) => void) => {
      let set = listeners.get(eventName);
      if (!set) {
        set = new Set();
        listeners.set(eventName, set);
      }
      set.add(cb);
      return {
        remove: async () => {
          set?.delete(cb);
          removeSpy();
        },
      };
    }),
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => nativeMocks.isNative,
    getPlatform: () => nativeMocks.platform,
  },
  registerPlugin: (name: string) => {
    if (name === 'VinylAudio') {
      return {
        setSleepTimer: nativeMocks.setSleepTimer,
        addListener: nativeMocks.addListener,
      };
    }
    return { addListener: nativeMocks.addListener };
  },
}));

import {
  isNativeAndroid,
  subscribeNativeSleepTimerEnded,
  syncNativeSleepTimer,
} from '../audio/nativeBridge';

function emitNative(eventName: string, data?: unknown): void {
  nativeMocks.listeners.get(eventName)?.forEach((cb) => cb(data));
}

describe('native sleep timer bridge', () => {
  beforeEach(() => {
    nativeMocks.isNative = true;
    nativeMocks.platform = 'android';
    nativeMocks.listeners.clear();
    nativeMocks.removeSpy.mockClear();
    nativeMocks.setSleepTimer.mockClear();
    nativeMocks.addListener.mockClear();
  });

  it('forwards duration, end-of-album, and off configurations to the Android plugin', () => {
    expect(isNativeAndroid()).toBe(true);

    syncNativeSleepTimer({ mode: 'duration', endAt: 1735689600000 });
    expect(nativeMocks.setSleepTimer).toHaveBeenLastCalledWith({
      mode: 'duration',
      endAt: 1735689600000,
    });

    syncNativeSleepTimer({ mode: 'end-of-album', endAt: 999 });
    expect(nativeMocks.setSleepTimer).toHaveBeenLastCalledWith({
      mode: 'end-of-album',
      endAt: null,
    });

    syncNativeSleepTimer({ mode: 'off', endAt: 123 });
    expect(nativeMocks.setSleepTimer).toHaveBeenLastCalledWith({
      mode: 'off',
      endAt: null,
    });
  });

  it('is a no-op on Web so browser behavior stays untouched', () => {
    nativeMocks.isNative = false;
    nativeMocks.platform = 'web';
    expect(isNativeAndroid()).toBe(false);

    syncNativeSleepTimer({ mode: 'duration', endAt: Date.now() + 60_000 });
    const unsubscribe = subscribeNativeSleepTimerEnded(() => {});
    unsubscribe();

    expect(nativeMocks.setSleepTimer).not.toHaveBeenCalled();
    expect(nativeMocks.addListener).not.toHaveBeenCalled();
  });

  it('forwards valid native sleep timer end events and removes the listener on cleanup', async () => {
    const received: Array<{ mode: string; endAt?: number }> = [];
    const unsubscribe = subscribeNativeSleepTimerEnded((event) => received.push(event));
    await Promise.resolve();

    emitNative('sleepTimerEnded', { mode: 'duration', endAt: 1735689600000 });
    emitNative('sleepTimerEnded', { mode: 'invalid', endAt: 5 });
    emitNative('sleepTimerEnded', { mode: 'end-of-album', endAt: 0 });
    expect(received).toEqual([
      { mode: 'duration', endAt: 1735689600000 },
      { mode: 'end-of-album', endAt: undefined },
    ]);

    unsubscribe();
    await Promise.resolve();
    expect(nativeMocks.removeSpy).toHaveBeenCalledTimes(1);
    emitNative('sleepTimerEnded', { mode: 'duration', endAt: 7 });
    expect(received).toHaveLength(2);
  });
});
