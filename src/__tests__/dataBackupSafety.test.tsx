import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandMenuModal } from '../components/drawers/BrandMenuModal';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { DEFAULT_AUDIO_EFFECTS } from '../lib/audioEffects';
import {
  BACKUP_SCHEMA,
  applyBackupSnapshot,
  downloadBackupFile,
  exportBackupSnapshot,
  parseAndValidateBackup,
  restoreFromNativeMirrorIfEmpty,
  syncBackupToNativeMirror,
} from '../lib/dataBackup';
import {
  clearLastStorageError,
  getLastStorageError,
  getLocalStorage,
  loadJson,
  onStorageError,
  saveJson,
} from '../lib/storage';
import type { PlatformAccount } from '../services/platforms/types';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard, PluginMeta, Track } from '../types/music';

const nativeBridgeMock = vi.hoisted(() => ({
  isNativeAndroid: vi.fn(() => false),
  saveStateBackup: vi.fn(),
  loadStateBackup: vi.fn(),
}));

vi.mock('../audio/nativeBridge', () => ({
  isNativeAndroid: nativeBridgeMock.isNativeAndroid,
  AppUpdater: {
    saveStateBackup: nativeBridgeMock.saveStateBackup,
    loadStateBackup: nativeBridgeMock.loadStateBackup,
  },
}));

function makeAccount(overrides: Partial<PlatformAccount> = {}): PlatformAccount {
  return {
    platform: 'netease',
    uid: '42',
    nickname: 'TestUser',
    loginMethod: 'cookie',
    connectedAt: 1000,
    visible: true,
    ...overrides,
  };
}

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'netease:1001',
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
    artwork: 'https://example.com/cover.jpg',
    duration: 269,
    platform: 'netease',
    rawLrc: '[00:01.00]故事的小黄花\n[00:05.00]从出生那年就飘着',
    ...overrides,
  };
}

function makeCard(overrides: Partial<AlbumCard> = {}): AlbumCard {
  return {
    id: 'netease:album:1',
    title: '测试专辑',
    subtitle: '测试艺人',
    artwork: 'https://example.com/cover.jpg',
    dominantColor: '#0E78A8',
    colorBucket: 'ocean',
    platform: 'netease',
    kind: 'album',
    tracks: [makeTrack()],
    ...overrides,
  };
}

function makePlugin(overrides: Partial<PluginMeta> = {}): PluginMeta {
  return {
    id: 'plugin-1',
    name: 'Mock Plugin',
    version: '1.0.0',
    platform: 'mock',
    enabled: true,
    code: 'module.exports = {};',
    addedAt: 1000,
    ...overrides,
  };
}

function buildBackup(
  data: Record<string, string>,
  meta: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    schema: BACKUP_SCHEMA,
    version: '0.9.9',
    exportedAt: 1_700_000_000_000,
    ...meta,
    data,
  });
}

function resetStores(): void {
  useAccountStore.setState({ accounts: {}, storageError: null });
  useLibraryStore.setState({
    albums: DEMO_ALBUMS,
    playlists: [],
    plugins: [],
    exploreCards: [],
    orientationLocked: true,
    gravitySwitchEnabled: false,
    wheelSoundEnabled: true,
  });
  usePlayerStore.setState({
    quality: 'high',
    stageBackdropStyle: 'ambient',
    stagePlayerTheme: 'classic',
    audioEffects: {
      ...DEFAULT_AUDIO_EFFECTS,
      eqBands: [...DEFAULT_AUDIO_EFFECTS.eqBands] as [number, number, number, number, number],
    },
    showLyricTranslation: true,
    lyricOffsetSec: 0,
  });
}

// jsdom Storage proxies turn instance property writes into stored strings.
// The fallback used by newer Node versions implements these as own methods.
function storageMethods(storage: Storage): Storage {
  return Object.prototype.hasOwnProperty.call(storage, 'setItem')
    ? storage
    : Object.getPrototypeOf(storage);
}

