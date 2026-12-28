import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_ALBUMS, createToneWavDataUri } from '../data/demoLibrary';
import { classifyColorBucket } from '../lib/colorPalette';
import { parseLrc } from '../lib/lrcParser';
import { loadJson, saveJson } from '../lib/storage';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard, PluginMeta, Track } from '../types/music';

function makeTrack(id: string, platform = 'demo'): Track {
  return {
    id,
    title: `Track ${id}`,
    artist: 'Test Artist',
    album: 'Test Album',
    artwork: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>',
    duration: 180,
    platform,
    url: createToneWavDataUri([261.63, 329.63], 0.4),
    rawLrc: '[00:00.00]你好世界\n[00:00.00]Hello world',
  };
}

function makeCard(id: string, tracks: Track[], color = '#0E78A8'): AlbumCard {
  return {
    id,
    title: `Card ${id}`,
    subtitle: 'Subtitle',
    artwork: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"/>',
    dominantColor: color,
    colorBucket: classifyColorBucket(color),
    platform: 'demo',
    kind: 'playlist',
    tracks,
  };
}

describe('demoLibrary & storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('generates valid RIFF WAVE PCM base64 data URIs', () => {
    const uri = createToneWavDataUri([220, 277.18, 329.63], 0.5);
    expect(uri.startsWith('data:audio/wav;base64,')).toBe(true);
    const binary = atob(uri.slice('data:audio/wav;base64,'.length));
    expect(binary.slice(0, 4)).toBe('RIFF');
    expect(binary.slice(8, 12)).toBe('WAVE');
    expect(binary.slice(12, 16)).toBe('fmt ');
    expect(binary.slice(36, 40)).toBe('data');
    expect(binary.length).toBeGreaterThan(44);
  });

  it('provides 12 demo albums spanning all 6 color buckets with bilingual LRC and playable WAV audio', () => {
    expect(DEMO_ALBUMS).toHaveLength(12);
    const buckets = new Set(DEMO_ALBUMS.map((a) => a.colorBucket));
    expect(buckets).toEqual(
      new Set(['amber', 'crimson', 'emerald', 'ocean', 'violet', 'obsidian']),
    );
    for (const album of DEMO_ALBUMS) {
      expect(album.colorBucket).toBe(classifyColorBucket(album.dominantColor));
      expect(album.artwork.startsWith('data:image/svg+xml')).toBe(true);
      expect(album.tracks.length).toBeGreaterThanOrEqual(2);
      for (const track of album.tracks) {
        expect(track.url?.startsWith('data:audio/wav;base64,')).toBe(true);
        const wavBytes = atob(track.url!.slice('data:audio/wav;base64,'.length));
        const view = new DataView(
          Uint8Array.from(wavBytes, (ch) => ch.charCodeAt(0)).buffer,
        );
        const byteRate = view.getUint32(28, true);
        const dataSize = view.getUint32(40, true);
        const wavDurationSec = dataSize / byteRate;
        expect(track.duration).toBeGreaterThanOrEqual(6.5);
        expect(wavDurationSec).toBeGreaterThanOrEqual(6.5);
        const parsed = parseLrc(track.rawLrc ?? '');
        expect(parsed.length).toBeGreaterThanOrEqual(2);
        expect(parsed.some((line) => Boolean(line.translation))).toBe(true);
        const maxLyricTime = Math.max(...parsed.map((line) => line.time));
        expect(wavDurationSec).toBeGreaterThan(maxLyricTime);
      }
    }
  });

  it('handles JSON persistence safely including corrupt data fallback', () => {
    expect(loadJson('missing-key', { ok: false })).toEqual({ ok: false });
    saveJson('valid-key', { count: 3 });
    expect(loadJson('valid-key', { count: 0 })).toEqual({ count: 3 });
    localStorage.setItem('bad-json', '{broken');
    expect(loadJson('bad-json', ['fallback'])).toEqual(['fallback']);
  });
});

