import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../types/music';

const capacitorMocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  request: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: capacitorMocks.isNativePlatform,
  },
  CapacitorHttp: {
    request: capacitorMocks.request,
  },
}));
import {
  createAxiosCompat,
  httpRequest,
  type HttpRequestConfig,
  type HttpRequester,
  type HttpResponse,
} from '../plugins/httpBridge';
import { loadMusicFreePlugin } from '../plugins/pluginSandbox';
import { PluginManager, QUALITY_FALLBACK_ORDER } from '../plugins/pluginManager';

function makeMockRequester(
  handler?: (config: HttpRequestConfig) => HttpResponse | Promise<HttpResponse>,
) {
  const calls: HttpRequestConfig[] = [];
  const requester: HttpRequester = async <T = unknown>(
    config: HttpRequestConfig,
  ): Promise<HttpResponse<T>> => {
    calls.push(config);
    if (handler) {
      return (await handler(config)) as HttpResponse<T>;
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { ok: true } as T,
    };
  };
  return { requester, calls };
}

describe('httpBridge', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    capacitorMocks.isNativePlatform.mockReturnValue(false);
    capacitorMocks.request.mockReset();
  });

  it('appends query params via qs and preserves hash fragments', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ status: 200, headers: {}, data: { items: [1, 2] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res = await httpRequest<{ items: number[] }>(
      {
        url: 'https://example.com/api/search?lang=zh#section',
        method: 'GET',
        params: { q: '夜曲', page: 2 },
      },
      fetchMock as unknown as typeof fetch,
    );

    expect(res.status).toBe(200);
    expect(res.data).toEqual({ items: [1, 2] });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('/api/http-proxy');
    const payload = JSON.parse(String(init.body)) as { url: string; method: string };
    expect(payload.method).toBe('GET');
    expect(payload.url).toContain('lang=zh');
    expect(payload.url).toContain('page=2');
    expect(payload.url).toContain('q=');
    expect(payload.url.endsWith('#section')).toBe(true);
  });

  it('sanitizes missing, CRLF, and non-ASCII Referer/User-Agent headers without breaking requests', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ status: 200, headers: {}, data: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await httpRequest(
      {
        url: 'https://music.163.com/api/test',
        headers: {
          Referer: 'https://music.163.com/歌单\r\nX-Injected: evil',
          'User-Agent': 'VinylStage/1.0 中文播放器',
          'X-Pure-Unicode': '纯中文值',
          Connection: 'keep-alive',
        },
      },
      fetchMock as unknown as typeof fetch,
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body)) as { headers: Record<string, string> };
    expect(payload.headers.Referer).toBe('https://music.163.com/ X-Injected: evil');
    expect(payload.headers['User-Agent']).toBe('VinylStage/1.0');
    expect(payload.headers['X-Pure-Unicode']).toBeUndefined();
    expect(payload.headers.Connection).toBeUndefined();

    // Missing headers should also succeed cleanly
    await expect(
      httpRequest({ url: 'https://music.163.com/api/empty-headers' }, fetchMock as unknown as typeof fetch),
    ).resolves.toMatchObject({ status: 200, data: 'ok' });
  });

  it('serializes POST object bodies and exposes axios-compatible helpers', async () => {
    const { requester, calls } = makeMockRequester((cfg) => ({
      status: 201,
      headers: { 'x-test': '1' },
      data: { received: cfg },
    }));

    const axios = createAxiosCompat(requester);
    const client = axios.create({
      baseURL: 'https://api.example.com',
      headers: { 'X-Client': 'vinyl' },
    });

    const getRes = await client.get('/tracks', { params: { page: 1 } });
    expect(getRes.status).toBe(201);
    expect(calls[0]).toMatchObject({
      url: 'https://api.example.com/tracks',
      method: 'GET',
      params: { page: 1 },
      headers: { 'X-Client': 'vinyl' },
    });

    const postRes = await client.post('/submit', { id: 'abc' }, { headers: { 'X-Extra': 'yes' } });
    expect(postRes.status).toBe(201);
    expect(calls[1]).toMatchObject({
      url: 'https://api.example.com/submit',
      method: 'POST',
      data: { id: 'abc' },
      headers: { 'X-Client': 'vinyl', 'X-Extra': 'yes' },
    });

    const directRes = await axios({ url: 'https://api.example.com/direct' });
    expect(directRes.status).toBe(201);
  });

  it('omits responseType on native CapacitorHttp when not explicitly specified', async () => {
    capacitorMocks.isNativePlatform.mockReturnValue(true);
    capacitorMocks.request.mockResolvedValue({
      status: 200,
      headers: { 'Content-Type': 'text/html' },
      data: '<html>ok</html>',
      url: 'https://example.com/page',
    });

    await httpRequest({ url: 'https://example.com/page' });
    expect(capacitorMocks.request).toHaveBeenCalledTimes(1);
    const omittedArg = capacitorMocks.request.mock.calls[0][0] as Record<string, unknown>;
    expect('responseType' in omittedArg).toBe(false);

    await httpRequest({ url: 'https://example.com/page', responseType: 'text' });
    expect((capacitorMocks.request.mock.calls[1][0] as Record<string, unknown>).responseType).toBe(
      'text',
    );
  });
});

