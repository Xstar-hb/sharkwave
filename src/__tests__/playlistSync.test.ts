import { describe, expect, it, vi } from 'vitest';
import { useAccountStore } from '../store/useAccountStore';
import type { AlbumCard } from '../types/music';
import type { HttpRequestConfig, HttpRequester, HttpResponse } from '../plugins/httpBridge';
import { PluginManager } from '../plugins/pluginManager';
import {
  parsePlaylistInput,
  resyncPlaylist,
  syncExternalPlaylist,
} from '../plugins/playlistSync';

describe('parsePlaylistInput', () => {
  it('extracts NetEase playlist ID from noisy Chinese share text and hash URLs', () => {
    expect(
      parsePlaylistInput('分享歌单《深夜》 https://y.music.163.com/m/playlist?id=123456 (@网易云音乐)'),
    ).toEqual({
      platform: 'netease',
      id: '123456',
      originalUrl: 'https://y.music.163.com/m/playlist?id=123456',
    });

    expect(
      parsePlaylistInput('快来看看我的歌单：https://music.163.com/#/playlist?id=987654321&userid=42。'),
    ).toEqual({
      platform: 'netease',
      id: '987654321',
      originalUrl: 'https://music.163.com/#/playlist?id=987654321&userid=42',
    });

    expect(parsePlaylistInput('https://music.163.com/playlist/556677')).toEqual({
      platform: 'netease',
      id: '556677',
      originalUrl: 'https://music.163.com/playlist/556677',
    });
  });

  it('extracts QQ Music playlist ID from noisy share links and details/disstid URLs', () => {
    expect(
      parsePlaylistInput('分享QQ音乐歌单《夜航》https://y.qq.com/n/ryqq/playlist/8899001122 快来听'),
    ).toEqual({
      platform: 'qq',
      id: '8899001122',
      originalUrl: 'https://y.qq.com/n/ryqq/playlist/8899001122',
    });

    expect(
      parsePlaylistInput('https://i.y.qq.com/n2/m/share/details/taoge.html?id=77665544'),
    ).toEqual({
      platform: 'qq',
      id: '77665544',
      originalUrl: 'https://i.y.qq.com/n2/m/share/details/taoge.html?id=77665544',
    });

    expect(parsePlaylistInput('https://y.qq.com/portal/playlist/443322.html')).toEqual({
      platform: 'qq',
      id: '443322',
      originalUrl: 'https://y.qq.com/portal/playlist/443322.html',
    });
  });

  it('extracts KuGou playlist ID from special/single, gcid_, listid, and share copy', () => {
    expect(
      parsePlaylistInput('酷狗分享《公路歌单》https://www.kugou.com/yy/special/single/234567.html（打开听）'),
    ).toEqual({
      platform: 'kugou',
      id: '234567',
      originalUrl: 'https://www.kugou.com/yy/special/single/234567.html',
    });

    expect(parsePlaylistInput('https://m.kugou.com/share/zlist.html?listid=87654&type=0')).toEqual({
      platform: 'kugou',
      id: '87654',
      originalUrl: 'https://m.kugou.com/share/zlist.html?listid=87654&type=0',
    });

    expect(parsePlaylistInput('gcid_3z240abcdef12345')).toEqual({
      platform: 'kugou',
      id: 'gcid_3z240abcdef12345',
    });
  });

  it('handles prefixed raw IDs and rejects empty or invalid text', () => {
    expect(parsePlaylistInput('netease:12345')).toEqual({ platform: 'netease', id: '12345' });
    expect(parsePlaylistInput('qq:998877')).toEqual({ platform: 'qq', id: '998877' });
    expect(parsePlaylistInput('   ')).toBeNull();
    expect(parsePlaylistInput('这里没有任何链接或ID')).toBeNull();
  });

  it('parses t1.kugou.com short links and trims Chinese semicolons, colons, and brackets', () => {
    expect(
      parsePlaylistInput('酷狗短链：https://t1.kugou.com/abc123XYZ；快听'),
    ).toEqual({
      platform: 'kugou',
      id: 'abc123XYZ',
      originalUrl: 'https://t1.kugou.com/abc123XYZ',
    });

    expect(
      parsePlaylistInput('https://y.music.163.com/m/playlist?id=123456；快来听'),
    ).toEqual({
      platform: 'netease',
      id: '123456',
      originalUrl: 'https://y.music.163.com/m/playlist?id=123456',
    });

    expect(
      parsePlaylistInput('https://y.qq.com/n/ryqq/playlist/8899001122]快听'),
    ).toEqual({
      platform: 'qq',
      id: '8899001122',
      originalUrl: 'https://y.qq.com/n/ryqq/playlist/8899001122',
    });

    expect(
      parsePlaylistInput('https://music.163.com/playlist?id=111222：很好听'),
    ).toEqual({
      platform: 'netease',
      id: '111222',
      originalUrl: 'https://music.163.com/playlist?id=111222',
    });
  });

  it('rejects spoofed lookalike domains and non-numeric playlist query IDs', () => {
    expect(parsePlaylistInput('https://evil-163.com/playlist?id=123456')).toBeNull();
    expect(parsePlaylistInput('https://163.com.evil.example/playlist?id=123456')).toBeNull();
    expect(parsePlaylistInput('https://evil-y.qq.com/n/ryqq/playlist/8899001122')).toBeNull();
    expect(parsePlaylistInput('https://y.qq.com.evil.example/n/ryqq/playlist/8899001122')).toBeNull();
    expect(parsePlaylistInput('https://fakekugou.com/yy/special/single/234567.html')).toBeNull();
    expect(parsePlaylistInput('https://kugou.com.evil.example/yy/special/single/234567.html')).toBeNull();
    expect(parsePlaylistInput('https://music.163.com/playlist?id=notanumber')).toBeNull();
    expect(parsePlaylistInput('https://www.kugou.com/share/zlist.html?listid=abc')).toBeNull();
  });
});