describe('useLibraryStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useLibraryStore.setState({
      albums: DEMO_ALBUMS,
      playlists: [],
      exploreCards: [],
      plugins: [],
      activeTab: 'albums',
      wallView: false,
      sourceScope: 'all',
      colorFilter: 'all',
      activeIndex: 0,
      orientationLocked: false,
      searchOpen: false,
      pluginModalOpen: false,
      queueOpen: false,
    });
  });

  it('safely clamps activeIndex and pickRandomCard on empty and 1-item libraries without NaN', () => {
    const store = useLibraryStore.getState();

    store.setActiveTab('playlists');
    expect(useLibraryStore.getState().getVisibleCards()).toHaveLength(0);
    store.setActiveIndex(Number.NaN);
    expect(useLibraryStore.getState().activeIndex).toBe(0);
    store.setActiveIndex(99);
    expect(useLibraryStore.getState().activeIndex).toBe(0);
    expect(store.pickRandomCard()).toBe(0);
    expect(Number.isNaN(useLibraryStore.getState().activeIndex)).toBe(false);

    store.addOrUpdatePlaylist(makeCard('solo', [makeTrack('t1')]));
    expect(useLibraryStore.getState().getVisibleCards()).toHaveLength(1);
    store.setActiveIndex(10);
    expect(useLibraryStore.getState().activeIndex).toBe(0);
    store.setActiveIndex(-4);
    expect(useLibraryStore.getState().activeIndex).toBe(0);
    expect(store.pickRandomCard()).toBe(0);
  });

  it('filters visible cards by tab, colorFilter, and sourceScope and re-clamps index', () => {
    const store = useLibraryStore.getState();
    store.setActiveIndex(7);
    store.setColorFilter('emerald');
    const emeraldCards = useLibraryStore.getState().getVisibleCards();
    expect(emeraldCards.length).toBeGreaterThan(0);
    expect(emeraldCards.every((c) => c.colorBucket === 'emerald')).toBe(true);
    expect(useLibraryStore.getState().activeIndex).toBeLessThan(emeraldCards.length);

    store.setColorFilter('all');
    store.setLocalTracks([makeTrack('local-1', 'local')]);
    store.setSourceScope('local');
    const localCards = useLibraryStore.getState().getVisibleCards();
    expect(localCards).toHaveLength(1);
    expect(localCards[0].platform).toBe('local');
  });

  it('defaults orientationLocked to true on a fresh store initialization', async () => {
    localStorage.clear();
    vi.resetModules();
    const fresh = await import('../store/useLibraryStore');
    expect(fresh.useLibraryStore.getState().orientationLocked).toBe(true);
  });

  it('persists playlists, bookmarks, plugins, and orientationLocked across module reloads', async () => {
    const store = useLibraryStore.getState();
    const playlist = makeCard('pl-1', [makeTrack('pt-1')]);
    const plugin: PluginMeta = {
      id: 'plug-1',
      name: 'Mock Plugin',
      version: '1.0.0',
      platform: 'mock',
      enabled: true,
      code: 'module.exports = {};',
      addedAt: 123456,
    };

    store.addOrUpdatePlaylist(playlist);
    store.bookmarkTrack(makeTrack('bm-1'));
    store.bookmarkTrack(makeTrack('bm-1'));
    store.setPlugins([plugin]);
    store.setOrientationLocked(true);

    vi.resetModules();
    const reloaded = await import('../store/useLibraryStore');
    const state = reloaded.useLibraryStore.getState();
    expect(state.orientationLocked).toBe(true);
    expect(state.plugins).toEqual([plugin]);
    expect(state.playlists.some((p) => p.id === 'pl-1')).toBe(true);
    const liked = state.playlists.find((p) => p.tracks.some((t) => t.id === 'bm-1'));
    expect(liked?.tracks.filter((t) => t.id === 'bm-1')).toHaveLength(1);
  });
});