describe('pluginSandbox', () => {
  it('supports MusicFree allowlisted require modules and env.getUserVariables()', async () => {
    const { requester } = makeMockRequester(async (cfg) => ({
      status: 200,
      headers: {},
      data: { echoedUrl: cfg.url },
    }));

    const pluginCode = `
      const axios = require('axios');
      const cheerio = require('cheerio');
      const CryptoJS = require('crypto-js');
      const dayjs = require('dayjs');
      const qs = require('qs');
      const he = require('he');
      const bigInt = require('big-integer');

      module.exports = {
        platform: '测试音源',
        version: '1.2.3',
        userVariables: [{ key: 'apiKey', name: 'API Key', hint: 'Optional' }],
        async search(query, page, type) {
          const $ = cheerio.load('<div class="t">' + he.decode('Hello &amp; World') + '</div>');
          const sig = CryptoJS.MD5(query).toString().slice(0, 8);
          const date = dayjs('2025-01-02').format('YYYY-MM-DD');
          const encoded = qs.stringify({ q: query, page, type });
          const num = bigInt('9007199254740993').add(1).toString();
          const vars = env.getUserVariables();
          const resp = await axios.get('https://example.com/s?' + encoded);
          return {
            isEnd: true,
            data: [{
              id: sig,
              title: $('.t').text() + ' ' + date,
              artist: vars.apiKey || 'anon',
              album: num,
              artwork: '',
              duration: 180,
              echo: resp.data.echoedUrl,
            }],
          };
        },
      };
    `;

    const loaded = loadMusicFreePlugin(pluginCode, {
      sourceUrl: 'https://example.com/plugin.js',
      userVariables: { apiKey: 'secret-token' },
      requester,
    });

    expect(loaded.meta.platform).toBe('测试音源');
    expect(loaded.meta.version).toBe('1.2.3');
    expect(loaded.meta.userVariablesSpec).toEqual([
      { key: 'apiKey', name: 'API Key', hint: 'Optional' },
    ]);

    const result = await loaded.instance.search?.('jay', 1, 'music');
    expect(result?.isEnd).toBe(true);
    expect(result?.data?.[0]).toMatchObject({
      title: 'Hello & World 2025-01-02',
      artist: 'secret-token',
      album: '9007199254740994',
      echo: 'https://example.com/s?q=jay&page=1&type=music',
    });
  });

  it('rejects disallowed require modules with a clear error message', () => {
    const maliciousCode = `
      const fs = require('fs');
      module.exports = { platform: 'evil', version: '0.1.0', fs };
    `;

    expect(() => loadMusicFreePlugin(maliciousCode)).toThrow(/disallowed|not allowed|unsupported/i);
  });

  it('wraps synchronous plugin evaluation errors cleanly', () => {
    const brokenCode = `throw new Error('boom during init');`;
    expect(() => loadMusicFreePlugin(brokenCode)).toThrow(/boom during init/);
  });
});