describe('syncExternalPlaylist & resyncPlaylist', () => {
  it('keeps public KuGou special IDs separate from account-local IDs', async () => {
    const previous = useAccountStore.getState().accounts;
    const paths: string[] = [];
    const request: HttpRequester = async cfg => {
      paths.push(new URL(cfg.url).pathname);
      return { status: 200, headers: {}, data: { status: 1, data: { info: [
        { hash: '11111111', filename: '示例' },
      ] } } as never };
    };
    try {
      useAccountStore.setState({ accounts: { ...previous, kugou: {
        platform: 'kugou', uid: '12345', loginMethod: 'qr', token: 'fixture',
        nickname: 'Test', visible: true, connectedAt: 1,
      } } });
      await syncExternalPlaylist('https://www.kugou.com/yy/special/single/234567.html', new PluginManager(), request);
      expect(paths).toEqual(['/api/v3/special/song']);
    } finally {
      useAccountStore.setState({ accounts: previous });
    }
  });

  it('imports the collection named by an official KuGou short link, never its short code', async () => {
    const input = '酷狗分享《旅行》https://t1.kugou.com/testShare';
    const paths: string[] = [];
    const request: HttpRequester = async cfg => {
      const url = new URL(cfg.url);
      paths.push(url.pathname);
      if (url.hostname === 't1.kugou.com') {
        expect(cfg.followRedirects).toBe(false);
        expect(cfg.headers?.Cookie).toBeUndefined();
        return { status: 302, headers: { location: 'https://www.kugou.com/songlist/gcid_abc123/' } as Record<string, string>, data: '' as never };
      }
      expect(url.searchParams.get('global_collection_id')).toBe('gcid_abc123');
      return { status: 200, headers: {}, data: { status: 1, data: { info: [
        { hash: '11111111', filename: '示例' },
      ] } } as never };
    };
    const card = await syncExternalPlaylist(input, new PluginManager(), request);
    expect(card.id).toBe('synced:kugou:gcid_abc123');
    expect(card.tracks[0].title).toBe('示例');
    expect(paths).toEqual(['/testShare', '/pubsongs/v2/get_other_list_file_nofilt']);
  });

  it('does not follow a foreign KuGou short link or retry a denied collection as a special ID', async () => {
    const paths: string[] = [];
    const request: HttpRequester = async cfg => {
      paths.push(new URL(cfg.url).hostname);
      if (cfg.url.includes('t1.kugou.com')) {
        return { status: 302, headers: { location: 'https://example.org/gcid_abc/' } as Record<string, string>, data: '' as never };
      }
      return { status: 200, headers: {}, data: { status: 0, error_code: 20028 } as never };
    };
    await expect(syncExternalPlaylist('https://t1.kugou.com/testShare', new PluginManager(), request))
      .rejects.toThrow(/分享链接/);
    await expect(syncExternalPlaylist('gcid_test', new PluginManager(), request)).rejects.toThrow(/20028/);
    expect(paths).toEqual(['t1.kugou.com', 'gateway.kugou.com']);
  });

  it('prefers matching enabled plugin importMusicSheet when available', async () => {
    const manager = new PluginManager();
    manager.importFromSource(`
      module.exports = {
        platform: '网易云音乐',
        version: '1.0.0',
        async importMusicSheet(urlLike) {
          return [{
            id: 'ne-1',
            title: '晴天',
            artist: '周杰伦',
            album: '叶惠美',
            artwork: 'https://p1.music.126.net/cover.jpg',
            duration: 269,
            urlLike,
          }];
        },
      };
    `);

    const requester = vi.fn();
    const rawShare = '分享歌单《青春》 https://y.music.163.com/m/playlist?id=123456 (@网易云音乐)';
    const card = await syncExternalPlaylist(rawShare, manager, requester);

    expect(requester).not.toHaveBeenCalled();
    expect(card.kind).toBe('playlist');
    expect(card.sourceUrl).toBe(rawShare);
    expect(card.platform).toBe('netease');
    expect(card.tracks).toHaveLength(1);
    expect(card.tracks[0].title).toBe('晴天');
    expect(card.colorBucket).toBeDefined();
    expect(card.syncedAt).toBeGreaterThan(0);
  });

  it('falls back to NetEase public playlist metadata API when no plugin matches', async () => {
    const manager = new PluginManager();
    const mockFn = vi.fn(
      async (_cfg: HttpRequestConfig): Promise<HttpResponse<unknown>> => ({
        status: 200,
        headers: {},
        data: {
          playlist: {
            id: 123456,
            name: '深夜电台',
            coverImgUrl: 'https://p2.music.126.net/night.jpg',
            description: '城市夜归人',
            tracks: [
              {
                id: 1001,
                name: '夜曲',
                dt: 226000,
                ar: [{ name: '周杰伦' }],
                al: { name: '十一月的萧邦', picUrl: 'https://p2.music.126.net/nocturne.jpg' },
              },
            ],
          },
        },
      }),
    );

    const card = await syncExternalPlaylist(
      'https://y.music.163.com/m/playlist?id=123456',
      manager,
      mockFn as unknown as HttpRequester,
    );

    expect(mockFn).toHaveBeenCalledTimes(1);
    expect(mockFn.mock.calls[0][0].url).toContain('music.163.com/weapi/v6/playlist/detail');
    expect(card.title).toBe('深夜电台');
    expect(card.platform).toBe('netease');
    expect(card.kind).toBe('playlist');
    expect(card.tracks).toHaveLength(1);
    expect(card.tracks[0]).toMatchObject({
      title: '夜曲',
      artist: '周杰伦',
      album: '十一月的萧邦',
      duration: 226,
      platform: 'netease',
    });
  });

  it('preserves existing card id when resyncing a playlist in place', async () => {
    const manager = new PluginManager();
    const mockFn = vi.fn(
      async (_cfg: HttpRequestConfig): Promise<HttpResponse<unknown>> => ({
        status: 200,
        headers: {},
        data: {
          playlist: {
            id: 123456,
            name: '深夜电台 v2',
            coverImgUrl: 'https://p2.music.126.net/night2.jpg',
            tracks: [
              {
                id: 1002,
                name: '一路向北',
                dt: 295000,
                ar: [{ name: '周杰伦' }],
                al: { name: 'J III', picUrl: 'https://p2.music.126.net/north.jpg' },
              },
            ],
          },
        },
      }),
    );

    const existing: AlbumCard = {
      id: 'custom-user-playlist-id',
      title: '深夜电台',
      subtitle: '1 首',
      artwork: 'https://p2.music.126.net/night.jpg',
      dominantColor: '#0E78A8',
      colorBucket: 'ocean',
      platform: 'netease',
      kind: 'playlist',
      sourceUrl: 'https://music.163.com/playlist?id=123456',
      tracks: [],
      syncedAt: 1,
    };

    const updated = await resyncPlaylist(existing, manager, mockFn as unknown as HttpRequester);
    expect(updated.id).toBe('custom-user-playlist-id');
    expect(updated.title).toBe('深夜电台 v2');
    expect(updated.tracks).toHaveLength(1);
    expect(updated.tracks[0].title).toBe('一路向北');
    expect(updated.syncedAt).toBeGreaterThan(1);
  });
});