describe('usePlayerStore', () => {
  beforeEach(() => {
    usePlayerStore.setState({
      currentTrack: null,
      currentCardId: null,
      queue: [],
      queueIndex: -1,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      playMode: 'sequence',
      quality: 'high',
      lyricsOpen: false,
      vinylMode: true,
      statusMessage: null,
    });
  });

  it('plays a centered card in place without opening full-screen lyrics', () => {
    const card = DEMO_ALBUMS[0];
    const store = usePlayerStore.getState();
    store.playCardInPlace(card, 1);

    const state = usePlayerStore.getState();
    expect(state.currentCardId).toBe(card.id);
    expect(state.currentTrack?.id).toBe(card.tracks[1].id);
    expect(state.queue).toHaveLength(card.tracks.length);
    expect(state.queueIndex).toBe(1);
    expect(state.isPlaying).toBe(true);
    expect(state.lyricsOpen).toBe(false);

    store.setLyricsOpen(true);
    expect(usePlayerStore.getState().lyricsOpen).toBe(true);
  });

  it('handles empty card safely and cycles play modes and queue navigation', () => {
    const store = usePlayerStore.getState();
    store.playCardInPlace(makeCard('empty', []));
    expect(usePlayerStore.getState().currentTrack).toBeNull();
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    expect(usePlayerStore.getState().statusMessage).toBeTruthy();

    const t1 = makeTrack('1');
    const t2 = makeTrack('2');
    store.playTrack(t1, [t1, t2]);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('1');

    store.nextTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('2');
    store.nextTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('1');

    store.prevTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('2');

    store.cyclePlayMode();
    expect(usePlayerStore.getState().playMode).toBe('loop-one');
    store.setProgress(42, 180);
    store.nextTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('2');
    expect(usePlayerStore.getState().currentTime).toBe(0);

    store.cyclePlayMode();
    expect(usePlayerStore.getState().playMode).toBe('shuffle');
    store.nextTrack();
    expect(usePlayerStore.getState().currentTrack?.id).toBe('1');

    store.cyclePlayMode();
    expect(usePlayerStore.getState().playMode).toBe('sequence');
  });

  it('toggles play, vinylMode, quality, and sanitizes progress values', () => {
    const store = usePlayerStore.getState();
    store.togglePlay();
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    store.playTrack(makeTrack('x'));
    store.togglePlay();
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    store.setIsPlaying(true);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    store.setProgress(Number.NaN, 120);
    expect(usePlayerStore.getState().currentTime).toBe(0);
    expect(usePlayerStore.getState().duration).toBe(120);
    store.setProgress(250, 120);
    expect(usePlayerStore.getState().currentTime).toBe(120);

    store.setQuality('super');
    expect(usePlayerStore.getState().quality).toBe('super');
    store.toggleVinylMode();
    expect(usePlayerStore.getState().vinylMode).toBe(false);
  });

  it('isolates palette colorFilter from playlists and supports album-first queue replacement', () => {
    useLibraryStore.setState({ playlists: [], colorFilter: 'all', activeTab: 'albums' });
    const lib = useLibraryStore.getState();
    const crimsonPl = makeCard('pl-crimson', [makeTrack('pc-1')], '#C8324B');
    const oceanPl = makeCard('pl-ocean', [makeTrack('po-1')], '#0E78A8');
    lib.addOrUpdatePlaylist(crimsonPl);
    lib.addOrUpdatePlaylist(oceanPl);
    lib.setColorFilter('crimson');
    lib.setActiveTab('playlists');
    expect(useLibraryStore.getState().getVisibleCards()).toHaveLength(2);

    const pStore = usePlayerStore.getState();
    const t1 = makeTrack('alb-1');
    const t2 = makeTrack('alb-2');
    const t3 = makeTrack('alb-3');
    pStore.playTrack(t2, [t2], 'card-a', 'album');
    expect(usePlayerStore.getState().playbackSource).toBe('album');
    pStore.replaceQueuePreservingCurrent([t1, t2, t3], 'album', 'card-a');
    expect(usePlayerStore.getState().queue).toHaveLength(3);
    expect(usePlayerStore.getState().queueIndex).toBe(1);
    expect(usePlayerStore.getState().currentTrack?.id).toBe('alb-2');

    pStore.setStageBackdropStyle('ambient');
    pStore.toggleStageBackdropStyle();
    expect(usePlayerStore.getState().stageBackdropStyle).toBe('ripple');
    pStore.setStagePlayerTheme('walnut');
    expect(usePlayerStore.getState().stagePlayerTheme).toBe('walnut');
    expect(loadJson<string>('sharkwave_stage_player_theme_v1', 'classic')).toBe('walnut');
    pStore.setStagePlayerTheme('classic');
    expect(usePlayerStore.getState().stagePlayerTheme).toBe('classic');
    pStore.setEqPreset('rock');
    expect(usePlayerStore.getState().audioEffects.eqEnabled).toBe(true);
    expect(usePlayerStore.getState().audioEffects.eqBands).toEqual([5, 3, -1, 3, 5]);
    pStore.setEqBand(0, 12);
    expect(usePlayerStore.getState().audioEffects.eqPreset).toBe('custom');
    expect(usePlayerStore.getState().audioEffects.eqBands[0]).toBe(8);
    pStore.updateAudioEffects({ crossfadeSec: 3.5, spatialAudio: true });
    expect(usePlayerStore.getState().audioEffects.crossfadeSec).toBe(3.5);
    expect(usePlayerStore.getState().audioEffects.spatialAudio).toBe(true);
  });
});
