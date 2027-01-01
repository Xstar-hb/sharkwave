import { describe, expect, it, vi } from 'vitest';
import {
  extractCookiesFromResponse,
  httpRequest,
  mergeCookieHeader,
  type HttpRequester,
} from '../plugins/httpBridge';
import { buildAlbumsFromPlaylists, encryptWeapi } from '../lib/neteaseWeapi';
import {
  fetchPublicChart,
  createNeteaseQr,
  fetchNeteaseSongUrl,
  neteaseCatalogIssue,
  pollNeteaseQr,
  syncNeteaseAccount,
} from '../services/platforms/neteaseService';
import { playbackNotice, type PlaybackIssue } from '../services/platforms/playbackNotice';
import {
  computePtQrToken,
  fetchQQLyric,
  fetchQQSongUrl,
  pollQQQr,
} from '../services/platforms/qqService';
import {
  createKuGouQr,
  fetchKuGouLyric,
  fetchKuGouPlaylistCard,
  fetchKuGouSongUrl,
  loginKuGouWithSmsCode,
  pollKuGouQr,
  sendKuGouSmsCode,
  syncKuGouAccount,
} from '../services/platforms/kugouService';
import {
  createKuGouLiteDevice,
  kugouAes256CbcDecrypt,
  kugouAes256CbcEncrypt,
  kugouRsaNoPaddingHex,
  signatureKuGouLiteAndroid,
} from '../services/platforms/kugouSmsAuth';
import { normalizePlatformAccount } from '../store/useAccountStore';
import { selectAutoSyncTargets } from '../lib/appSyncHelpers';
import { useLibraryStore } from '../store/useLibraryStore';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { syncPlatformTrackFavorite } from '../services/platforms';
import { computeQQGtk } from '../services/platforms/qqService';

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
    expect(poll.account).toMatchObject({ authStatus: 'authenticated', canPlayFormalTracks: true });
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

  it('keeps looking for the signed-in full stream when the first quality only offers a preview', async () => {
    let attempts = 0;
    const request: HttpRequester = vi.fn(async () => ({
      status: 200, headers: {},
      data: { data: [++attempts === 1
        ? { url: 'https://example.invalid/preview', freeTrialInfo: { start: 0, end: 30 }, fee: 1 }
        : { url: 'https://example.invalid/full', freeTrialInfo: null, fee: 1 }] } as never,
    }));
    const result = await fetchNeteaseSongUrl('netease:123', 'MUSIC_U=test', 'high', request);
    expect(result).toMatchObject({ url: 'https://example.invalid/full', isTrial: false });
  });

  it('keeps the account for the web fallback after previews, without accepting expired audio', async () => {
    const request: HttpRequester = vi.fn(async cfg => ({
      status: 200, headers: {},
      data: { data: [cfg.url.includes('/weapi/')
        ? { url: 'https://example.invalid/full' }
        : { url: 'https://example.invalid/expired?exp=1000000000' }] } as never,
    }));
    const result = await fetchNeteaseSongUrl('123', 'MUSIC_U=test', 'high', request);
    expect(result?.url).toBe('https://example.invalid/full');
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      headers: expect.objectContaining({ Cookie: expect.stringContaining('MUSIC_U=test') }),
    }));
  });

  it.each([
    [{ url: null, fee: 1 }, 'vip'],
    [{ url: null, fee: 8 }, undefined],
    [{ url: null, code: 404 }, undefined],
    [{ url: null, message: '暂无版权' }, 'copyright'],
    [{ url: null, message: '需单独购买' }, 'purchase'],
    [{ url: null, code: 301 }, 'login'],
    [{ url: 'https://example.invalid/sample', freeTrialInfo: { end: 30 } }, 'preview'],
  ] as const)('only reports supported playback reasons for %j', async (entry, expected) => {
    const requester: HttpRequester = vi.fn(async () => ({
      status: 200, headers: {}, data: { data: [entry] } as never,
    }));
    let issue: PlaybackIssue | undefined;
    const result = await fetchNeteaseSongUrl('123', undefined, 'high', requester, {
      onIssue: value => { issue = value; },
    });
    expect(issue).toBe(expected);
    expect(result?.isTrial ?? true).toBe(true);
    if (expected === 'login') expect(requester).toHaveBeenCalledTimes(1);
  });

  it('separates an account with VIP from public playlist access and unconfirmed rights', () => {
    const account = { platform: 'netease', uid: '1', nickname: 'test', vip: true,
      loginMethod: 'qr', cookie: 'MUSIC_U=test', connectedAt: 0, visible: true } as const;
    expect(playbackNotice('vip', account)).toBe('VIP 歌曲，网易云暂未提供完整版');
    expect(playbackNotice('vip', { ...account, loginMethod: 'uid' })).toContain('请先登录');
    expect(playbackNotice(undefined, account)).not.toMatch(/VIP|版权/);
  });

  it('distinguishes the two catalog statuses by exact ID without inferring a rights cause', async () => {
    const request: HttpRequester = vi.fn(async () => ({
      status: 200, headers: {}, data: { privileges: [
        { id: 2659565914, fee: 1, st: 0 },
        { id: 186016, fee: 0, st: -200 },
      ] } as never,
    }));
    expect(await neteaseCatalogIssue('netease:2659565914', request)).toBe('vip');
    const unavailable = await neteaseCatalogIssue('netease:186016', request);
    expect(unavailable).toBe('unavailable');
    expect(playbackNotice(unavailable)).not.toMatch(/版权|VIP/);
    expect(await neteaseCatalogIssue('netease:42', request)).toBeUndefined();
  });

  it('stops the lookup when the current song changes', async () => {
    const controller = new AbortController();
    const request: HttpRequester = vi.fn(async () => {
      controller.abort();
      return { status: 200, headers: {}, data: { data: [{ url: 'https://example.invalid/full' }] } as never };
    });
    expect(await fetchNeteaseSongUrl('123', undefined, 'high', request,
      { signal: controller.signal })).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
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

  it('signs KuGou Concept/Lite SMS requests, handles risk control/fallback hosts, and syncs Lite playlists', async () => {
    const dev = createKuGouLiteDevice('unit-seed-1');
    expect(dev.guid).toMatch(/^[0-9a-f]{32}$/);
    expect(dev.mid).toMatch(/^\d+$/);

    const enc = kugouAes256CbcEncrypt({ mobile: '13800138000', code: '123456' }) as {
      str: string;
      key: string;
    };
    const dec = kugouAes256CbcDecrypt(enc.str, enc.key);
    expect(dec).toEqual({ mobile: '13800138000', code: '123456' });

    const rsaHex = kugouRsaNoPaddingHex({ clienttime_ms: 1700000000000, key: enc.key });
    expect(rsaHex).toMatch(/^[0-9A-F]{256}$/);

    const sig = signatureKuGouLiteAndroid({ a: 1, b: 'two' }, '{"ok":true}');
    expect(sig).toMatch(/^[0-9a-f]{32}$/);

    // Invalid phone number rejected upfront
    await expect(sendKuGouSmsCode('12345')).rejects.toThrow('11 位');

    // Primary host 502 falls back to loginserviceretry cleanly
    const smsReq: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.startsWith('https://login-user.kugou.com/v7/send_mobile_code')) {
        return { status: 502, headers: {}, data: {} as never };
      }
      expect(cfg.url.startsWith('https://loginserviceretry.kugou.com/v7/send_mobile_code')).toBe(
        true,
      );
      expect(typeof cfg.data).toBe('string');
      return { status: 200, headers: {}, data: { status: 1, msg: '验证码已发送' } as never };
    });
    await expect(sendKuGouSmsCode('13800138000', smsReq)).resolves.toEqual({
      message: '验证码已发送',
    });

    // SMS code verification decrypts secu_params and builds session cookie
    const loginReq: HttpRequester = vi.fn(async (cfg) => {
      expect(cfg.url).toContain('/v7/login_by_verifycode');
      const body = JSON.parse(String(cfg.data)) as {
        pk: string;
        params: string;
        mobile: string;
        gitversion: string;
      };
      expect(body.pk).toMatch(/^[0-9A-F]{256}$/);
      expect(body.mobile).toBe('13*****0');
      expect(body.gitversion).toBe('5f0b7c4');
      return {
        status: 200,
        headers: {},
        data: {
          status: 1,
          data: {
            userid: 778899,
            token: 'kg-lite-token-999',
            nickname: '沙克音乐',
            vip_type: 1,
          },
        } as never,
      };
    });
    const account = await loginKuGouWithSmsCode('13800138000', '654321', loginReq);
    expect(account.uid).toBe('778899');
    expect(account.token).toBe('kg-lite-token-999');
    expect(account.vip).toBe(true);
    expect(account.loginMethod).toBe('sms');
    expect(account.cookie).toContain('userid=778899');
    expect(account.cookie).toContain('appid=3116');

    // Sync falls back to Lite cloudlist POST when standard GET returns empty, and play URL falls back to wwwapi songinfo
    const liteSyncReq: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('/v7/get_all_list') && cfg.method === 'GET') {
        return { status: 200, headers: {}, data: { data: { info: [] } } as never };
      }
      if (cfg.url.includes('/v7/get_all_list') && cfg.method === 'POST') {
        expect(cfg.headers?.['x-router']).toBe('cloudlist.service.kugou.com');
        return {
          status: 200,
          headers: {},
          data: {
            data: {
              self: [{ listid: 505, name: '酷狗概念收藏', pic: '', count: 1 }],
            },
          } as never,
        };
      }
      if (cfg.url.includes('/v4/get_list_all_file')) {
        expect(JSON.parse(String(cfg.data)).listid).toBe(505);
        return {
          status: 200,
          headers: {},
          data: {
            data: { info: [{ hash: 'AABBCCDD11223344', filename: '周杰伦 - 晴天', duration: 269 }] },
          } as never,
        };
      }
      if (cfg.url.includes('getSongInfo.php')) {
        return { status: 200, headers: {}, data: { url: '' } as never };
      }
      expect(cfg.url).toContain('wwwapi.kugou.com/play/songinfo');
      return {
        status: 200,
        headers: {},
        data: { data: { play_url: 'http://fs.ios.kugou.com/fallback.mp3' } } as never,
      };
    });

    const synced = await syncKuGouAccount(account, liteSyncReq);
    expect(synced.playlists).toHaveLength(1);
    expect(synced.trackCount).toBe(1);

    const h5Stream = await fetchKuGouSongUrl(
      'kugou:AABBCCDD11223344',
      account.cookie,
      liteSyncReq,
    );
    expect(h5Stream?.url).toBe('https://fs.ios.kugou.com/fallback.mp3');
  });

  it('syncs track favorites to NetEase, QQ, and KuGou default liked playlists and falls back cleanly when unauthenticated', async () => {
    const neteaseTrack = {
      id: 'netease:123456',
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      artwork: '',
      duration: 269,
      platform: 'netease' as const,
    };
    const qqTrack = {
      id: 'qq:0039MnYb0qxYhV',
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      artwork: '',
      duration: 269,
      platform: 'qq' as const,
      rawPluginItem: { id: 97773, songmid: '0039MnYb0qxYhV' },
    };
    const kugouTrack = {
      id: 'kugou:AABBCCDD11223344',
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      artwork: '',
      duration: 269,
      platform: 'kugou' as const,
      rawPluginItem: { hash: 'AABBCCDD11223344' },
    };

    const req: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('/weapi/radio/like')) {
        return { status: 200, headers: {}, data: { code: 200 } as never };
      }
      if (cfg.url.includes('fcg_music_add2songdir.fcg') || cfg.url.includes('fcg_music_delbatchsong.fcg')) {
        return { status: 200, headers: {}, data: { code: 0 } as never };
      }
      if (cfg.url.includes('gateway.kugou.com/v4/add_song') || cfg.url.includes('gateway.kugou.com/v4/del_song')) {
        return { status: 200, headers: {}, data: { status: 1 } as never };
      }
      throw new Error(`Unexpected favorite URL: ${cfg.url}`);
    });

    expect(computeQQGtk('skeytest')).toBeGreaterThan(0);

    // Unauthenticated returns auth-required
    const unauth = await syncPlatformTrackFavorite(neteaseTrack, true, {}, req);
    expect(unauth.synced).toBe(false);
    expect(unauth.reason).toBe('auth-required');

    // Authenticated calls on all 3 cloud platforms succeed
    const accounts = {
      netease: {
        platform: 'netease' as const,
        uid: '100',
        nickname: 'NE',
        cookie: 'MUSIC_U=abc',
        loginMethod: 'cookie' as const,
        connectedAt: 1,
        visible: true,
      },
      qq: {
        platform: 'qq' as const,
        uid: '123456',
        nickname: 'QQ',
        cookie: 'uin=o123456; p_skey=skeytest',
        loginMethod: 'cookie' as const,
        connectedAt: 1,
        visible: true,
      },
      kugou: {
        platform: 'kugou' as const,
        uid: '654321',
        nickname: 'KG',
        token: 'tok123',
        cookie: 'token=tok123; userid=654321',
        loginMethod: 'sms' as const,
        connectedAt: 1,
        visible: true,
      },
    };

    expect((await syncPlatformTrackFavorite(neteaseTrack, true, accounts, req)).synced).toBe(true);
    expect((await syncPlatformTrackFavorite(neteaseTrack, false, accounts, req)).synced).toBe(true);
    expect((await syncPlatformTrackFavorite(qqTrack, true, accounts, req)).synced).toBe(true);
    expect((await syncPlatformTrackFavorite(qqTrack, false, accounts, req)).synced).toBe(true);
    expect((await syncPlatformTrackFavorite(kugouTrack, true, accounts, req)).synced).toBe(true);
    expect((await syncPlatformTrackFavorite(kugouTrack, false, accounts, req)).synced).toBe(true);

    // Local toggle mirrors onto matching synced platform liked playlist
    useLibraryStore.setState({
      playlists: [
        {
          id: 'synced:netease:999',
          title: '我喜欢的音乐',
          subtitle: 'NE · 0 首',
          artwork: '',
          dominantColor: '#C8324B',
          colorBucket: 'crimson',
          platform: 'netease',
          kind: 'playlist',
          tracks: [],
        },
      ],
    });
    expect(useLibraryStore.getState().toggleFavoriteTrack(neteaseTrack)).toBe(true);
    expect(
      useLibraryStore
        .getState()
        .playlists.find((p) => p.id === 'synced:netease:999')
        ?.tracks.some((t) => t.id === neteaseTrack.id),
    ).toBe(true);
    expect(useLibraryStore.getState().toggleFavoriteTrack(neteaseTrack)).toBe(false);
    expect(
      useLibraryStore
        .getState()
        .playlists.find((p) => p.id === 'synced:netease:999')
        ?.tracks.some((t) => t.id === neteaseTrack.id),
    ).toBe(false);
  });
});

