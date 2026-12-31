import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../audio/audioEngine';
import type { LocalAudioNativePlugin, VinylAudioNativePlugin } from '../audio/nativeBridge';
import { LocalLibraryTab } from '../components/drawers/LocalLibraryTab';
import { PlatformConnectPane } from '../components/drawers/PlatformConnectPane';
import { StandbyClockOverlay } from '../components/stage/StandbyClockOverlay';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { createGravityCalibrator } from '../lib/coverFlowPhysics';
import type { HttpRequester } from '../plugins/httpBridge';
import {
  getPlatformProvider,
  inspectKuGouCredentials,
  inspectQQCookieCredentials,
  restoreAllPlatformSessions,
} from '../services/platforms';
import {
  fetchKuGouLyric,
  fetchKuGouSongUrl,
  syncKuGouAccount,
} from '../services/platforms/kugouService';
import { fetchQQSongUrl, syncQQAccount } from '../services/platforms/qqService';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { Track } from '../types/music';

const TEST_TRACK: Track = {
  id: 'qq:0039MnYb0qxYhV',
  title: '晴天',
  artist: '周杰伦',
  album: '叶惠美',
  artwork: '',
  duration: 269,
  platform: 'qq',
  rawLrc: '[00:02.00]故事的小黄花\n[00:08.00]从出生那年就飘着\n[00:15.00]童年的荡秋千',
};

