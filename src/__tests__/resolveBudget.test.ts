import { describe, expect, it, vi } from 'vitest';
import type { Track } from '../types/music';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  CapacitorHttp: { request: vi.fn() },
}));

import { PluginManager } from '../plugins/pluginManager';

function pluginTrack(platform: string, rawId = 'raw-1'): Track {
  return {
    id: `${platform}:${rawId}`,
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    artwork: '',
    duration: 200,
    platform,
    rawPluginItem: { id: rawId, title: 'Song' },
  };
}

function getInstance(manager: PluginManager, id: string) {
  const loaded = (manager as unknown as {
    loaded: Map<string, { instance: { getMediaSource: (item: unknown, quality: string) => unknown } }>;
  }).loaded;
  return loaded.get(id)!.instance;
}

describe('resolveMediaSourceWithFallback budget & cancellation', () => {
  it('returns null when the total budget is exceeded and does not occupy lower tiers', async () => {
    vi.useFakeTimers();
    try {
      const manager = new PluginManager();
      const meta = manager.importFromSource(`
        module.exports = {
          platform: 'SlowSource',
          version: '1.0.0',
          async getMediaSource(item, quality) {
            return new Promise(() => {});
          },
        };
      `);
      const instance = getInstance(manager, meta.id);
      const spy = vi.spyOn(instance, 'getMediaSource');

      const pending = manager.resolveMediaSourceWithFallback(
        pluginTrack(meta.platform),
        'super',
        { timeoutMs: 5000 },
      );
      await vi.advanceTimersByTimeAsync(5000);
      await expect(pending).resolves.toBeNull();
      // Budget consumed on the first (super) tier; no further tiers attempted.
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns null immediately when the signal is already aborted without calling the plugin', async () => {
    const manager = new PluginManager();
    const meta = manager.importFromSource(`
      module.exports = {
        platform: 'AbortedSource',
        version: '1.0.0',
        async getMediaSource() { return { url: 'https://cdn.example.com/x.mp3' }; },
      };
    `);
    const instance = getInstance(manager, meta.id);
    const spy = vi.spyOn(instance, 'getMediaSource');

    const controller = new AbortController();
    controller.abort();
    const source = await manager.resolveMediaSourceWithFallback(
      pluginTrack(meta.platform),
      'super',
      { signal: controller.signal },
    );
    expect(source).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('discards an in-flight result once the signal aborts mid-resolution', async () => {
    const manager = new PluginManager();
    const meta = manager.importFromSource(`
      module.exports = {
        platform: 'CancellableSource',
        version: '1.0.0',
        async getMediaSource() {
          return new Promise((resolve) => { globalThis.__mediaGate = resolve; });
        },
      };
    `);

    const controller = new AbortController();
    const pending = manager.resolveMediaSourceWithFallback(
      pluginTrack(meta.platform),
      'super',
      { signal: controller.signal },
    );

    const gateResolve = (globalThis as unknown as { __mediaGate?: (v: unknown) => void })
      .__mediaGate;
    expect(gateResolve).toBeTypeOf('function');

    controller.abort();
    gateResolve!({ url: 'https://cdn.example.com/x.mp3' });
    await expect(pending).resolves.toBeNull();

    delete (globalThis as unknown as { __mediaGate?: unknown }).__mediaGate;
  });

  it('still resolves normally (with source populated) when no budget is set', async () => {
    const manager = new PluginManager();
    const meta = manager.importFromSource(`
      module.exports = {
        platform: 'FastSource',
        version: '1.0.0',
        async getMediaSource(item, quality) {
          return { url: 'https://cdn.example.com/' + quality + '.mp3' };
        },
      };
    `);
    const source = await manager.resolveMediaSourceWithFallback(pluginTrack(meta.platform), 'high');
    expect(source).toMatchObject({
      url: 'https://cdn.example.com/high.mp3',
      quality: 'high',
      source: meta.id,
    });
  });

  it('falls back to a lower tier within budget when a tier throws', async () => {
    vi.useFakeTimers();
    try {
      const manager = new PluginManager();
      const meta = manager.importFromSource(`
        module.exports = {
          platform: 'FallbackBudgetSource',
          version: '1.0.0',
          async getMediaSource(item, quality) {
            if (quality === 'super') throw new Error('VIP');
            return { url: 'https://cdn.example.com/' + quality + '.mp3' };
          },
        };
      `);
      const source = await manager.resolveMediaSourceWithFallback(
        pluginTrack(meta.platform),
        'super',
        { timeoutMs: 5000 },
      );
      expect(source?.url).toBe('https://cdn.example.com/high.mp3');
    } finally {
      vi.useRealTimers();
    }
  });
});