describe('PluginManager', () => {
  it('isolates throwing plugins during parallel searchAll', async () => {
    const manager = new PluginManager();
    const brokenPlugin = `
      module.exports = {
        platform: 'BrokenSource',
        version: '0.1.0',
        search() { throw new Error('sync crash in search'); },
      };
    `;
    const healthyPlugin = `
      module.exports = {
        platform: 'HealthySource',
        version: '1.0.0',
        async search(query) {
          return {
            isEnd: true,
            data: [{ id: 'h1', title: 'Track for ' + query, artist: 'Singer', album: 'LP', artwork: 'https://img.test/a.jpg', duration: 215 }],
          };
        },
      };
    `;

    manager.importFromSource(brokenPlugin);
    manager.importFromSource(healthyPlugin);

    const tracks = (await manager.searchAll('midnight', 'music')) as Track[];
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      title: 'Track for midnight',
      artist: 'Singer',
      platform: 'HealthySource',
      duration: 215,
    });
  });

  it('falls back across qualities when plugin throws or returns empty/invalid URLs', async () => {
    expect(QUALITY_FALLBACK_ORDER).toEqual(['super', 'high', 'standard', 'low']);

    const attemptedQualities: string[] = [];
    const manager = new PluginManager();
    const pluginCode = `
      module.exports = {
        platform: 'FallbackSource',
        version: '1.0.0',
        async getMediaSource(item, quality) {
          if (quality === 'super') {
            throw new Error('VIP required');
          }
          if (quality === 'high') {
            return { url: '' };
          }
          if (quality === 'standard') {
            return { url: 'javascript:alert(1)' };
          }
          return {
            url: 'https://cdn.example.com/audio-low.mp3',
            headers: {
              Referer: 'https://cdn.example.com/中文\\r\\nBad: 1',
            },
          };
        },
      };
    `;

    const meta = manager.importFromSource(pluginCode);
    const track: Track = {
      id: 't1',
      title: 'Fallback Song',
      artist: 'Artist',
      album: 'Album',
      artwork: '',
      duration: 200,
      platform: meta.platform,
      rawPluginItem: { id: 'raw-1', title: 'Fallback Song' },
    };

    const loadedMap = (
      manager as unknown as {
        loaded: Map<
          string,
          { instance: { getMediaSource: (item: unknown, quality: string) => unknown } }
        >;
      }
    ).loaded;
    const instance = loadedMap.get(meta.id)!.instance;
    const spy = vi.spyOn(instance, 'getMediaSource');

    const source = await manager.resolveMediaSourceWithFallback(track, 'super');
    for (const call of spy.mock.calls) {
      attemptedQualities.push(String(call[1]));
    }

    expect(attemptedQualities).toEqual(['super', 'high', 'standard', 'low']);
    expect(source).not.toBeNull();
    expect(source?.quality).toBe('low');
    expect(source?.url).toBe('https://cdn.example.com/audio-low.mp3');
    expect(source?.headers?.Referer).toBe('https://cdn.example.com/ Bad: 1');
  });

  it('returns null safely when all qualities fail or return empty URLs', async () => {
    const manager = new PluginManager();
    const meta = manager.importFromSource(`
      module.exports = {
        platform: 'DeadSource',
        version: '0.1.0',
        async getMediaSource() { return { url: '   ' }; },
      };
    `);

    const source = await manager.resolveMediaSourceWithFallback(
      {
        id: 'dead-1',
        title: 'Dead',
        artist: 'Nobody',
        album: 'None',
        artwork: '',
        duration: 0,
        platform: meta.platform,
      },
      'super',
    );
    expect(source).toBeNull();
  });

  it('imports plugins from a MusicFree subscription JSON manifest', async () => {
    const { requester } = makeMockRequester(async (cfg) => {
      if (cfg.url === 'https://sub.example.com/plugins.json') {
        return {
          status: 200,
          headers: {},
          data: {
            plugins: [
              { name: 'SubOne', url: 'https://sub.example.com/one.js', version: '1.0.0' },
              { name: 'BrokenSub', url: 'https://sub.example.com/broken.js', version: '0.1.0' },
            ],
          },
        };
      }
      if (cfg.url === 'https://sub.example.com/one.js') {
        return {
          status: 200,
          headers: {},
          data: `module.exports = { platform: 'SubOne', version: '1.0.0', search: async () => ({ data: [] }) };`,
        };
      }
      throw new Error('404 Not Found');
    });

    const manager = new PluginManager(requester);
    const imported = await manager.importFromSubscriptionUrl('https://sub.example.com/plugins.json');
    expect(imported).toHaveLength(1);
    expect(imported[0].platform).toBe('SubOne');
    expect(manager.listPlugins()).toHaveLength(1);
  });

  it('preserves `this` binding for plugin methods invoked by PluginManager', async () => {
    const manager = new PluginManager();
    const meta = manager.importFromSource(`
      'use strict';
      module.exports = {
        platform: 'ThisBoundSource',
        version: '1.0.0',
        _host: 'https://cdn.thisbound.test',
        async getMediaSource(item, quality) {
          return { url: this._host + '/' + item.id + '/' + quality + '.mp3' };
        },
        async getLyric(item) {
          return { rawLrc: '[00:00.00]' + this.platform + ':' + item.title };
        },
        async getAlbumInfo(album) {
          return {
            albumItem: { id: album.id, title: this.platform + ' - ' + album.title },
            musicList: [{ id: 'track-1', title: 'Song One', artist: this.platform, duration: 120 }],
          };
        },
      };
    `);

    const track: Track = {
      id: 'tb:1',
      title: 'Bound Song',
      artist: 'Artist',
      album: 'LP',
      artwork: '',
      duration: 120,
      platform: meta.platform,
      rawPluginItem: { id: '42', title: 'Bound Song' },
    };

    const media = await manager.resolveMediaSourceWithFallback(track, 'super');
    expect(media?.url).toBe('https://cdn.thisbound.test/42/super.mp3');

    const lyric = await manager.getLyric(track);
    expect(lyric).toBe('[00:00.00]ThisBoundSource:Bound Song');

    const album = await manager.getAlbumInfo(meta.platform, { id: 'alb-1', title: 'Nocturne' });
    expect(album?.title).toBe('ThisBoundSource - Nocturne');
    expect(album?.tracks).toHaveLength(1);
  });

  it('isolates getTopLists failures and passes a safe tag object to getRecommendSheetsByTag', async () => {
    const manager = new PluginManager();
    const receivedTags: unknown[] = [];

    const withTags = manager.importFromSource(`
      module.exports = {
        platform: 'ExploreWithTags',
        version: '1.0.0',
        async getTopLists() {
          throw new Error('toplist endpoint down');
        },
        async getRecommendSheetTags() {
          return {
            pinned: [{ id: 'tag-hot', title: '热门' }],
            data: [],
          };
        },
        async getRecommendSheetsByTag(tag) {
          return {
            isEnd: true,
            data: [{ id: 'rec-1', title: 'Tag:' + tag.id + ':' + tag.title }],
          };
        },
      };
    `);

    const withoutTags = manager.importFromSource(`
      module.exports = {
        platform: 'ExploreFallbackTag',
        version: '1.0.0',
        async getRecommendSheetsByTag(tag) {
          if (!tag || typeof tag !== 'object') {
            throw new Error('tag must be an object');
          }
          return {
            isEnd: true,
            data: [{ id: 'rec-2', title: 'EmptyTag:' + String(tag.id) + ':' + String(tag.title) }],
          };
        },
      };
    `);

    const loadedMap = (
      manager as unknown as {
        loaded: Map<
          string,
          { instance: { getRecommendSheetsByTag: (tag: unknown, page?: number) => unknown } }
        >;
      }
    ).loaded;
    const tagSpy1 = vi.spyOn(loadedMap.get(withTags.id)!.instance, 'getRecommendSheetsByTag');
    const tagSpy2 = vi.spyOn(loadedMap.get(withoutTags.id)!.instance, 'getRecommendSheetsByTag');

    const cards = await manager.getExploreSheets();
    receivedTags.push(tagSpy1.mock.calls[0]?.[0], tagSpy2.mock.calls[0]?.[0]);

    expect(receivedTags).toEqual([
      { id: 'tag-hot', title: '热门' },
      { id: '', title: '' },
    ]);
    expect(cards.map((c) => c.title)).toEqual(['Tag:tag-hot:热门', 'EmptyTag::']);
  });

  it('preserves rawPluginItem/exploreKind on getExploreSheets and hydrates toplist & sheet tracks', async () => {
    const manager = new PluginManager();
    manager.importFromSource(`
      module.exports = {
        platform: 'ExploreHydrateSource',
        version: '1.0.0',
        async getTopLists() {
          return [{ id: 'top-1', title: '飙升榜', coverImg: 'https://img.test/top.jpg' }];
        },
        async getTopListDetail(item) {
          return {
            musicList: [
              { id: 't-100', title: 'Top Song for ' + item.id, artist: 'Artist A', duration: 210 },
            ],
          };
        },
        async getRecommendSheetsByTag() {
          return {
            isEnd: true,
            data: [{ id: 'sheet-2', title: '夜间精选', coverImg: 'https://img.test/sheet.jpg' }],
          };
        },
        async getMusicSheetInfo(item) {
          return {
            musicList: [
              { id: 's-200', title: 'Sheet Song for ' + item.id, artist: 'Artist B', duration: 195 },
            ],
          };
        },
      };
    `);

    const cards = await manager.getExploreSheets();
    expect(cards).toHaveLength(2);
    expect(cards[0].exploreKind).toBe('toplist');
    expect(cards[0].rawPluginItem).toMatchObject({ id: 'top-1', title: '飙升榜' });
    expect(cards[0].tracks).toHaveLength(0);
    expect(cards[1].exploreKind).toBe('sheet');
    expect(cards[1].rawPluginItem).toMatchObject({ id: 'sheet-2', title: '夜间精选' });
    expect(cards[1].tracks).toHaveLength(0);

    const hydratedTop = await manager.hydrateExploreCard(cards[0]);
    expect(hydratedTop.tracks).toHaveLength(1);
    expect(hydratedTop.tracks[0]).toMatchObject({
      title: 'Top Song for top-1',
      artist: 'Artist A',
      platform: 'ExploreHydrateSource',
    });

    const hydratedSheet = await manager.hydrateExploreCard(cards[1]);
    expect(hydratedSheet.tracks).toHaveLength(1);
    expect(hydratedSheet.tracks[0]).toMatchObject({
      title: 'Sheet Song for sheet-2',
      artist: 'Artist B',
      platform: 'ExploreHydrateSource',
    });

    // Calling hydrateExploreCard on an already-hydrated card returns it unchanged
    expect(await manager.hydrateExploreCard(hydratedTop)).toBe(hydratedTop);
  });
});
