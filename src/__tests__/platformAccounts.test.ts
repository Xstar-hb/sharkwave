import { describe, expect, it, vi } from 'vitest';
import {
  extractCookiesFromResponse,
  httpRequest,
  mergeCookieHeader,
  type HttpRequester,
} from '../plugins/httpBridge';
import { buildAlbumsFromPlaylists, encryptWeapi } from '../lib/neteaseWeapi';
import {
  createNeteaseQr,
  fetchNeteaseSongUrl,
  pollNeteaseQr,
  syncNeteaseAccount,
} from '../services/platforms/neteaseService';
import {
  computePtQrToken,
  fetchQQLyric,
  fetchQQSongUrl,
  pollQQQr,
} from '../services/platforms/qqService';
import {
  createKuGouQr,
  fetchKuGouLyric,
  fetchKuGouSongUrl,
  pollKuGouQr,
} from '../services/platforms/kugouService';
import { useLibraryStore } from '../store/useLibraryStore';
import { DEMO_ALBUMS } from '../data/demoLibrary';

describe('platform account sync (NetEase / QQ / KuGou)', () => {
  it('encrypts NetEase weapi payload into URL-encoded params and 256-hex encSecKey', () => {
    const body = encryptWeapi({ type: 1 });
    const parsed = new URLSearchParams(body);
    expect(parsed.get('params')).toBeTruthy();
    expect(parsed.get('encSecKey')).toMatch(/^[0-9a-f]{256}$/);
  });

  it('extracts multi-value Set-Cookie headers including Expires dates with commas', () => {
    const extracted = extractCookiesFromResponse({
      headers: {
        'set-cookie':
          'MUSIC_U=abc123; Expires=Wed, 21 Oct 2027 07:28:00 GMT; Path=/, __csrf=xyz999; Path=/',
      },
    });
    expect(extracted.MUSIC_U).toBe('abc123');
    expect(extracted.__csrf).toBe('xyz999');
    expect(mergeCookieHeader('old=1', extracted)).toContain('MUSIC_U=abc123');
  });

  it('creates and polls NetEase QR login through confirmed account profile', async () => {
    const mockReq: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('/weapi/login/qrcode/unikey')) {
        return { status: 200, headers: {}, data: { code: 200, unikey: 'test-key-1' } as never };
      }
      if (cfg.url.includes('/weapi/login/qrcode/client/login')) {
        return {
          status: 200,
          headers: {},
          setCookies: ['MUSIC_U=secret_token_val; Path=/'],
          data: { code: 803, message: '授权登录成功' } as never,
        };
      }
      if (cfg.url.includes('/weapi/nuser/account/get')) {
        return {
          status: 200,
          headers: {},
          data: {
            code: 200,
            profile: {
              userId: 645769173,
              nickname: '星稀_XStar',
              avatarUrl: 'http://p1.music.126.net/avatar.jpg',
              vipType: 11,
            },
          } as never,
        };
      }
      throw new Error(`Unexpected URL ${cfg.url}`);
    });

    const session = await createNeteaseQr(mockReq);
    expect(session.token).toBe('test-key-1');
    expect(session.qrImageDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const poll = await pollNeteaseQr(session.token, mockReq);
    expect(poll.status).toBe('confirmed');
    expect(poll.account?.uid).toBe('645769173');
    expect(poll.account?.nickname).toBe('星稀_XStar');
    expect(poll.account?.avatarUrl).toBe('https://p1.music.126.net/avatar.jpg');
    expect(poll.account?.vip).toBe(true);
    expect(poll.account?.cookie).toContain('MUSIC_U=secret_token_val');
  });

  it('syncs NetEase account playlists and builds 3D albums into library store cleanly', async () => {
    const mockReq: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('/weapi/user/playlist')) {
        return {
          status: 200,
          headers: {},
          data: {
            code: 200,
            playlist: [{ id: 993202266, name: '星稀_XStar喜欢的音乐', trackCount: 2 }],
          } as never,
        };
      }
      if (cfg.url.includes('/weapi/v6/playlist/detail')) {
        return {
          status: 200,
          headers: {},
          data: {
            code: 200,
            playlist: {
              id: 993202266,
              name: '星稀_XStar喜欢的音乐',
              coverImgUrl: 'https://p1.music.126.net/cover.jpg',
              creator: { nickname: '星稀_XStar' },
              tracks: [
                {
                  id: 101,
                  name: '我要找到你',
                  dt: 215000,
                  ar: [{ name: '冯子晨' }],
                  al: { name: '我要找到你', picUrl: 'https://p1.music.126.net/a1.jpg' },
                },
                {
                  id: 102,
                  name: 'Bones',
                  dt: 240000,
                  ar: [{ name: 'Low Roar' }],
                  al: { name: 'Once in a Long, Long While', picUrl: 'https://p1.music.126.net/a2.jpg' },
                },
              ],
            },
          } as never,
        };
      }
      throw new Error(`Unexpected URL ${cfg.url}`);
    });

    const synced = await syncNeteaseAccount(
      {
        platform: 'netease',
        uid: '645769173',
        nickname: '星稀_XStar',
        loginMethod: 'uid',
        connectedAt: Date.now(),
        visible: true,
      },
      mockReq,
    );

    expect(synced.playlists).toHaveLength(1);
    expect(synced.albums).toHaveLength(2);
    expect(synced.trackCount).toBe(2);
    expect(buildAlbumsFromPlaylists(synced.playlists, 'netease')).toHaveLength(2);

    useLibraryStore.getState().syncPlatformLibrary('netease', synced.playlists, synced.albums);
    expect(useLibraryStore.getState().albums.some((a) => a.title === '我要找到你')).toBe(true);

    useLibraryStore.getState().removePlatformLibrary('netease');
    expect(useLibraryStore.getState().albums.length).toBe(DEMO_ALBUMS.length);
  });

  it('computes QQ ptqrtoken and parses QQ/KuGou QR poll responses', async () => {
    expect(computePtQrToken('test-qrsig')).toBeGreaterThan(0);

    const qqReq: HttpRequester = vi.fn(async () => ({
      status: 200,
      headers: {},
      data: "ptuiCB('67','0','','0','二维码认证中。','')" as never,
    }));
    const qqPoll = await pollQQQr('abc', qqReq);
    expect(qqPoll.status).toBe('scanned');

    const kgReq: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('/v2/qrcode?')) {
        return {
          status: 200,
          headers: {},
          data: { status: 1, data: { qrcode: 'kg-code-1', qrcode_img: 'data:image/png;base64,AAA' } } as never,
        };
      }
      return {
        status: 200,
        headers: {},
        data: {
          status: 1,
          data: { status: 4, nickname: '酷狗音乐用户', userid: 8888, token: 'kg-tok' },
        } as never,
      };
    });
    const kgQr = await createKuGouQr(kgReq);
    expect(kgQr.token).toBe('kg-code-1');
    const kgPoll = await pollKuGouQr(kgQr.token, kgReq);
    expect(kgPoll.status).toBe('confirmed');
    expect(kgPoll.account?.uid).toBe('8888');
  });

  it('resolves NetEase audio via eapi with X-Real-IP + quality downgrade, plus QQ & KuGou direct URLs', async () => {
    const neteaseReq: HttpRequester = vi.fn(async (cfg) => {
      expect(cfg.headers?.['X-Real-IP']).toBeTruthy();
      expect(cfg.headers?.Cookie).toContain('os=pc');
      if (cfg.url.includes('/eapi/song/enhance/player/url/v1')) {
        // Simulate first level (exhigh) returning empty, second (standard) returning playable trial stream
        const callCount = (neteaseReq as ReturnType<typeof vi.fn>).mock.calls.length;
        if (callCount === 1) {
          return { status: 200, headers: {}, data: { data: [{ url: null }] } as never };
        }
        return {
          status: 200,
          headers: {},
          data: {
            data: [{ url: 'http://m7.music.126.net/test.mp3', freeTrialInfo: { start: 0, end: 30 } }],
          } as never,
        };
      }
      return { status: 200, headers: {}, data: {} as never };
    });

    const neteaseUrl = await fetchNeteaseSongUrl('netease:472045267', undefined, 'high', neteaseReq);
    expect(neteaseUrl?.url).toBe('https://m7.music.126.net/test.mp3');
    expect(neteaseUrl?.isTrial).toBe(true);

    const qqReq: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('musicu.fcg')) {
        return {
          status: 200,
          headers: {},
          data: {
            req_0: {
              data: {
                sip: ['http://ws.stream.qqmusic.qq.com/'],
                midurlinfo: [{ purl: 'M500test.mp3?vkey=abc' }],
              },
            },
          } as never,
        };
      }
      return { status: 200, headers: {}, data: { lyric: '[00:01.00]Hello QQ' } as never };
    });
    const qqUrl = await fetchQQSongUrl('qq:001Qu4I30eVFYb', 'uin=12345', qqReq);
    expect(qqUrl?.url).toBe('https://ws.stream.qqmusic.qq.com/M500test.mp3?vkey=abc');
    const qqLrc = await fetchQQLyric('qq:001Qu4I30eVFYb', undefined, qqReq);
    expect(qqLrc).toContain('Hello QQ');

    const kgUrl = await fetchKuGouSongUrl('kugou:ABCDEF1234567890', undefined, vi.fn(async () => ({
      status: 200,
      headers: {},
      data: { url: 'http://fs.ios.kugou.com/demo.mp3' } as never,
    })));
    expect(kgUrl?.url).toBe('https://fs.ios.kugou.com/demo.mp3');
  });

  it('handles JSONP payloads in httpRequest, wxuin + super FLAC in QQ, non-JSON HTML in NetEase, and KuGou lyrics', async () => {
    const jsonpFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: 200,
          headers: {},
          data: 'MusicJsonCallback({"lyric":"[00:05.00]JSONP QQ Line"});',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const jsonpRes = await httpRequest<{ lyric?: string }>(
      { url: 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg', responseType: 'json' },
      jsonpFetch,
    );
    expect(jsonpRes.data.lyric).toBe('[00:05.00]JSONP QQ Line');

    const qqFlacReq: HttpRequester = vi.fn(async (cfg) => {
      const body = cfg.data as { req_0: { param: { filename: string[]; uin: string } } };
      expect(body.req_0.param.uin).toBe('998877');
      expect(body.req_0.param.filename[0]).toBe('F000001Qu4I30eVFYb.flac');
      return {
        status: 200,
        headers: {},
        data: {
          req_0: {
            data: {
              sip: ['https://ws.stream.qqmusic.qq.com/'],
              midurlinfo: [{ purl: 'F000001Qu4I30eVFYb.flac?vkey=ok' }],
            },
          },
        } as never,
      };
    });
    const flacRes = await fetchQQSongUrl(
      'qq:001Qu4I30eVFYb',
      'wxuin=o0998877; qm_keyst=abc',
      qqFlacReq,
      'super',
    );
    expect(flacRes?.url).toBe('https://ws.stream.qqmusic.qq.com/F000001Qu4I30eVFYb.flac?vkey=ok');

    // NetEase non-JSON HTML gateway response returns null cleanly instead of throwing SyntaxError
    const htmlReq: HttpRequester = vi.fn(async () => ({
      status: 502,
      headers: {},
      data: '<html><body>502 Bad Gateway</body></html>' as never,
    }));
    await expect(fetchNeteaseSongUrl('netease:123456', undefined, 'high', htmlReq)).resolves.toBeNull();

    // KuGou LRC endpoint returns timed lyrics cleanly
    const kgLrc = await fetchKuGouLyric(
      'kugou:ABCDEF1234567890',
      undefined,
      vi.fn(async () => ({
        status: 200,
        headers: {},
        data: '[00:12.00]海风吹过黑胶唱片' as never,
      })),
    );
    expect(kgLrc).toContain('[00:12.00]海风吹过黑胶唱片');
  });
});
