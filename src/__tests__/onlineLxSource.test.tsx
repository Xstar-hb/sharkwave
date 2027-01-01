import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginsTab } from '../components/drawers/PluginsTab';
import { sourceEnabled, toggleSource } from '../plugins/sourceRoutes';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import type { HttpRequestConfig, HttpRequester, HttpResponse } from '../plugins/httpBridge';
import { rescueTrackAcrossPlatforms } from '../services/platforms/crossPlatformRescue';
import type { CloudPlatformId, PlatformAccount } from '../services/platforms/types';
import type { PluginMeta, Track } from '../types/music';

const track: Track = {
  ...DEMO_ALBUMS[0].tracks[0], platform: 'kugou', title: 'Low Tide', artist: 'Fixture', duration: 180,
};
const qqUrl = 'https://ws.stream.qqmusic.qq.com/M500fixture.mp3';

function account(platform: CloudPlatformId): PlatformAccount {
  const cookies = {
    qq: 'uin=12345; qm_keyst=fixture',
    netease: 'MUSIC_U=fixture',
    kugou: 'userid=12345; token=fixture',
  };
  return {
    platform, cookie: cookies[platform], uid: '12345', nickname: 'Fixture', loginMethod: 'cookie',
    authStatus: 'authenticated', canPlayFormalTracks: true, connectedAt: 0, visible: true,
  };
}

function reply(data: unknown, status = 200): HttpResponse {
  return { status, headers: {}, data };
}

function mockHttp(respond: (config: HttpRequestConfig) => HttpResponse | Promise<HttpResponse>) {
  const request = vi.fn(respond);
  const requester: HttpRequester = async <T,>(config: HttpRequestConfig) =>
    await request(config) as HttpResponse<T>;
  return { request, requester };
}

function qqSearch() {
  const song = { mid: 'fixture', name: track.title, interval: 180, singer: [{ name: track.artist }] };
  return reply({ req_0: { data: { body: { song: { list: [
    { ...song, mid: 'cover', singer: [{ name: 'Another artist' }] },
    { ...song, mid: 'live', name: 'Low Tide (Live)' },
    { ...song, mid: 'edit', interval: 153 },
    song,
  ] } } } } });
}