describe('v0.9.9 Platform Providers, StandBy Upgrades & Tactile Controls', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAccountStore.setState({ accounts: {} });
    useLibraryStore.setState({
      albums: DEMO_ALBUMS,
      playlists: [],
      orientationLocked: true,
      wheelSoundEnabled: true,
      gravitySwitchEnabled: false,
    });
    usePlayerStore.setState({
      currentTrack: TEST_TRACK,
      currentTime: 9,
      duration: 269,
      isPlaying: true,
    });
  });

  it('distinguishes QQ web-only p_skey (partial) vs qm_keyst/qqmusic_key/wxskey (authenticated) and syncs created + collected playlists when homepage returns code 1000', async () => {
    const partial = inspectQQCookieCredentials(
      'uin=o087359001; p_skey=web_only_key; ptnick_87359001=%E6%98%9F%E7%A8%80',
    );
    expect(partial.uin).toBe('87359001');
    expect(partial.authStatus).toBe('partial');
    expect(partial.playbackKeyReady).toBe(false);
    expect(partial.cookieNickname).toBe('星稀');
    // Non-ASCII cookie values must be ASCII-encoded for native OkHttp/fetch safety
    expect(/^[\x20-\x7E]*$/.test(partial.asciiCookieHeader)).toBe(true);

    const full = inspectQQCookieCredentials('wxuin=o0991122; login_type=2; wxskey=wx_play_tok');
    expect(full.uin).toBe('991122');
    expect(full.authStatus).toBe('authenticated');
    expect(full.playbackKeyReady).toBe(true);

    const qqMock: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('fcg_get_profile_homepage.fcg')) {
        // Simulate Mineradio documented code:1000 homepage failure
        return { status: 200, headers: {}, data: { code: 1000 } as never };
      }
      if (cfg.url.includes('fcg_user_created_diss')) {
        return {
          status: 200,
          headers: {},
          data: {
            code: 0,
            data: {
              hostname: '星稀QQ',
              disslist: [
                { tid: 0, diss_name: 'Qzone背景音乐', song_cnt: 0 },
                { tid: 100201, dirid: 201, diss_name: '我喜欢', song_cnt: 2 },
              ],
            },
          } as never,
        };
      }
      if (cfg.url.includes('fcg_get_profile_order_asset.fcg')) {
        return {
          status: 200,
          headers: {},
          data: {
            code: 0,
            data: {
              cdlist: [{ dissid: 200302, diss_name: '深夜爵士收藏', songnum: 1 }],
            },
          } as never,
        };
      }
      if (cfg.url.includes('musicu.fcg')) {
        const payload = cfg.data as { comm?: { authst?: string; ct?: number } };
        expect(payload.comm?.authst).toBe('qm_secret_token');
        expect(payload.comm?.ct).toBe(19);
        // Simulate musicu Dissinfo returning empty so fcg_ucc_getcdinfo_byids_cp fallback is exercised
        return { status: 200, headers: {}, data: { req_0: { data: { songlist: [] } } } as never };
      }
      if (cfg.url.includes('fcg_ucc_getcdinfo_byids_cp.fcg')) {
        const isFav = cfg.url.includes('disstid=100201');
        return {
          status: 200,
          headers: {},
          data: {
            cdlist: [
              {
                dissname: isFav ? '我喜欢' : '深夜爵士收藏',
                logo: 'http://y.gtimg.cn/cover.jpg',
                nickname: '星稀QQ',
                songlist: [
                  {
                    songid: isFav ? 11 : 22,
                    songmid: isFav ? '0039MnYb0qxYhV' : '004Z8Ihr0JIu5s',
                    strMediaMid: isFav ? '002MediaMidAlt' : '',
                    songname: isFav ? '晴天' : '七里香',
                    albumname: '叶惠美',
                    albummid: '000MkMni19ClKG',
                    interval: 269,
                    singer: [{ name: '周杰伦' }],
                  },
                ],
              },
            ],
          } as never,
        };
      }
      throw new Error(`Unexpected QQ URL: ${cfg.url}`);
    });

    const synced = await syncQQAccount(
      {
        platform: 'qq',
        uid: '87359001',
        nickname: 'QQ用户',
        cookie: 'uin=o087359001; qm_keyst=qm_secret_token; p_skey=pskey1',
        loginMethod: 'web',
        connectedAt: Date.now(),
        visible: true,
      },
      qqMock,
    );

    expect(synced.account.nickname).toBe('星稀QQ');
    expect(synced.account.authStatus).toBe('authenticated');
    expect(synced.playlists).toHaveLength(2);
    expect(synced.playlists[0].title).toBe('我喜欢');
    expect(synced.playlists[0].tracks[0].rawPluginItem).toMatchObject({
      songmid: '0039MnYb0qxYhV',
      mediaMid: '002MediaMidAlt',
    });

    // Batched CgiGetVkey includes both songmid and mediaMid filenames with comm.authst
    const vkeyMock: HttpRequester = vi.fn(async (cfg) => {
      const body = cfg.data as {
        comm: { authst?: string; ct: number };
        req_0: { param: { filename: string[] } };
      };
      expect(body.comm.authst).toBe('qm_secret_token');
      expect(body.req_0.param.filename).toContain('M8000039MnYb0qxYhV.mp3');
      expect(body.req_0.param.filename).toContain('M800002MediaMidAlt.mp3');
      return {
        status: 200,
        headers: {},
        data: {
          req_0: {
            data: {
              sip: ['https://ws.stream.qqmusic.qq.com/'],
              midurlinfo: [{ purl: '' }, { purl: 'M800002MediaMidAlt.mp3?vkey=ok' }],
            },
          },
        } as never,
      };
    });
    const resolved = await fetchQQSongUrl(
      'qq:0039MnYb0qxYhV',
      'uin=87359001; qm_keyst=qm_secret_token',
      vkeyMock,
      'high',
      '002MediaMidAlt',
    );
    expect(resolved?.url).toBe('https://ws.stream.qqmusic.qq.com/M800002MediaMidAlt.mp3?vkey=ok');
  });

  it('syncs Kugou personal playlists via /v4/get_list_all_file, normalizes collection_ IDs & ms durations, and resolves tracker cmd=26 + base64 lyrics', async () => {
    const creds = inspectKuGouCredentials('UserID=556677; KG_TOKEN=std_tok_1; nickname=酷狗玩家');
    expect(creds.uid).toBe('556677');
    expect(creds.token).toBe('std_tok_1');
    expect(creds.primaryFlavor).toBe('standard');
    expect(/^[\x20-\x7E]*$/.test(creds.asciiCookieHeader)).toBe(true);

    const kgMock: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('/v7/get_all_list') && cfg.method === 'GET') {
        return { status: 200, headers: {}, data: { data: { info: [] } } as never };
      }
      if (cfg.url.includes('/v7/get_all_list') && cfg.method === 'POST') {
        return {
          status: 200,
          headers: {},
          data: {
            data: {
              info: [
                {
                  listid: 'collection_3_556677_2_0',
                  name: '我喜欢',
                  pic: 'http://imge.kugou.com/stdmusic/{size}/20240101/cover.jpg',
                  count: 1,
                },
              ],
            },
          } as never,
        };
      }
      if (cfg.url.includes('/v4/get_list_all_file')) {
        const body = JSON.parse(String(cfg.data)) as { listid: string };
        expect(body.listid).toBe('2');
        return {
          status: 200,
          headers: {},
          data: {
            data: {
              count: 1,
              info: [
                {
                  FileHash: '11223344556677889900AABBCCDDEEFF',
                  Audioid: 998811,
                  AlbumID: '4455',
                  SongName: '林俊杰 - 江南',
                  SingerName: '林俊杰',
                  AlbumName: '第二天堂',
                  timelen: 267000,
                },
              ],
            },
          } as never,
        };
      }
      if (cfg.url.includes('/v3/get_my_info')) {
        return {
          status: 200,
          headers: {},
          data: {
            status: 1,
            data: { nickname: '酷狗真实昵称', pic: 'http://imge.kugou.com/avatar.jpg', vip_type: 1 },
          } as never,
        };
      }
      if (cfg.url.includes('getSongInfo.php') || cfg.url.includes('wwwapi.kugou.com/play/songinfo')) {
        return { status: 200, headers: {}, data: {} as never };
      }
      if (cfg.url.includes('gateway.kugou.com/i/v2/')) {
        expect(cfg.headers?.['x-router']).toBe('tracker.kugou.com');
        return {
          status: 200,
          headers: {},
          data: '<!--KG_TAG_RES_START-->{"status":1,"url":["http://fs.android.kugou.com/jiangnan.mp3"]}<!--KG_TAG_RES_END-->' as never,
        };
      }
      if (cfg.url.includes('krc.php')) {
        return { status: 200, headers: {}, data: '' as never };
      }
      if (cfg.url.includes('lyrics.kugou.com/search')) {
        return {
          status: 200,
          headers: {},
          data: { candidates: [{ id: '91', accesskey: 'ak_91' }] } as never,
        };
      }
      if (cfg.url.includes('lyrics.kugou.com/download')) {
        const bytes = new TextEncoder().encode('[00:03.00]风到这里就是粘');
        let bin = '';
        bytes.forEach((b) => {
          bin += String.fromCharCode(b);
        });
        return { status: 200, headers: {}, data: { content: btoa(bin) } as never };
      }
      throw new Error(`Unexpected Kugou URL: ${cfg.url}`);
    });

    const synced = await syncKuGouAccount(
      {
        platform: 'kugou',
        uid: '556677',
        nickname: '酷狗用户',
        token: 'std_tok_1',
        cookie: 'userid=556677; token=std_tok_1',
        loginMethod: 'qr',
        connectedAt: Date.now(),
        visible: true,
      },
      kgMock,
    );

    expect(synced.account.nickname).toBe('酷狗真实昵称');
    expect(synced.account.vip).toBe(true);
    expect(synced.playlists).toHaveLength(1);
    expect(synced.playlists[0].artwork).toBe('https://imge.kugou.com/stdmusic/400/20240101/cover.jpg');
    expect(synced.playlists[0].tracks[0]).toMatchObject({
      title: '江南',
      artist: '林俊杰',
      album: '第二天堂',
      duration: 267,
    });

    const stream = await fetchKuGouSongUrl(
      'kugou:11223344556677889900AABBCCDDEEFF',
      synced.account.cookie,
      kgMock,
    );
    expect(stream?.url).toBe('https://fs.android.kugou.com/jiangnan.mp3');

    const lyric = await fetchKuGouLyric(
      'kugou:11223344556677889900AABBCCDDEEFF',
      synced.account.cookie,
      kgMock,
    );
    expect(lyric).toContain('[00:03.00]风到这里就是粘');
  });

  it('isolates multi-platform accounts via unified Provider registry and preserves synced library on empty sync', async () => {
    const qqProvider = getPlatformProvider('qq');
    const kgProvider = getPlatformProvider('kugou');
    expect(qqProvider.platform).toBe('qq');
    expect(kgProvider.platform).toBe('kugou');

    const restored = await restoreAllPlatformSessions(
      {
        netease: {
          platform: 'netease',
          uid: '101',
          nickname: 'NE_User',
          cookie: 'MUSIC_U=expired_tok',
          loginMethod: 'cookie',
          connectedAt: 1,
          visible: true,
        },
      },
      async () => ({ status: 200, headers: {}, data: { code: 301 } as never }),
    );
    expect(restored.netease?.authStatus).toBe('expired');

    // Syncing valid playlists then encountering an empty sync result must NOT wipe existing playlists
    const validPlaylist = {
      ...DEMO_ALBUMS[0],
      id: 'synced:qq:1001',
      platform: 'qq',
      kind: 'playlist' as const,
    };
    useLibraryStore.getState().syncPlatformLibrary('qq', [validPlaylist], []);
    expect(useLibraryStore.getState().playlists).toHaveLength(1);

    useLibraryStore.getState().syncPlatformLibrary('qq', [], []);
    expect(useLibraryStore.getState().playlists).toHaveLength(1);

    // PlatformConnectPane renders 5-state badges accurately
    render(
      <PlatformConnectPane
        platform="qq"
        account={{
          platform: 'qq',
          uid: '87359',
          nickname: 'PartialQQ',
          loginMethod: 'cookie',
          authStatus: 'partial',
          statusReason: '缺少播放票据',
          connectedAt: 1,
          visible: true,
        }}
        isActiveScope={false}
        onAccountConnected={vi.fn()}
        onAccountSynced={vi.fn()}
        onAccountLogout={vi.fn()}
        onSelectScope={vi.fn()}
        onStatusMessage={vi.fn()}
      />,
    );
    expect(screen.getByTestId('account-auth-status-badge')).toHaveAttribute(
      'data-auth-status',
      'partial',
    );
    expect(screen.getByRole('button', { name: '补充完整授权' })).toBeInTheDocument();
  });

  it('keeps ONLY gravity switch in LocalLibraryTab and adapts mechanical haptic intensity to swipe velocity', () => {
    render(
      <LocalLibraryTab
        existingLocalTracks={[]}
        gravitySwitchEnabled={false}
        onSetLocalTracks={vi.fn()}
        onSetGravitySwitchEnabled={vi.fn()}
        onStatusMessage={vi.fn()}
      />,
    );

    expect(screen.getByRole('switch', { name: '重力倾斜切歌模式' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /横屏/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /拨轮/ })).not.toBeInTheDocument();

    // Borderline tremor (11.5° single spike) rejected; sustained borderline glides
    const cal = createGravityCalibrator();
    cal.update(10);
    cal.update(12);
    for (let i = 0; i < 10; i += 1) cal.update(20);
    expect(cal.getBaseline()).toBe(20);
    expect(cal.update(31.5)).toBe(0); // 1st borderline +11.5° spike rejected
    expect(cal.update(20)).toBe(0); // returned to neutral
    expect(cal.update(31.8)).toBe(0); // 1st sustained sample
    expect(cal.update(31.8)).toBeGreaterThan(0); // 2nd sustained sample starts gliding

    // Velocity-adaptive native hapticTick intensity
    const hapticCalls: Array<{ intensity?: number } | undefined> = [];
    const mockVinyl: VinylAudioNativePlugin = {
      play: vi.fn(async () => {}),
      pause: vi.fn(async () => {}),
      resume: vi.fn(async () => {}),
      seek: vi.fn(async () => {}),
      setOrientationLock: vi.fn(async () => {}),
      hapticTick: vi.fn(async (opts) => {
        hapticCalls.push(opts);
      }),
      addListener: vi.fn(),
    } as unknown as VinylAudioNativePlugin;
    const mockLocal: LocalAudioNativePlugin = { scanMediaStore: vi.fn() };
    const engine = new AudioEngine({
      isNative: () => true,
      vinylAudio: mockVinyl,
      localAudio: mockLocal,
    });

    vi.useFakeTimers();
    try {
      engine.hapticTick(1.8); // slow deliberate swipe -> strong crisp tick
      vi.advanceTimersByTime(100);
      engine.hapticTick(18.0); // fast whip flick -> gentle low-amplitude tick
      expect(hapticCalls).toHaveLength(2);
      expect(hapticCalls[0]?.intensity).toBeGreaterThan(0.85);
      expect(hapticCalls[1]?.intensity).toBeLessThan(0.4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('StandbyClockOverlay auto-hides exit capsule after 5s (unclickable while hidden), wakes on tap, removes bottom-left slogan, and syncs live lyrics', () => {
    vi.useFakeTimers();
    try {
      const onExit = vi.fn();
      render(
        <StandbyClockOverlay
          open={true}
          track={TEST_TRACK}
          dominantColor="#2f6b48"
          rawLrc={TEST_TRACK.rawLrc}
          isPlaying={true}
          onExit={onExit}
          onTogglePlay={vi.fn()}
          onPrev={vi.fn()}
          onNext={vi.fn()}
        />,
      );

      // Bottom-left tagline removed; top-left SharkWave retained
      expect(screen.queryByText(/Makes Life Better/i)).not.toBeInTheDocument();
      expect(screen.getByText('SharkWave')).toBeInTheDocument();

      // Synchronized live lyric at currentTime=9s -> second line
      expect(screen.getByTestId('standby-active-lyric')).toHaveTextContent('从出生那年就飘着');

      // Advance audio progress to 16s -> advances to third lyric line
      act(() => {
        usePlayerStore.setState({ currentTime: 16 });
      });
      expect(screen.getByTestId('standby-active-lyric')).toHaveTextContent('童年的荡秋千');
      expect(screen.getByTestId('standby-live-lyrics').querySelectorAll('p').length).toBeLessThanOrEqual(2);

      // Exit capsule starts visible, auto-hides after 5000ms and becomes non-interactive
      const exitBtn = screen.getByTestId('exit-standby-btn');
      expect(exitBtn).toHaveAttribute('data-visible', 'true');

      act(() => {
        vi.advanceTimersByTime(5100);
      });
      expect(exitBtn).toHaveAttribute('data-visible', 'false');
      expect(exitBtn.className).toContain('pointer-events-none');

      // Even if a synthetic click hits the hidden button directly, onExit will NOT fire
      fireEvent.click(exitBtn);
      expect(onExit).not.toHaveBeenCalled();

      // Tapping anywhere on the StandBy screen wakes the exit capsule back up
      fireEvent.click(screen.getByTestId('standby-clock-overlay'));
      expect(exitBtn).toHaveAttribute('data-visible', 'true');

      fireEvent.click(exitBtn);
      expect(onExit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