describe('data backup safety and durability', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearLastStorageError();
    resetStores();
    nativeBridgeMock.isNativeAndroid.mockReturnValue(false);
    nativeBridgeMock.saveStateBackup.mockReset();
    nativeBridgeMock.loadStateBackup.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    clearLastStorageError();
  });

  it('validates backup structure and rejects corrupt or unsupported snapshots', () => {
    expect(() => parseAndValidateBackup('')).toThrow(/为空/);
    expect(() => parseAndValidateBackup('not-json')).toThrow(/JSON/);
    expect(() => parseAndValidateBackup('[]')).toThrow(/结构无效/);
    expect(() => parseAndValidateBackup(JSON.stringify({ schema: 'other', data: {} }))).toThrow(
      /不支持/,
    );
    expect(() =>
      parseAndValidateBackup(JSON.stringify({ schema: BACKUP_SCHEMA, data: [] })),
    ).toThrow(/不支持/);
    expect(() => parseAndValidateBackup(buildBackup({}))).toThrow(/没有可恢复/);
    expect(() =>
      parseAndValidateBackup(
        buildBackup({ 'sharkwave:audioQuality': JSON.stringify('high'), unknown: 'x' }),
      ),
    ).not.toThrow();
    expect(() =>
      parseAndValidateBackup(buildBackup({ unknown: JSON.stringify('x') })),
    ).toThrow(/没有可恢复/);
    expect(() =>
      parseAndValidateBackup(
        buildBackup({ 'sharkwave:audioQuality': JSON.stringify('high') }, { scope: 'other' }),
      ),
    ).toThrow(/元数据无效/);
    expect(() =>
      parseAndValidateBackup(
        buildBackup(
          { 'sharkwave:audioQuality': JSON.stringify('high') },
          { scope: 'export', includesCredentials: true },
        ),
      ),
    ).toThrow(/元数据不一致/);
    expect(() =>
      parseAndValidateBackup(
        buildBackup(
          { 'sharkwave:audioQuality': JSON.stringify('high') },
          { version: 109 },
        ),
      ),
    ).toThrow(/元数据无效/);
    expect(() =>
      parseAndValidateBackup(
        buildBackup(
          { 'sharkwave:audioQuality': JSON.stringify('high') },
          { exportedAt: 'yesterday' },
        ),
      ),
    ).toThrow(/元数据无效/);
  });

  it('comprehensively rejects invalid content for every supported key', () => {
    const cases: Array<[string, string]> = [
      ['sonra:platform-accounts', JSON.stringify([])],
      ['sonra:platform-accounts', JSON.stringify({ netease: { uid: '', nickname: '' } })],
      [
        'sonra:platform-accounts',
        JSON.stringify({ qq: makeAccount({ platform: 'netease' }) }),
      ],
      [
        'sonra:platform-accounts',
        JSON.stringify({ netease: { ...makeAccount(), cookie: 123 } }),
      ],
      ['sonra:synced-albums', JSON.stringify({ not: 'array' })],
      ['sonra:synced-albums', JSON.stringify([{ id: 'ok', tracks: 'bad' }])],
      ['vinyl-stage:playlists', JSON.stringify([{ title: 'missing id', tracks: [] }])],
      [
        'vinyl-stage:playlists',
        JSON.stringify([{ id: 'ok', title: 'card', tracks: [{ title: 'missing id' }] }]),
      ],
      ['vinyl-stage:plugins', JSON.stringify({ not: 'array' })],
      ['vinyl-stage:plugins', JSON.stringify([{ id: 'p1', name: 'P', version: '1', platform: 'x', enabled: true, code: 'x', addedAt: 1, userVariables: { token: 5 } }])],
      ['sharkwave:audioQuality', JSON.stringify('lossless')],
      ['sharkwave:stageBackdropStyle', JSON.stringify('glass')],
      ['sharkwave_stage_player_theme_v1', JSON.stringify('wood')],
      ['sharkwave:audioEffects', JSON.stringify('not-object')],
      ['sharkwave:gravitySwitchEnabled', JSON.stringify('true')],
      ['sharkwave:wheelSoundEnabled', JSON.stringify(1)],
      ['vinyl-stage:orientationLocked', JSON.stringify(null)],
      ['sharkwave:autoCheckUpdate', JSON.stringify('yes')],
      ['sharkwave:audioCacheLimitMb', JSON.stringify('1024')],
      ['sharkwave:audioCacheLimitMb', JSON.stringify(-1)],
      ['sharkwave:lyricPrefs', JSON.stringify({ showLyricTranslation: 'yes' })],
      ['sharkwave:lyricPrefs', JSON.stringify({ lyricOffsetSec: 'slow' })],
      ['sharkwave:lyricPrefs', JSON.stringify([])],
    ];
    for (const [key, raw] of cases) {
      expect(() => parseAndValidateBackup(buildBackup({ [key]: raw })), `${key} => ${raw}`).toThrow(
        /备份数据校验失败/,
      );
    }
    expect(() =>
      parseAndValidateBackup(buildBackup({ 'sharkwave:audioQuality': '"high' })),
    ).toThrow(/JSON 内容已损坏/);
    expect(() =>
      parseAndValidateBackup(buildBackup({ 'sharkwave:audioQuality': JSON.stringify('high') })),
    ).not.toThrow();
    expect(() =>
      parseAndValidateBackup(buildBackup({ 'sharkwave:audioQuality': 42 as unknown as string })),
    ).toThrow(/必须是 JSON 字符串/);
  });

  it('normalizes valid content, clamps lyric offsets, and safely imports legacy snapshots without restoring credentials', () => {
    const legacy = buildBackup({
      'sonra:platform-accounts': JSON.stringify({
        netease: { ...makeAccount(), cookie: 'MUSIC_U=legacy-cookie' },
      }),
      'vinyl-stage:playlists': JSON.stringify([makeCard({ kind: 'playlist' })]),
      'sharkwave:lyricPrefs': JSON.stringify({
        showLyricTranslation: false,
        lyricOffsetSec: 99,
      }),
    });
    const parsed = parseAndValidateBackup(legacy);
    expect(parsed.schema).toBe(BACKUP_SCHEMA);
    expect(parsed.scope).toBe('legacy');
    expect(parsed.includesCredentials).toBeUndefined();
    expect(JSON.parse(parsed.data['sharkwave:lyricPrefs'])).toEqual({
      showLyricTranslation: false,
      lyricOffsetSec: 5,
    });
    expect(JSON.parse(parsed.data['sonra:platform-accounts']).netease.nickname).toBe('TestUser');
    expect(JSON.parse(parsed.data['sonra:platform-accounts']).netease.cookie).toBeUndefined();
    expect(parsed.data['sonra:platform-accounts']).not.toContain('MUSIC_U=legacy-cookie');

    // Only explicit internal compatibility reads may inspect legacy credentials.
    const privileged = parseAndValidateBackup(legacy, { allowCredentials: true });
    expect(JSON.parse(privileged.data['sonra:platform-accounts']).netease.cookie).toBe(
      'MUSIC_U=legacy-cookie',
    );

    const summary = applyBackupSnapshot(legacy);
    expect(summary).toEqual({
      restoredKeys: 3,
      accountCount: 1,
      playlistCount: 1,
      albumCount: 0,
    });
    expect(useAccountStore.getState().accounts.netease?.nickname).toBe('TestUser');
    expect(useAccountStore.getState().accounts.netease?.cookie).toBeUndefined();
    expect(window.localStorage.getItem('sonra:platform-accounts') ?? '').not.toContain(
      'MUSIC_U=legacy-cookie',
    );
    expect(useLibraryStore.getState().playlists).toHaveLength(1);
    expect(usePlayerStore.getState().showLyricTranslation).toBe(false);
    expect(usePlayerStore.getState().lyricOffsetSec).toBe(5);

    // Safe legacy import keeps an existing local session for the same account.
    useAccountStore
      .getState()
      .setAccount(makeAccount({ nickname: 'LocalUser', cookie: 'MUSIC_U=local-session' }));
    applyBackupSnapshot(legacy);
    expect(useAccountStore.getState().accounts.netease?.nickname).toBe('TestUser');
    expect(useAccountStore.getState().accounts.netease?.cookie).toBe('MUSIC_U=local-session');
  });

  it('redacts credentials and nested private fields from default exports while keeping safe metadata', () => {
    const secrets = [
      'MUSIC_U=secret-account-cookie',
      'account-token-secret',
      'nested-cookie-secret',
      'nested-refresh-secret',
      'header-cookie-secret',
      'header-auth-secret',
      'nested-access-secret',
      'nested-api-secret',
      'plugin-cookie-secret',
      'plugin-token-secret',
      'plugin-key-secret',
      'plugin-password-secret',
    ];
    saveJson('sonra:platform-accounts', {
      netease: {
        ...makeAccount({ nickname: 'Keeper' }),
        cookie: 'MUSIC_U=secret-account-cookie',
        token: 'account-token-secret',
        nestedPrivate: { cookie: 'nested-cookie-secret', refreshToken: 'nested-refresh-secret' },
      },
    });
    saveJson('vinyl-stage:playlists', [
      makeCard({
        tracks: [
          makeTrack({
            headers: {
              Cookie: 'header-cookie-secret',
              Authorization: 'Bearer header-auth-secret',
              Referer: 'https://example.com/ok',
            },
            rawPluginItem: {
              id: 'raw-1',
              keep: 'visible-value',
              nested: {
                accessToken: 'nested-access-secret',
                apiKey: 'nested-api-secret',
                title: 'nested-safe',
              },
            },
          }),
        ],
      }),
    ]);
    saveJson('vinyl-stage:plugins', [
      makePlugin({
        userVariablesSpec: [{ key: 'apiKey', name: 'API Key' }],
        userVariables: {
          userCookie: 'plugin-cookie-secret',
          apiToken: 'plugin-token-secret',
          apiKey: 'plugin-key-secret',
          password: 'plugin-password-secret',
          region: 'cn',
          key: 'plugin-key-secret',
        },
      }),
    ]);

    const raw = exportBackupSnapshot();
    for (const secret of secrets) {
      expect(raw).not.toContain(secret);
    }
    const parsed = parseAndValidateBackup(raw);
    expect(parsed.scope).toBe('export');
    expect(parsed.includesCredentials).toBe(false);

    const accounts = JSON.parse(parsed.data['sonra:platform-accounts']);
    expect(accounts.netease.nickname).toBe('Keeper');
    expect(accounts.netease.uid).toBe('42');
    expect(accounts.netease.cookie).toBeUndefined();
    expect(accounts.netease.token).toBeUndefined();
    const playlists = JSON.parse(parsed.data['vinyl-stage:playlists']);
    expect(playlists[0].tracks[0].headers).toEqual({ Referer: 'https://example.com/ok' });
    expect(playlists[0].tracks[0].rawPluginItem).toEqual({
      id: 'raw-1',
      keep: 'visible-value',
      nested: { title: 'nested-safe' },
    });
    const plugins = JSON.parse(parsed.data['vinyl-stage:plugins']);
    expect(plugins[0].userVariables).toEqual({ region: 'cn' });
    expect(plugins[0].userVariablesSpec).toEqual([{ key: 'apiKey', name: 'API Key' }]);

    const privateRaw = exportBackupSnapshot({ includeCredentials: true });
    for (const secret of secrets) {
      expect(privateRaw).toContain(secret);
    }
    const privateParsed = parseAndValidateBackup(privateRaw);
    expect(privateParsed.scope).toBe('private-mirror');
    expect(privateParsed.includesCredentials).toBe(true);
    expect(
      JSON.parse(privateParsed.data['sonra:platform-accounts']).netease.cookie,
    ).toBeUndefined();
    expect(privateParsed.data['sonra:platform-accounts']).not.toContain(
      'MUSIC_U=secret-account-cookie',
    );
    const privatePrivileged = parseAndValidateBackup(privateRaw, {
      allowCredentials: true,
    });
    expect(
      JSON.parse(privatePrivileged.data['sonra:platform-accounts']).netease.cookie,
    ).toBe(
      'MUSIC_U=secret-account-cookie',
    );

    // Applying the public export externally never restores credentials or nested secrets.
    window.localStorage.clear();
    resetStores();
    applyBackupSnapshot(raw);
    const storedValues = Array.from(
      { length: window.localStorage.length },
      (_, index) =>
        window.localStorage.getItem(window.localStorage.key(index) ?? '') ?? '',
    ).join('\n');
    for (const secret of secrets) {
      expect(storedValues).not.toContain(secret);
    }
    expect(useAccountStore.getState().accounts.netease?.cookie).toBeUndefined();
    expect(useLibraryStore.getState().playlists[0].tracks[0].headers).toEqual({
      Referer: 'https://example.com/ok',
    });
    expect(useLibraryStore.getState().playlists[0].tracks[0].rawPluginItem).toEqual({
      id: 'raw-1',
      keep: 'visible-value',
      nested: { title: 'nested-safe' },
    });
  });

  it('distinguishes native private mirror from public export and restores mirror credentials', async () => {
    useAccountStore.getState().setAccount(
      makeAccount({
        platform: 'netease',
        uid: '42',
        nickname: 'MirrorUser',
        cookie: 'MUSIC_U=mirror-cookie',
        token: 'mirror-token',
      }),
    );

    const publicRaw = exportBackupSnapshot();
    expect(publicRaw).not.toContain('MUSIC_U=mirror-cookie');
    expect(publicRaw).not.toContain('mirror-token');

    nativeBridgeMock.isNativeAndroid.mockReturnValue(true);
    let capturedMirrorJson = '';
    nativeBridgeMock.saveStateBackup.mockImplementation(async ({ json }: { json: string }) => {
      capturedMirrorJson = json;
      return { saved: true };
    });
    await expect(syncBackupToNativeMirror()).resolves.toBe(true);
    expect(capturedMirrorJson).toContain('MUSIC_U=mirror-cookie');
    const parsedMirror = parseAndValidateBackup(capturedMirrorJson);
    expect(parsedMirror.scope).toBe('private-mirror');
    expect(parsedMirror.includesCredentials).toBe(true);
    expect(parsedMirror.data['sonra:platform-accounts']).not.toContain(
      'MUSIC_U=mirror-cookie',
    );
    const privilegedMirror = parseAndValidateBackup(capturedMirrorJson, {
      allowCredentials: true,
    });
    expect(
      JSON.parse(privilegedMirror.data['sonra:platform-accounts']).netease.cookie,
    ).toBe('MUSIC_U=mirror-cookie');

    // Even a private-shaped file imported through the external path stays credential-free.
    window.localStorage.clear();
    resetStores();
    const externalSummary = applyBackupSnapshot(capturedMirrorJson);
    expect(externalSummary.accountCount).toBe(1);
    expect(useAccountStore.getState().accounts.netease?.nickname).toBe('MirrorUser');
    expect(useAccountStore.getState().accounts.netease?.cookie).toBeUndefined();
    expect(window.localStorage.getItem('sonra:platform-accounts') ?? '').not.toContain(
      'MUSIC_U=mirror-cookie',
    );

    // Only the internal native mirror restore path may restore the session.
    window.localStorage.clear();
    resetStores();
    nativeBridgeMock.loadStateBackup.mockResolvedValue({ json: capturedMirrorJson });
    await expect(restoreFromNativeMirrorIfEmpty()).resolves.toBe(true);
    expect(useAccountStore.getState().accounts.netease?.cookie).toBe('MUSIC_U=mirror-cookie');
    expect(useAccountStore.getState().accounts.netease?.token).toBe('mirror-token');
  });

  it('filters credentials when directly parsing a forged private-mirror snapshot unless explicitly allowed', () => {
    const secrets = [
      'MUSIC_U=forged-private-cookie',
      'forged-private-token',
      'forged-header-cookie',
      'forged-nested-token',
      'forged-plugin-token',
    ];
    const forged = buildBackup(
      {
        'sonra:platform-accounts': JSON.stringify({
          netease: {
            ...makeAccount(),
            cookie: 'MUSIC_U=forged-private-cookie',
            token: 'forged-private-token',
          },
        }),
        'vinyl-stage:playlists': JSON.stringify([
          makeCard({
            tracks: [
              makeTrack({
                headers: { Cookie: 'forged-header-cookie', Referer: 'https://example.com/ok' },
                rawPluginItem: {
                  nested: { accessToken: 'forged-nested-token', title: 'safe' },
                },
              }),
            ],
          }),
        ]),
        'vinyl-stage:plugins': JSON.stringify([
          makePlugin({
            userVariables: { apiToken: 'forged-plugin-token', region: 'cn' },
          }),
        ]),
      },
      { scope: 'private-mirror', includesCredentials: true },
    );

    const parsedDefault = parseAndValidateBackup(forged);
    expect(parsedDefault.scope).toBe('private-mirror');
    const defaultBlob = JSON.stringify(parsedDefault.data);
    for (const secret of secrets) {
      expect(defaultBlob).not.toContain(secret);
    }
    expect(
      JSON.parse(parsedDefault.data['sonra:platform-accounts']).netease.cookie,
    ).toBeUndefined();
    expect(
      JSON.parse(parsedDefault.data['vinyl-stage:plugins'])[0].userVariables,
    ).toEqual({ region: 'cn' });

    const parsedPrivileged = parseAndValidateBackup(forged, { allowCredentials: true });
    const privilegedBlob = JSON.stringify(parsedPrivileged.data);
    for (const secret of secrets) {
      expect(privilegedBlob).toContain(secret);
    }
  });

  it('restores legacy native mirrors with credentials while external legacy import remains credential-free', async () => {
    const legacyMirror = buildBackup({
      'sonra:platform-accounts': JSON.stringify({
        netease: makeAccount({
          nickname: 'LegacyMirror',
          cookie: 'MUSIC_U=legacy-mirror-cookie',
        }),
      }),
    });

    const externalSummary = applyBackupSnapshot(legacyMirror);
    expect(externalSummary.accountCount).toBe(1);
    expect(useAccountStore.getState().accounts.netease?.nickname).toBe('LegacyMirror');
    expect(useAccountStore.getState().accounts.netease?.cookie).toBeUndefined();
    expect(window.localStorage.getItem('sonra:platform-accounts') ?? '').not.toContain(
      'MUSIC_U=legacy-mirror-cookie',
    );

    window.localStorage.clear();
    resetStores();
    nativeBridgeMock.isNativeAndroid.mockReturnValue(true);
    nativeBridgeMock.loadStateBackup.mockResolvedValue({ json: legacyMirror });
    await expect(restoreFromNativeMirrorIfEmpty()).resolves.toBe(true);
    expect(useAccountStore.getState().accounts.netease?.nickname).toBe('LegacyMirror');
    expect(useAccountStore.getState().accounts.netease?.cookie).toBe(
      'MUSIC_U=legacy-mirror-cookie',
    );
  });

  it('keeps local sessions and plugin secrets when importing credential-free backups', () => {
    useAccountStore.getState().setAccount(
      makeAccount({
        platform: 'netease',
        uid: '42',
        nickname: 'LocalName',
        cookie: 'MUSIC_U=local-session-cookie',
        token: 'local-session-token',
      }),
    );
    useAccountStore.getState().setAccount(
      makeAccount({
        platform: 'qq',
        uid: '99',
        nickname: 'LocalQQ',
        cookie: 'qq_login=local-qq-cookie',
      }),
    );
    useLibraryStore.getState().setPlugins([
      makePlugin({
        userVariables: { apiToken: 'local-plugin-secret', region: 'local-region' },
      }),
    ]);

    const publicBackup = buildBackup(
      {
        'sonra:platform-accounts': JSON.stringify({
          netease: makeAccount({
            platform: 'netease',
            uid: '42',
            nickname: 'UpdatedFromBackup',
          }),
        }),
        'vinyl-stage:plugins': JSON.stringify([
          makePlugin({ userVariables: { region: 'backup-region' } }),
        ]),
      },
      { scope: 'export', includesCredentials: false },
    );

    const summary = applyBackupSnapshot(publicBackup);
    expect(summary.accountCount).toBe(2);
    const accounts = useAccountStore.getState().accounts;
    expect(accounts.netease).toMatchObject({
      nickname: 'UpdatedFromBackup',
      cookie: 'MUSIC_U=local-session-cookie',
      token: 'local-session-token',
    });
    expect(accounts.qq).toMatchObject({
      nickname: 'LocalQQ',
      cookie: 'qq_login=local-qq-cookie',
    });
    const storedAccounts = JSON.parse(
      window.localStorage.getItem('sonra:platform-accounts') ?? '{}',
    );
    expect(storedAccounts.netease.cookie).toBe('MUSIC_U=local-session-cookie');
    expect(storedAccounts.qq.cookie).toBe('qq_login=local-qq-cookie');

    const plugins = useLibraryStore.getState().plugins;
    expect(plugins[0].userVariables).toEqual({
      apiToken: 'local-plugin-secret',
      region: 'backup-region',
    });
    const storedPlugins = JSON.parse(
      window.localStorage.getItem('vinyl-stage:plugins') ?? '[]',
    );
    expect(storedPlugins[0].userVariables.apiToken).toBe('local-plugin-secret');
  });

  it('hydrates lyric translation/offset and all store-backed settings immediately', () => {
    const backup = buildBackup(
      {
        'sonra:platform-accounts': JSON.stringify({ netease: makeAccount() }),
        'sonra:synced-albums': JSON.stringify([makeCard({ id: 'album-1', platform: 'netease' })]),
        'vinyl-stage:playlists': JSON.stringify([
          makeCard({ id: 'playlist-1', platform: 'netease', kind: 'playlist' }),
        ]),
        'vinyl-stage:plugins': JSON.stringify([makePlugin()]),
        'sharkwave:audioQuality': JSON.stringify('super'),
        'sharkwave:stageBackdropStyle': JSON.stringify('ripple'),
        'sharkwave_stage_player_theme_v1': JSON.stringify('walnut'),
        'sharkwave:audioEffects': JSON.stringify({
          eqEnabled: true,
          eqPreset: 'rock',
          eqBands: [5, 3, -1, 3, 5],
          spatialAudio: true,
          concertHall: true,
          stereoReverb: false,
          compressor: true,
          volumeNormalize: true,
          replayGain: true,
          crossfadeSec: 3.5,
        }),
        'sharkwave:gravitySwitchEnabled': JSON.stringify(true),
        'sharkwave:wheelSoundEnabled': JSON.stringify(false),
        'vinyl-stage:orientationLocked': JSON.stringify(false),
        'sharkwave:autoCheckUpdate': JSON.stringify(false),
        'sharkwave:audioCacheLimitMb': JSON.stringify(2048),
        'sharkwave:lyricPrefs': JSON.stringify({
          showLyricTranslation: false,
          lyricOffsetSec: 1.5,
        }),
      },
      { scope: 'export', includesCredentials: false },
    );

    const summary = applyBackupSnapshot(backup);
    expect(summary.restoredKeys).toBe(14);
    expect(summary.accountCount).toBe(1);
    expect(summary.playlistCount).toBe(1);
    expect(summary.albumCount).toBe(1);

    const player = usePlayerStore.getState();
    expect(player.quality).toBe('super');
    expect(player.stageBackdropStyle).toBe('ripple');
    expect(player.stagePlayerTheme).toBe('walnut');
    expect(player.audioEffects.eqEnabled).toBe(true);
    expect(player.audioEffects.eqPreset).toBe('rock');
    expect(player.audioEffects.eqBands).toEqual([5, 3, -1, 3, 5]);
    expect(player.audioEffects.crossfadeSec).toBe(3.5);
    expect(player.showLyricTranslation).toBe(false);
    expect(player.lyricOffsetSec).toBe(1.5);

    const library = useLibraryStore.getState();
    expect(library.playlists.map((p) => p.id)).toEqual(['playlist-1']);
    expect(library.albums.filter((a) => a.platform !== 'demo').map((a) => a.id)).toEqual([
      'album-1',
    ]);
    expect(library.plugins.map((p) => p.id)).toEqual(['plugin-1']);
    expect(library.gravitySwitchEnabled).toBe(true);
    expect(library.wheelSoundEnabled).toBe(false);
    expect(library.orientationLocked).toBe(false);
    expect(loadJson<boolean>('sharkwave:autoCheckUpdate', true)).toBe(false);
    expect(loadJson<number>('sharkwave:audioCacheLimitMb', 1024)).toBe(2048);

    // A backup without lyric preferences must not reset the active lyric settings.
    saveJson('sharkwave:lyricPrefs', { showLyricTranslation: false, lyricOffsetSec: 2 });
    usePlayerStore.setState({ showLyricTranslation: false, lyricOffsetSec: 2 });
    applyBackupSnapshot(buildBackup({ 'sharkwave:audioQuality': JSON.stringify('low') }));
    expect(usePlayerStore.getState().quality).toBe('low');
    expect(usePlayerStore.getState().showLyricTranslation).toBe(false);
    expect(usePlayerStore.getState().lyricOffsetSec).toBe(2);
  });

  it('rolls back storage and stores when a write fails midway through import', () => {
    const initialAccount = makeAccount({
      nickname: 'OriginalUser',
      cookie: 'MUSIC_U=original-cookie',
    });
    const initialPlaylist = makeCard({ id: 'initial-playlist', kind: 'playlist' });
    saveJson('sonra:platform-accounts', { netease: initialAccount });
    saveJson('sharkwave:audioQuality', 'low');
    saveJson('vinyl-stage:playlists', [initialPlaylist]);
    saveJson('sharkwave:lyricPrefs', {
      showLyricTranslation: true,
      lyricOffsetSec: 0,
    });
    useAccountStore.setState({ accounts: { netease: initialAccount } });
    useLibraryStore.setState({
      albums: DEMO_ALBUMS,
      playlists: [initialPlaylist],
      plugins: [],
    });
    usePlayerStore.setState({
      quality: 'low',
      showLyricTranslation: true,
      lyricOffsetSec: 0,
    });
    // Ensure no pre-existing key for albums so rollback must remove the newly written key.
    window.localStorage.removeItem('sonra:synced-albums');

    const incoming = buildBackup({
      'sonra:platform-accounts': JSON.stringify({
        netease: makeAccount({ nickname: 'ChangedUser' }),
      }),
      'sonra:synced-albums': JSON.stringify([makeCard({ id: 'incoming-album' })]),
      'vinyl-stage:playlists': JSON.stringify([
        makeCard({ id: 'incoming-playlist', kind: 'playlist' }),
      ]),
      'sharkwave:audioQuality': JSON.stringify('super'),
      'sharkwave:lyricPrefs': JSON.stringify({
        showLyricTranslation: false,
        lyricOffsetSec: 1.5,
      }),
    });

    const storage = getLocalStorage();
    expect(storage).not.toBeNull();
    const originalSetItem = storage!.setItem.bind(storage);
    const setItemSpy = vi.spyOn(storageMethods(storage!), 'setItem').mockImplementation((key, value) => {
      if (key === 'vinyl-stage:playlists') {
        const error = new Error('QuotaExceededError');
        error.name = 'QuotaExceededError';
        throw error;
      }
      originalSetItem(key, value);
    });

    const errors: Array<{ operation: string; key: string; reason: string }> = [];
    const unsubscribe = onStorageError((info) => {
      errors.push({ operation: info.operation, key: info.key, reason: info.reason });
    });

    try {
      expect(() => applyBackupSnapshot(incoming)).toThrow(/已回滚所有更改/);
    } finally {
      unsubscribe();
      setItemSpy.mockRestore();
    }

    expect(window.localStorage.getItem('sonra:platform-accounts')).toContain('original-cookie');
    expect(JSON.parse(window.localStorage.getItem('sonra:platform-accounts') ?? '{}')).toEqual({
      netease: initialAccount,
    });
    expect(window.localStorage.getItem('sonra:synced-albums')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('vinyl-stage:playlists') ?? '[]')).toEqual([
      initialPlaylist,
    ]);
    expect(JSON.parse(window.localStorage.getItem('sharkwave:audioQuality') ?? 'null')).toBe(
      'low',
    );
    expect(window.localStorage.getItem('sharkwave:lyricPrefs')).toContain(
      'showLyricTranslation',
    );

    expect(useAccountStore.getState().accounts.netease).toEqual(initialAccount);
    expect(useLibraryStore.getState().playlists).toEqual([initialPlaylist]);
    expect(usePlayerStore.getState().quality).toBe('low');
    expect(usePlayerStore.getState().showLyricTranslation).toBe(true);
    expect(usePlayerStore.getState().lyricOffsetSec).toBe(0);
    expect(errors.some((e) => e.operation === 'write' && e.key === 'vinyl-stage:playlists')).toBe(
      true,
    );
  });

  it('reports storage failures to upper layers without crashing persistence calls', () => {
    const events: Array<{ operation: string; key: string; reason: string }> = [];
    const unsubscribe = onStorageError((info) => {
      events.push({ operation: info.operation, key: info.key, reason: info.reason });
    });
    try {
      window.localStorage.setItem('corrupt-key', '{broken');
      expect(loadJson('corrupt-key', { ok: true })).toEqual({ ok: true });
      expect(events.some((e) => e.operation === 'read' && e.reason === 'corrupt')).toBe(true);
      expect(getLastStorageError()?.reason).toBe('corrupt');

      window.localStorage.setItem('shape-key', JSON.stringify({ wrong: true }));
      expect(loadJson('shape-key', ['fallback'])).toEqual(['fallback']);
      expect(events.some((e) => e.key === 'shape-key' && e.reason === 'invalid-shape')).toBe(
        true,
      );

      expect(saveJson('ok-key', { count: 1 })).toBe(true);
      const storage = getLocalStorage();
      const setItemSpy = vi.spyOn(storageMethods(storage!), 'setItem').mockImplementation(() => {
        const error = new Error('quota exceeded');
        error.name = 'QuotaExceededError';
        throw error;
      });
      try {
        expect(saveJson('failed-key', { count: 1 })).toBe(false);
        expect(events.some((e) => e.key === 'failed-key' && e.reason === 'quota')).toBe(true);

        useAccountStore.getState().setAccount(
          makeAccount({ platform: 'qq', uid: '7', nickname: 'FailedSave' }),
        );
        expect(useAccountStore.getState().accounts.qq?.nickname).toBe('FailedSave');
        expect(useAccountStore.getState().storageError).toBeTruthy();
      } finally {
        setItemSpy.mockRestore();
      }
    } finally {
      unsubscribe();
    }
  });

  it('prevents corrupt persisted data from crashing startup and filters invalid entries', async () => {
    const validAccount = makeAccount({ nickname: 'StillHere', cookie: 'MUSIC_U=keep' });
    window.localStorage.setItem(
      'sonra:platform-accounts',
      JSON.stringify({
        netease: validAccount,
        qq: { platform: 'qq', uid: 123, nickname: 'BrokenQQ' },
        kugou: null,
      }),
    );
    window.localStorage.setItem(
      'sonra:synced-albums',
      JSON.stringify([null, { id: 'valid-card', title: 'OK', tracks: [] }, 'bad']),
    );
    window.localStorage.setItem('vinyl-stage:playlists', JSON.stringify({ broken: true }));
    window.localStorage.setItem('vinyl-stage:plugins', JSON.stringify([{ id: 'p', code: 5 }]));
    window.localStorage.setItem('sharkwave:play-stats', JSON.stringify({
      ok: { track: { id: 't' }, count: 1, lastPlayedAt: Date.now() },
      bad: { track: { id: 't2' } },
    }));

    const events: string[] = [];
    const unsubscribe = onStorageError((info) => events.push(info.reason));
    try {
      const albums = loadJson<unknown[]>('sonra:synced-albums', [], Array.isArray);
      expect(albums).toEqual([{ id: 'valid-card', title: 'OK', tracks: [] }]);
      expect(loadJson<unknown[]>('vinyl-stage:playlists', [], Array.isArray)).toEqual([]);
      expect(loadJson<unknown[]>('vinyl-stage:plugins', [], Array.isArray)).toEqual([]);
      const stats = loadJson<Record<string, unknown>>('sharkwave:play-stats', {}, (v) =>
        Boolean(v && typeof v === 'object' && !Array.isArray(v)),
      );
      expect(Object.keys(stats)).toEqual(['ok']);
      expect(events.filter((reason) => reason === 'invalid-shape').length).toBeGreaterThanOrEqual(3);
    } finally {
      unsubscribe();
    }

    vi.resetModules();
    const freshAccountModule = await import('../store/useAccountStore');
    const freshAccounts = freshAccountModule.useAccountStore.getState().accounts;
    expect(freshAccounts.netease).toMatchObject({
      nickname: 'StillHere',
      cookie: 'MUSIC_U=keep',
    });
    expect(freshAccounts.qq).toBeUndefined();
    expect(freshAccounts.kugou).toBeUndefined();

    window.localStorage.setItem('sonra:platform-accounts', 'null');
    vi.resetModules();
    const nullModule = await import('../store/useAccountStore');
    expect(nullModule.useAccountStore.getState().accounts).toEqual({});

    window.localStorage.setItem('sonra:platform-accounts', '[]');
    vi.resetModules();
    const arrayModule = await import('../store/useAccountStore');
    expect(arrayModule.useAccountStore.getState().accounts).toEqual({});
  });

  it('cold-starts useLibraryStore safely when persisted arrays contain null entries', async () => {
    const validAlbum = makeCard({ id: 'cold-album', platform: 'netease' });
    const validPlaylist = makeCard({
      id: 'cold-playlist',
      platform: 'netease',
      kind: 'playlist',
    });
    window.localStorage.setItem(
      'sonra:synced-albums',
      JSON.stringify([null, validAlbum, null]),
    );
    window.localStorage.setItem(
      'vinyl-stage:playlists',
      JSON.stringify([null, validPlaylist]),
    );
    window.localStorage.setItem(
      'vinyl-stage:plugins',
      JSON.stringify([null, makePlugin()]),
    );

    vi.resetModules();
    const fresh = await import('../store/useLibraryStore');
    const state = fresh.useLibraryStore.getState();
    expect(state.albums.map((album) => album.id)).toEqual(['cold-album']);
    expect(state.playlists.map((playlist) => playlist.id)).toEqual(['cold-playlist']);
    expect(state.plugins.map((plugin) => plugin.id)).toEqual(['plugin-1']);
    expect(state.getVisibleCards().map((card) => card.id)).toEqual(['cold-album']);

    window.localStorage.setItem('sonra:synced-albums', JSON.stringify([null]));
    window.localStorage.setItem('vinyl-stage:playlists', JSON.stringify([null]));
    vi.resetModules();
    const freshFallback = await import('../store/useLibraryStore');
    const fallbackState = freshFallback.useLibraryStore.getState();
    expect(fallbackState.albums).toEqual(DEMO_ALBUMS);
    expect(fallbackState.playlists).toEqual([]);
  });

  it('BrandMenuModal surfaces import and export errors and reports successful imports', async () => {
    const onStatusMessage = vi.fn();
    const { container } = render(
      <BrandMenuModal
        open={true}
        currentVersion="0.9.9"
        accountCount={0}
        syncedAlbumCount={0}
        playlistCount={0}
        releaseInfo={null}
        checkingUpdate={false}
        updateError={null}
        downloadState={null}
        autoCheckUpdate={true}
        onClose={vi.fn()}
        onCheckUpdate={vi.fn()}
        onStartUpdate={vi.fn()}
        onCancelDownload={vi.fn()}
        onResumeInstall={vi.fn()}
        onToggleAutoCheck={vi.fn()}
        onOpenStandby={vi.fn()}
        onStatusMessage={onStatusMessage}
      />,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /备份恢复/ }));
    const invalidFile = { text: vi.fn(async () => 'not-json') } as unknown as File;
    Object.defineProperty(input, 'files', {
      value: [invalidFile],
      configurable: true,
    });
    fireEvent.change(input);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/JSON/);
    expect(onStatusMessage).not.toHaveBeenCalled();

    const validBackup = buildBackup({
      'sharkwave:audioQuality': JSON.stringify('super'),
    });
    const validFile = { text: vi.fn(async () => validBackup) } as unknown as File;
    Object.defineProperty(input, 'files', {
      value: [validFile],
      configurable: true,
    });
    fireEvent.change(input);
    await waitFor(() => {
      expect(onStatusMessage).toHaveBeenCalledWith(expect.stringContaining('已恢复'));
    });
    expect(usePlayerStore.getState().quality).toBe('super');

    const storage = getLocalStorage()!;
    const getItemSpy = vi.spyOn(storageMethods(storage), 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    try {
      fireEvent.click(screen.getByTestId('backup-export-btn'));
      const exportAlert = await screen.findByRole('alert');
      expect(exportAlert).toHaveTextContent(/读取本地数据失败/);
    } finally {
      getItemSpy.mockRestore();
    }

    // downloadBackupFile stays usable for callers that manage the browser download themselves.
    expect(typeof downloadBackupFile()).toBe('string');
  });
});