function qqStreams(purls: Array<{ purl: string; freeTrialInfo?: object }>, sip = 'https://ws.stream.qqmusic.qq.com/') {
  return reply({ req_0: { data: { sip: [sip], midurlinfo: purls } } });
}

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('built-in online LX', () => {
  it('matches the same recording and falls back from preview and expired QQ variants', async () => {
    const { request, requester } = mockHttp(config => typeof config.data === 'string'
      ? qqSearch()
      : qqStreams([
          { purl: 'F000fixture.flac', freeTrialInfo: { end: 30 } },
          { purl: 'RS01fixture.flac?exp=1700000000' },
          { purl: 'M500fixture.mp3' },
        ]));
    await expect(rescueTrackAcrossPlatforms(track, { qq: account('qq') }, 'super', requester))
      .resolves.toMatchObject({ source: 'lx-online:qq', url: qqUrl, matchedTitle: track.title });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].data).toMatchObject({
      req_0: { param: {
        songmid: Array(5).fill('fixture'),
        filename: ['F000fixture.flac', 'RS01fixture.flac', 'M800fixture.mp3', 'M500fixture.mp3', 'C400fixture.m4a'],
      } },
    });
    expect(request.mock.calls.every(([config]) => config.followRedirects === false && config.timeout! <= 3000))
      .toBe(true);
  });

  it('accepts the catalog subtitle and credited stage name only for the same recording', async () => {
    const original = { ...track, title: '天亮以前说再见 (雪花多舍不得冬天)', artist: '四熹丸子', duration: 233 };
    const hit = { id: 2659565914, name: '天亮以前说再见', alia: ['雪花多舍不得冬天'],
      ar: [{ name: '徐化文（四熹丸子）' }], dt: 233296 };
    const lookup = async (row: typeof hit) => {
      const { requester } = mockHttp(config => config.url.includes('/cloudsearch/')
        ? reply({ result: { songs: [row] } })
        : reply({ data: [{ url: 'https://m7.music.126.net/fixture.mp3' }] }));
      return rescueTrackAcrossPlatforms(original, { netease: account('netease') }, 'high', requester);
    };
    expect(await lookup(hit)).toMatchObject({ matchedPlatform: 'netease' });
    expect(await lookup({ ...hit, name: hit.name + ' (Live)' })).toBeNull();
    expect(await lookup({ ...hit, alia: [] })).toBeNull();
    expect(await lookup({ ...hit, dt: 290000 })).toBeNull();
    expect(await lookup({ ...hit, ar: [{ name: '另一位歌手' }] })).toBeNull();
  });

  it('uses NetEase account requests without the address override and stops on authorization denial', async () => {
    const search = reply({ result: { songs: [{ id: 12345, name: track.title, dt: 180000, ar: [{ name: track.artist }] }] } });
    const { request, requester } = mockHttp(config => config.url.includes('/cloudsearch/')
      ? search
      : reply({}, 403));
    await expect(rescueTrackAcrossPlatforms(track, { netease: account('netease') }, 'super', requester))
      .resolves.toBeNull();
    expect(request.mock.calls.map(([config]) => new URL(config.url).pathname)).toEqual([
      '/weapi/cloudsearch/get/web', '/weapi/song/enhance/player/url/v1',
    ]);
    for (const [config] of request.mock.calls) {
      expect(config.headers?.Cookie).toContain('MUSIC_U=fixture');
      expect(config.headers).not.toHaveProperty('X-Real-IP');
    }
    request.mockImplementation(config => config.url.includes('/cloudsearch/') ? search : reply({
      data: [{ url: 'https://m7.music.126.net/fixture.mp3' }],
    }));
    await expect(rescueTrackAcrossPlatforms(track, { netease: account('netease') }, 'high', requester))
      .resolves.toMatchObject({ source: 'lx-online:netease', url: 'https://m7.music.126.net/fixture.mp3' });
  });

  it('rejects a foreign media host and can select the authorized KuGou lane', async () => {
    const { request, requester } = mockHttp(config => {
      const url = new URL(config.url);
      if (url.hostname === 'u.y.qq.com') {
        return typeof config.data === 'string' ? qqSearch() : qqStreams(
          [{ purl: 'M500fixture.mp3' }], 'https://qq.com.fixture.invalid/',
        );
      }
      if (url.hostname === 'mobilecdn.kugou.com') {
        return reply({ data: { info: [
          { hash: 'abcdef1234567890', songname: track.title, singername: track.artist, duration: 180 },
        ] } });
      }
      if (url.hostname === 'm.kugou.com' && url.searchParams.get('hash') === 'abcdef1234567890') {
        return reply({ play_url: 'https://media.kugou.com/fixture.mp3' });
      }
      throw new Error('Unexpected fixture endpoint');
    });
    const target = { ...track, platform: 'netease' as const };
    await expect(rescueTrackAcrossPlatforms(target, { qq: account('qq') }, 'high', requester)).resolves.toBeNull();
    await expect(rescueTrackAcrossPlatforms(target, { qq: account('qq'), kugou: account('kugou') }, 'high', requester))
      .resolves.toMatchObject({ source: 'lx-online:kugou', url: 'https://media.kugou.com/fixture.mp3' });
    expect(request.mock.calls.some(([config]) => new URL(config.url).hostname === 'm.kugou.com')).toBe(true);
  });

  it('skips insufficient, original, excluded and disabled sources before HTTP', async () => {
    const { request, requester } = mockHttp(() => qqSearch());
    const resolve = (accounts: Parameters<typeof rescueTrackAcrossPlatforms>[1], excludeSource?: string) =>
      rescueTrackAcrossPlatforms(track, accounts, 'high', requester, { excludeSource });
    await expect(resolve({ qq: { ...account('qq'), canPlayFormalTracks: false }, kugou: account('kugou') }))
      .resolves.toBeNull();
    await expect(resolve({ qq: account('qq') }, 'lx-online:qq')).resolves.toBeNull();
    toggleSource('qq');
    await expect(resolve({ qq: account('qq') })).resolves.toBeNull();
    toggleSource('qq');
    toggleSource('lx-online');
    await expect(resolve({ qq: account('qq') })).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(sourceEnabled('lx-local')).toBe(true);
  });

  it.each(['abort', 'timeout'] as const)('discards late HTTP after %s without trying another request', async reason => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let complete!: (response: HttpResponse) => void;
    const { request, requester } = mockHttp(() => new Promise(resolve => { complete = resolve; }));
    const pending = rescueTrackAcrossPlatforms(track, { qq: account('qq') }, 'high', requester, {
      signal: controller.signal, timeoutMs: 50,
    });
    if (reason === 'abort') controller.abort();
    else await vi.advanceTimersByTimeAsync(51);
    await expect(pending).resolves.toBeNull();
    complete(qqSearch());
    await vi.runAllTimersAsync();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('exposes independent switches for online LX and the imported local library', () => {
    function Settings() {
      const [plugins, setPlugins] = useState<PluginMeta[]>([]);
      return <PluginsTab plugins={plugins} onSetPlugins={setPlugins} sourceScope="all"
        onSetSourceScope={vi.fn()} onStatusMessage={vi.fn()} />;
    }
    render(<Settings />);
    const online = screen.getByRole('switch', { name: '启用或停用 LX 在线音源' });
    const local = screen.getByRole('switch', { name: '启用或停用 LX 本地曲库' });
    fireEvent.click(online);
    expect(online).toHaveAttribute('aria-checked', 'false');
    expect(local).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(local);
    fireEvent.click(online);
    expect(online).toHaveAttribute('aria-checked', 'true');
    expect(local).toHaveAttribute('aria-checked', 'false');
  });
});