describe('anonymous catalog and account regressions', () => {
  it('uses a single metadata request without an account, dropping malformed rows', async () => {
    const request: HttpRequester = vi.fn(async () => ({
      headers: {}, status: 200, data: { playlist: { tracks: [
        { name: '缺少 ID' }, { id: 42, name: '示例', ar: [{ name: '演唱者' }], dt: 245000 },
      ] } } as never,
    }));
    const chart = await fetchPublicChart(request);
    expect(chart.tracks).toMatchObject([{ title: '示例', artist: '演唱者', duration: 245 }]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET', headers: { Referer: 'https://music.163.com/' },
    }));
  });

  it('handles extended QQ callbacks and refuses an incomplete login or off-site redirect', async () => {
    const request: HttpRequester = vi.fn(async () => ({
      headers: {}, status: 200,
      data: "ptuiCB ( '0', '0', 'https://notqq.com/', '0', 'ok', 'name', '1' );" as never,
    }));
    expect(await pollQQQr('demo', request)).toMatchObject({ status: 'expired' });
    expect(request).toHaveBeenCalledTimes(1);
    const scanned: HttpRequester = async () => ({
      headers: {}, status: 200, data: "ptuiCB ( '67', '0', '', '0', 'msg', '', '1' );" as never,
    });
    expect((await pollQQQr('demo', scanned)).status).toBe('scanned');
  });

  it('never substitutes a same-numbered public collection for a missing personal list', async () => {
    const urls: string[] = [];
    const request: HttpRequester = async cfg => {
      urls.push(cfg.url);
      return { status: 200, headers: {}, data: { data: { info: [] } } as never };
    };
    await expect(fetchKuGouPlaylistCard('2', {
      platform: 'kugou', uid: '23456', loginMethod: 'cookie', token: 'demo', nickname: 'Test',
      cookie: 'userid=23456; token=demo', connectedAt: 1, visible: true,
    }, request, { name: '我喜欢' })).rejects.toThrow('未能拉取');
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every(url => url.includes('/get_list_all_file'))).toBe(true);
  });

  it('accepts exact KuGou user IDs and rejects missing or malformed IDs before connecting', async () => {
    const poll = (data: Record<string, unknown>) => pollKuGouQr('fixture', async () => ({
      status: 200, headers: {}, data: { data: { status: 4, token: 'fixture', ...data } } as never,
    }));
    expect((await poll({ user_id: '3000000011' })).account?.uid).toBe('3000000011');
    expect((await poll({ userid: 'invalid123' })).account).toBeUndefined();
    expect((await poll({})).account).toBeUndefined();
  });

  it('carries KuGou login context into catalog and current personal tracks requests', async () => {
    const calls: { path: string; method: string; uid: unknown; deviceMatches: boolean }[] = [];
    const request: HttpRequester = async cfg => {
      const url = new URL(cfg.url);
      const path = url.pathname;
      const payload = JSON.parse(String(cfg.data ?? '{}'));
      const deviceMatches = url.searchParams.get('dfid') === 'server-device';
      calls.push({ path, method: cfg.method ?? '', uid: payload.userid, deviceMatches });
      let data: unknown;
      if (path.endsWith('/get_userinfo_qrcode')) {
        data = { status: 4, userid: '3000000011', token: 'fixture', dfid: 'server-device' };
      } else if (path.endsWith('/get_all_list')) {
        if (!deviceMatches || cfg.method !== 'POST' || payload.userid !== 3000000011) {
          return { status: 200, headers: {}, data: { status: 0, error_code: 20017 } as never };
        }
        data = { info: [{ listid: 2, name: '我喜欢', count: 1 }] };
      } else if (path.endsWith('/get_list_all_file_v3')) {
        data = { info: [{ hash: '00000001', filename: '演示' }] };
      } else data = {};
      return { status: 200, headers: {}, data: { status: 1, data } as never };
    };
    const result = await pollKuGouQr('fixture', request);
    const synced = await syncKuGouAccount(result.account!, request);
    expect(synced.trackCount).toBe(1);
    expect(calls.slice(1, 3)).toEqual([
      { path: '/v7/get_all_list', method: 'POST', uid: 3000000011, deviceMatches: true },
      { path: '/v4/get_list_all_file_v3', method: 'POST', uid: 3000000011, deviceMatches: true },
    ]);
  });

  it('does not replace an explicit catalog error with a different edition or an unrelated fallback', async () => {
    const request: HttpRequester = vi.fn(async () => ({
      status: 200, headers: {},
      data: { status: 0, error_code: 30227, errmsg: 'invalid parameter - private identifier' } as never,
    }));
    const result = syncKuGouAccount({
      platform: 'kugou', uid: '3000000011', loginMethod: 'qr', token: 'fixture', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    await expect(result).rejects.toThrow(/目录请求失败（30227）.*参数格式/);
    await expect(result).rejects.not.toThrow(/private/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('reads same-account favourites on bare 30227 and keeps them refreshable as a partial sync', async () => {
    const paths: string[] = [];
    const request: HttpRequester = async cfg => {
      const path = new URL(cfg.url).pathname;
      paths.push(path);
      if (path.endsWith('get_all_list')) return { status: 200, headers: {}, data: { status: 0, errcode: 30227 } as never };
      if (path.endsWith('get_list_all_file_v3')) {
        expect(JSON.parse(String(cfg.data))).toMatchObject({ userid: 3000000011, listid: 2 });
        return { status: 200, headers: {}, data: { status: 1, data: { songlist: [{ file_hash: '12345678', filename: '测试' }] } } as never };
      }
      return { status: 200, headers: {}, data: { status: 1, data: { nickname: 'Test' } } as never };
    };
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '3000000011', loginMethod: 'qr', token: 'fixture', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(result.account.syncWarning).toContain('已同步「我喜欢」1 首');
    expect(result.playlists[0].tracks[0].title).toBe('测试');
    expect((await syncKuGouAccount(result.account, request)).trackCount).toBe(1);
    expect(paths.filter(p => p.includes('special') || p.includes('pubsongs'))).toEqual([]);
  });

  it('requests a fresh snapshot for a bare 30227 without changing KuGou identity or edition', async () => {
    const snapshots: number[] = [];
    const request: HttpRequester = async cfg => {
      const url = new URL(cfg.url);
      const body = JSON.parse(String(cfg.data ?? '{}'));
      let data: unknown = {};
      if (url.pathname.endsWith('get_all_list')) {
        snapshots.push(body.total_ver);
        expect(body.userid).toBe(3000000011);
        if (body.total_ver !== 0) return { status: 200, headers: {}, data: { status: 0, errcode: 30227 } as never };
        data = { info: [{ listid: 15, name: '自建', count: 1 }] };
      } else if (url.pathname.includes('get_list_all_file')) {
        data = { info: body.listid === 15 ? [{ file_hash: '12345678', filename: '示例' }] : [] };
      }
      return { status: 200, headers: {}, data: { status: 1, data } as never };
    };
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '3000000011', loginMethod: 'sms', token: 'fixture', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(snapshots).toEqual([979, 0]);
    expect(result.playlists[0].title).toBe('自建');
    expect(result.account.syncWarning).toBeUndefined();
  });

  it('reads the legacy same-account favourites when v3 succeeds empty with no directory count', async () => {
    const personal: number[] = [];
    const request: HttpRequester = async cfg => {
      const path = new URL(cfg.url).pathname;
      if (path.endsWith('get_all_list')) return { status: 200, headers: {}, data: { status: 0, error_code: 30227 } as never };
      if (path.includes('get_list_all_file')) personal.push(JSON.parse(String(cfg.data)).listid);
      const info = path.endsWith('get_list_all_file') ? [{ hash: '12345678', filename: '示例' }] : [];
      return { status: 200, headers: {}, data: { status: 1, data: { info } } as never };
    };
    const synced = await syncKuGouAccount({
      platform: 'kugou', uid: '3000000011', loginMethod: 'qr', token: 'fixture', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(personal).toEqual([2, 2]);
    expect(synced.account.syncWarning).toContain('已同步「我喜欢」1 首');
  });

  it('preserves the actual favourites failure when the KuGou directory returned 30227', async () => {
    const paths: string[] = [];
    const request: HttpRequester = async cfg => {
      const path = new URL(cfg.url).pathname;
      paths.push(path);
      const errcode = path.endsWith('get_all_list') ? 30227 : 503;
      return { status: 200, headers: {}, data: { status: 0, errcode } as never };
    };
    await expect(syncKuGouAccount({
      platform: 'kugou', uid: '3000000011', loginMethod: 'sms', token: 'fixture', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request)).rejects.toThrow(/30227.*503/);
    expect(paths.filter(path => path.includes('get_list_all_file'))).toHaveLength(1);
  });

  it('paginates canonical KuGou collections and uses only the local ID for a private playlist', async () => {
    const pages: number[] = [];
    const personal: number[] = [];
    const request: HttpRequester = async cfg => {
      const url = new URL(cfg.url);
      let data: unknown = {};
      if (url.pathname.endsWith('get_all_list')) {
        data = { info: [
          { listid: 5, name: '收藏', is_collect: 1, list_create_gid: 'collection_issued', count: 101 },
          { listid: 8, name: '私密', is_private: 1, global_collection_id: 'private', count: 1 },
        ] };
      } else if (url.pathname.includes('pubsongs')) {
        expect(url.searchParams.get('global_collection_id')).toBe('collection_issued');
        const first = Number(url.searchParams.get('begin_idx'));
        pages.push(first);
        data = { total: 101, info: Array.from({ length: first ? 1 : 100 }, (_, i) =>
          ({ audio_id: 90001 + first + i, filename: '歌曲' + (first + i) })) };
      } else if (url.pathname.includes('get_list_all_file')) {
        personal.push(JSON.parse(String(cfg.data)).listid);
        data = { info: [{ file_hash: '9999', filename: '个人歌曲' }] };
      }
      return { status: 200, headers: {}, data: { status: 1, data } as never };
    };
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '121212', loginMethod: 'qr', token: 'fixture', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(pages).toEqual([0, 100]);
    expect(personal).toEqual([8]);
    expect(result.trackCount).toBe(102);
  });

  it('keeps successful KuGou lists when one detail fails with 20017', async () => {
    const request: HttpRequester = async cfg => {
      const body = JSON.parse(String(cfg.data ?? '{}'));
      if (Number(body.listid) === 99) return { status: 200, headers: {}, data: { status: 0, errcode: '20017' } as never };
      const info = cfg.url.includes('get_all_list')
        ? [{ listid: 2, name: '我喜欢' }, { listid: 99, name: '不可用' }]
        : [{ hash: '00000002', filename: '演示' }];
      return { status: 200, headers: {}, data: { status: 1, data: { info } } as never };
    };
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '23456', loginMethod: 'sms', token: 'demo', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(result.playlists.map(p => p.title)).toEqual(['我喜欢']);
    expect(result.account.syncWarning).toMatch(/详情.*20017/);
  });

  it('does not blame a phone or SMS code on a generic provider refusal or repeat SMS requests', async () => {
    const login = (data: unknown) => loginKuGouWithSmsCode('13800138000', '012345',
      async () => ({ status: 200, headers: {}, data: data as never }));
    await expect(login({ status: 0, error_code: 20028 })).rejects.toThrow(/验证.*20028/);
    await expect(login({ status: 0, error_code: 5001 })).rejects.toThrow(/短信登录.*5001/);
    await expect(login({ status: '0', error_msg: '验证码已过期 012345' })).rejects.toThrow(/^验证码已过期，请重新获取$/);
    await expect(login(JSON.stringify({ status: 1, data: { user_id: '121212', token: 'fixture' } })))
      .resolves.toMatchObject({ uid: '121212' });
    const sent = vi.fn(async () => ({ status: 200, headers: {}, data: { status: 0, errcode: 20028 } as never }));
    await expect(sendKuGouSmsCode('13800138000', sent)).rejects.toThrow(/验证/);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('checks the provider verification type once for KuGou 20028, without persisting the event or repeating a blocked read', async () => {
    const paths: string[] = [];
    const request: HttpRequester = async cfg => {
      const path = new URL(cfg.url).pathname;
      paths.push(path);
      if (path.endsWith('get_all_list')) return { status: 200, headers: {}, data: { status: 1, data: { info: [
        { listid: 2, name: '我喜欢', count: 1, global_collection_id: 'gcid_test' },
        { listid: 1, name: '默认收藏', is_private: 1, count: 1 },
      ] } } as never };
      if (path.includes('pubsongs')) return { status: 200, headers: {}, data: { status: 1,
        data: { info: [{ hash: '12345678', filename: '示例' }] } } as never };
      if (path.endsWith('/get_verify_info')) {
        expect(JSON.parse(String(cfg.data))).toMatchObject({ eventid: 'event_fixture', userid: 12345 });
        return { status: 200, headers: {}, data: { status: 1, data: { v_type: 23, url: 'KGCodeTX|opaque' } } as never };
      }
      return { status: 200, headers: { 'Ssa-Code': 'event_fixture' } as Record<string, string>,
        data: JSON.stringify({ status: 0, errcode: 20028 }) as never };
    };
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '12345', loginMethod: 'sms', token: 'demo', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(result.account.syncWarning).toMatch(/20028.*默认收藏.*个人歌单.*人机验证/);
    expect(JSON.stringify(result)).not.toMatch(/event_fixture|opaque/);
    expect(paths.filter(p => p.includes('get_list_all_file'))).toHaveLength(1);
    expect(paths.filter(p => p.includes('get_verify_info'))).toHaveLength(1);
    expect(result.trackCount).toBe(1);
  });

  it('KuGou skips only an explicitly empty default and compares a shorter collection to the signed-in list', async () => {
    const personal: number[] = [];
    const request: HttpRequester = async cfg => {
      const url = new URL(cfg.url);
      const reply = (data: unknown) => ({ status: 200, headers: {}, data: data as never });
      if (url.pathname.endsWith('get_all_list')) return reply({ status: 1, data: { info: [
        { listid: 1, is_def: 1, name: '默认收藏', count: 0 },
        { listid: 2, is_def: 2, name: '我喜欢', count: 167, global_collection_id: 'gcid_liked' },
        { listid: 8, name: '收藏歌单', count: 82, is_collect: 1, list_create_gid: 'gcid_saved' },
      ] } });
      if (url.pathname.includes('pubsongs')) {
        const liked = url.searchParams.get('global_collection_id') === 'gcid_liked';
        const total = liked ? 156 : 82;
        const start = Number(url.searchParams.get('begin_idx'));
        return reply({ status: 1, data: { total, info: Array.from({ length: Math.min(100, total-start) },
          (_, i) => ({ audio_info: { hash_128: 'h' + (i + start + (liked ? 0 : 200)), songname: '示例' } })) } });
      }
      if (url.pathname.includes('get_list_all_file')) {
        const id = JSON.parse(String(cfg.data)).listid;
        personal.push(id);
        if (id !== 2) return reply({ status: 0, errcode: 20028 });
        return reply({ status: 1, info: Array.from({ length: 167 },
          (_, i) => ({ hash: 'h' + i, filename: '示例' + i })) });
      }
      return reply({ status: 1, data: {} });
    };
    const result = await syncKuGouAccount({ platform: 'kugou', uid: '12345', loginMethod: 'sms',
      token: 'fixture', nickname: 'Test', connectedAt: 1, visible: true }, request);
    expect(personal).toEqual([2]);
    expect(result.playlists.map(p => p.tracks.length)).toEqual([167, 82]);
    expect(result.account.syncWarning).toBeUndefined();
    expect(result.trackCount).toBe(249);
    expect(normalizePlatformAccount('kugou', result.account)?.syncedPlaylistEntryCount).toBe(249);
  });

  it('KuGou retains valid rows and the real challenge if the larger personal copy needs verification', async () => {
    const paths: string[] = [];
    const request: HttpRequester = async cfg => {
      const path = new URL(cfg.url).pathname;
      paths.push(path);
      const data = path.endsWith('get_all_list') ? { status: 1, data: { info: [
        { listid: 1, is_def: 1, name: '默认收藏', global_collection_id: 'gcid_list', count: 2 },
      ] } } : path.includes('pubsongs') ? { status: 1, data: { total: 1, info: [{ hash: '12345678', filename: '示例' }] } }
        : { status: 0, error_code: 20028 };
      return { status: 200, headers: {}, data: data as never };
    };
    const result = await syncKuGouAccount({ platform: 'kugou', uid: '12345', loginMethod: 'sms',
      token: 'fixture', nickname: 'Test', connectedAt: 1, visible: true }, request);
    expect(paths).toHaveLength(3);
    expect(result.account.syncWarning).toMatch(/20028.*默认收藏/);
    expect(result.trackCount).toBe(1);
  });

  it('KuGou distinguishes omitted tracks from entries without usable identifiers', async () => {
    const request: HttpRequester = async cfg => {
      const id = JSON.parse(String(cfg.data)).listid;
      const info = cfg.url.includes('get_all_list') ? [
        { listid: 2, name: '我喜欢', count: 3 },
        { listid: 9, name: '收藏', count: 3 },
      ] : id === 2 ? [{ hash_128: '1234', name: '示例' }, { mixSongId: 54321, name: '示例二' }]
        : [{ audio_id: 111, filename: '示例三' }, { name: '无编号' }, { albumAudioId: 222, name: '示例四' }];
      return { status: 200, headers: {}, data: { status: 1, data: { info } } as never };
    };
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '12345', loginMethod: 'sms', token: 'fixture', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(result.playlists.map(p => p.tracks.length)).toEqual([2, 2]);
    expect(result.account.syncWarning).toMatch(/我喜欢.*只返回 2.*收藏.*1 首缺少歌曲编号/);
    expect(result.account.syncWarning).not.toContain('无编号');
  });

  it('reports the exact pending list and pauses automatic sync until a verified refresh', async () => {
    let pending = true;
    const request: HttpRequester = async cfg => {
      const id = JSON.parse(String(cfg.data ?? '{}')).listid;
      if (pending && id === 3) return { status: 200, headers: {}, data: { status: 0, errcode: 20028 } as never };
      const info = cfg.url.includes('get_all_list')
        ? [{ listid: 2, name: '我喜欢', count: 1 }, { listid: 3, name: '旅行', count: 1 }]
        : [{ hash: '0000012' + id, filename: '示例' }];
      return { status: 200, headers: {}, data: { status: 1, data: { info } } as never };
    };
    const first = await syncKuGouAccount({
      platform: 'kugou', uid: '23456', loginMethod: 'qr', token: 'demo', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(first.trackCount).toBe(1);
    const restored = normalizePlatformAccount('kugou', first.account)!;
    expect(restored.syncWarning).toMatch(/20028.*旅行/);
    expect(selectAutoSyncTargets([restored], Date.now())).toEqual([]);
    pending = false;
    const recovered = await syncKuGouAccount(restored, request);
    expect(recovered.trackCount).toBe(2);
    expect(recovered.account.syncWarning).toBeUndefined();
    expect(selectAutoSyncTargets([recovered.account], Date.now())).toHaveLength(1);
  });

  it('stops after a verification challenge without claiming the catalog count as imported tracks', async () => {
    let details = 0;
    const request: HttpRequester = async cfg => {
      if (cfg.url.includes('/get_all_list')) {
        const info = Array.from({ length: 5 }, (_, i) => ({ listid: 2 + i, name: 'Test ' + i, count: 8 }));
        return { status: 200, headers: {}, data: { status: 1, data: { info } } as never };
      }
      details++;
      return { status: 200, headers: {}, data: { status: 0, errcode: 20028 } as never };
    };
    await expect(syncKuGouAccount({
      platform: 'kugou', uid: '23456', loginMethod: 'qr', token: 'demo', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request)).rejects.toThrow(/验证（20028）.*5 个歌单.*40 首.*未完整同步/);
    expect(details).toBe(4);
  });

  it('hydrates the v3 songlist and the original public collection for an empty saved copy', async () => {
    const request: HttpRequester = async cfg => {
      const url = new URL(cfg.url);
      const body = JSON.parse(String(cfg.data ?? '{}'));
      let data: unknown = {};
      if (url.pathname.endsWith('/get_all_list')) {
        data = { info: [
          { listid: 3, name: '默认', is_def: 2, count: 1 },
          { listid: 7, name: '收藏', type: 1, list_create_gid: 'collection_origin', global_collection_id: 'copy' },
        ] };
      } else if (url.pathname.endsWith('/get_list_all_file_v3') && body.listid === 3) {
        data = { songlist: [{ mixsong_id: 101, filename: '本地收藏.mp3' }] };
      } else if (url.searchParams.get('global_collection_id') === 'collection_origin') {
        data = { info: [{ hash: '1234', filename: '公开收藏' }] };
      }
      return { status: 200, headers: {}, data: { status: 1, data } as never };
    };
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '23456', loginMethod: 'qr', token: 'demo', nickname: 'Test',
      connectedAt: 1, visible: true,
    }, request);
    expect(result.playlists.map(p => p.tracks[0].title)).toEqual(['本地收藏', '公开收藏']);
  });

  it('imports nested KuGou lists even without count and accepts snake_case metadata', async () => {
    const request: HttpRequester = vi.fn(async cfg => {
      const data = cfg.url.includes('get_all_list') ? {
        info: { self: [{ list_id: 122, list_name: '自建' }], collect: [{ listid: 123, title: '收藏' }] },
      } : { list: [{ file_hash: '11111111', song_name: '示例曲', singer_name: '示例歌手' }] };
      return { status: 200, headers: {}, data: { status: 1, data } as never };
    });
    const result = await syncKuGouAccount({
      platform: 'kugou', uid: '23456', loginMethod: 'cookie', token: 'demo', nickname: 'Test',
      cookie: 'userid=23456; token=demo', connectedAt: 1, visible: true,
    }, request);
    expect(result.playlists.map(p => p.title)).toEqual(['自建', '收藏']);
    expect(result.playlists[1].tracks[0]).toMatchObject({ title: '示例曲', artist: '示例歌手' });
  });
});
