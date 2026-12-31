import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import {
  SEARCH_SOURCE_DEADLINE_MS,
  SearchOverlay,
} from '../components/drawers/SearchOverlay';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import * as httpBridge from '../plugins/httpBridge';
import type { HttpRequestConfig, HttpRequester, HttpResponse } from '../plugins/httpBridge';
import { PluginManager } from '../plugins/pluginManager';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard, Track } from '../types/music';
import {
  COMMONS_API_ENDPOINT,
  COMMONS_API_USER_AGENT,
  COMMONS_PROJECT_URL,
  COMMONS_TRACK_ID_PREFIX,
} from '../services/commonsAudioService';

type OverlayProps = ComponentProps<typeof SearchOverlay>;
type CommonsResponder = (
  config: Parameters<HttpRequester>[0],
  call: number,
) => HttpResponse<unknown> | Promise<HttpResponse<unknown>>;

function metaValue(value: string): { value: string } {
  return { value };
}

interface CommonsPageOptions {
  pageid?: number;
  title?: string;
  objectName?: string;
  artist?: string;
  license?: 'cc0' | 'pd' | 'by-sa';
}

function commonsPage(options: CommonsPageOptions = {}): Record<string, unknown> {
  const fileTitle = options.title ?? 'File:Open_Night.ogg';
  const fileName = fileTitle.replace(/^File:/, '');
  const license = options.license ?? 'cc0';
  const licenseFields =
    license === 'cc0'
      ? {
          LicenseShortName: metaValue('CC0'),
          License: metaValue('cc0'),
          UsageTerms: metaValue('Creative Commons Zero, Public Domain Dedication'),
          LicenseUrl: metaValue('http://creativecommons.org/publicdomain/zero/1.0/deed.en'),
          AttributionRequired: metaValue('false'),
          Copyrighted: metaValue('True'),
        }
      : license === 'pd'
        ? {
            LicenseShortName: metaValue('Public domain'),
            License: metaValue('pd'),
            UsageTerms: metaValue('Public domain'),
            Copyrighted: metaValue('False'),
          }
        : {
            LicenseShortName: metaValue('CC BY-SA 4.0'),
            License: metaValue('cc-by-sa-4.0'),
          };
  return {
    pageid: options.pageid ?? 2001,
    ns: 6,
    title: fileTitle,
    imageinfo: [
      {
        url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${fileName}`,
        mime: 'audio/ogg',
        mediatype: 'AUDIO',
        duration: 42,
        extmetadata: {
          ...licenseFields,
          ObjectName: metaValue(options.objectName ?? fileName),
          Artist: metaValue(options.artist ?? '<a href="https://commons.wikimedia.org/wiki/User:Demo">Open Artist</a>'),
        },
      },
    ],
  };
}

function commonsApiResponse(pages: unknown[]): Record<string, unknown> {
  return { batchcomplete: true, query: { pages } };
}

function okResponse(data: unknown): HttpResponse<unknown> {
  return { status: 200, headers: {}, data };
}

function makeLocalAlbum(): AlbumCard {
  return {
    id: 'album-local',
    title: '本地专辑',
    subtitle: 'Local Album',
    artwork: '',
    dominantColor: '#D97706',
    colorBucket: 'amber',
    platform: 'local',
    kind: 'album',
    tracks: [
      {
        id: 'local:night',
        title: 'Night Local',
        artist: 'Local Artist',
        album: '本地专辑',
        artwork: '',
        duration: 180,
        platform: 'local',
        url: 'data:audio/wav;base64,AAAA',
      },
    ],
  };
}

function makeOverlayProps(overrides: Partial<OverlayProps> = {}): OverlayProps {
  return {
    open: true,
    albums: [makeLocalAlbum()],
    playlists: [],
    exploreCards: [],
    sourceScope: 'all',
    accounts: {},
    likedTrackIds: new Set<string>(),
    onClose: vi.fn(),
    onPlayTrack: vi.fn(),
    onAddToQueue: vi.fn(),
    onBookmarkTrack: vi.fn(),
    ...overrides,
  };
}

function submitSearch(query: string): void {
  const input = screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' });
  fireEvent.change(input, { target: { value: query } });
  fireEvent.submit(input.closest('form')!);
}

function snapshotStorage(): Record<string, string | null> {
  const snapshot: Record<string, string | null> = {};
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key) {
      snapshot[key] = window.localStorage.getItem(key);
    }
  }
  return snapshot;
}

function resetStoresForApp(): void {
  useAccountStore.setState({ accounts: {} });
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
}

describe('SearchOverlay open library (Wikimedia Commons CC0 / Public Domain)', () => {
  let commonsResponder: CommonsResponder;
  let commonsCallCount: number;
  let capturedConfigs: HttpRequestConfig[];

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    commonsCallCount = 0;
    capturedConfigs = [];
    commonsResponder = () =>
      okResponse(commonsApiResponse([commonsPage()]));
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async (config) => {
      capturedConfigs.push(config);
      if (config.url === COMMONS_API_ENDPOINT) {
        commonsCallCount += 1;
        return commonsResponder(config, commonsCallCount);
      }
      return okResponse({});
    });
    vi.spyOn(PluginManager.prototype, 'searchAll').mockResolvedValue([]);
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'seek').mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    resetStoresForApp();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('shows open library first by default, single-filters each source, and passes track + queue on play', async () => {
    const onPlayTrack = vi.fn();
    const onClose = vi.fn();
    vi.spyOn(PluginManager.prototype, 'searchAll').mockResolvedValue([
      {
        id: 'plugin:1',
        title: 'Night Plugin',
        artist: 'Plugin Artist',
        album: '',
        artwork: '',
        duration: 90,
        platform: 'custom',
        url: 'https://example.com/plugin.mp3',
      },
    ]);

    render(<SearchOverlay {...makeOverlayProps({ onPlayTrack, onClose })} />);
    submitSearch('night');

    const openTitle = await screen.findByText('Open Night');
    expect(screen.getByText('Night Local')).toBeInTheDocument();
    expect(await screen.findByText('Night Plugin')).toBeInTheDocument();

    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent ?? '');
    const openHeadingIndex = headings.findIndex((text) => text.includes('开放曲库 · 仅 CC0'));
    const localHeadingIndex = headings.findIndex((text) => text.includes('本地与已同步曲库'));
    const onlineHeadingIndex = headings.findIndex((text) => text.includes('在线与自定义音源'));
    expect(openHeadingIndex).toBeGreaterThanOrEqual(0);
    expect(openHeadingIndex).toBeGreaterThan(localHeadingIndex);
    expect(onlineHeadingIndex).toBeGreaterThanOrEqual(0);
    expect(localHeadingIndex).toBeGreaterThan(onlineHeadingIndex);

    const commonsConfigs = capturedConfigs.filter(
      (config) => config.url === COMMONS_API_ENDPOINT,
    );
    expect(commonsConfigs).toHaveLength(1);
    const commonsConfig = commonsConfigs[0];
    expect(commonsConfig.method).toBe('GET');
    expect(commonsConfig.params).toMatchObject({
      action: 'query',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: 'night filetype:audio',
      prop: 'imageinfo',
      origin: '*',
    });
    expect(String(commonsConfig.params?.iiprop)).toContain('extmetadata');
    expect(commonsConfig.headers).toEqual({
      'Api-User-Agent': COMMONS_API_USER_AGENT,
      Accept: 'application/json',
    });
    expect(COMMONS_API_USER_AGENT).toContain(COMMONS_PROJECT_URL);
    const configText = JSON.stringify(commonsConfig).toLowerCase();
    expect(configText).not.toContain('cookie');
    expect(configText).not.toContain('authorization');

    const openRow = openTitle.closest('li');
    expect(openRow).not.toBeNull();
    expect(within(openRow as HTMLElement).getByText('开放')).toBeInTheDocument();
    expect(within(openRow as HTMLElement).queryByText('SQ')).not.toBeInTheDocument();
    expect(within(openRow as HTMLElement).queryByText('HQ')).not.toBeInTheDocument();

    fireEvent.click(openTitle);
    expect(onPlayTrack).toHaveBeenCalledTimes(1);
    const [playedTrack, queue] = onPlayTrack.mock.calls[0] as [Track, Track[]];
    expect(playedTrack).toMatchObject({
      id: `${COMMONS_TRACK_ID_PREFIX}2001`,
      title: 'Open Night',
      artist: 'Open Artist',
      album: 'Wikimedia Commons',
      platform: 'commons',
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Open_Night.ogg',
    });
    expect(playedTrack.quality).toBeUndefined();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toBe(playedTrack);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('tab', { name: '开放曲库' }));
    expect(screen.getByText('Open Night')).toBeInTheDocument();
    expect(screen.queryByText('Night Local')).not.toBeInTheDocument();
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '自定义' }));
    expect(screen.getByText('Night Plugin')).toBeInTheDocument();
    expect(screen.queryByText('Open Night')).not.toBeInTheDocument();
    expect(screen.queryByText('Night Local')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '本地' }));
    expect(screen.getByText('Night Local')).toBeInTheDocument();
    expect(screen.queryByText('Open Night')).not.toBeInTheDocument();
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();
  });

  it('renders open library results before a slow plugin source settles', async () => {
    let resolvePlugin!: (tracks: Track[]) => void;
    vi.spyOn(PluginManager.prototype, 'searchAll').mockImplementation(
      () =>
        new Promise<Track[]>((resolve) => {
          resolvePlugin = resolve;
        }),
    );

    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');

    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    expect(screen.getByText('正在检索在线音源…')).toBeInTheDocument();
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();

    await act(async () => {
      resolvePlugin([
        {
          id: 'plugin:1',
          title: 'Night Plugin',
          artist: 'Plugin Artist',
          album: '',
          artwork: '',
          duration: 90,
          platform: 'custom',
          url: 'https://example.com/plugin.mp3',
        },
      ]);
      await Promise.resolve();
    });

    expect(await screen.findByText('Night Plugin')).toBeInTheDocument();
  });

  it('keeps account/plugin credentials and settings untouched and isolated from Commons requests', async () => {
    const accounts = {
      netease: {
        platform: 'netease' as const,
        uid: 'u-secret',
        nickname: 'Secret User',
        cookie: 'MUSIC_U=super-secret-cookie',
        token: 'secret-token',
        loginMethod: 'cookie' as const,
        connectedAt: 1,
        visible: true,
        authStatus: 'authenticated' as const,
      },
    };
    const storageSeed: Record<string, string> = {
      'vinyl-stage:plugins': JSON.stringify([
        {
          id: 'p1',
          name: 'Secret Plugin',
          platform: 'secret-platform',
          code: '',
          enabled: true,
          userVariables: { apiKey: 'plugin-secret-key' },
        },
      ]),
      'sonra:platform-accounts': JSON.stringify(accounts),
      'vinyl-stage:playlists': JSON.stringify([]),
    };
    for (const [key, value] of Object.entries(storageSeed)) {
      window.localStorage.setItem(key, value);
    }
    const beforeStorage = snapshotStorage();

    render(<SearchOverlay {...makeOverlayProps({ accounts })} />);
    submitSearch('night');
    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('正在检索在线音源…')).not.toBeInTheDocument();
    });

    const commonsConfig = capturedConfigs.find(
      (config) => config.url === COMMONS_API_ENDPOINT,
    );
    expect(commonsConfig).toBeDefined();
    const configText = JSON.stringify(commonsConfig);
    expect(configText).not.toContain('super-secret-cookie');
    expect(configText).not.toContain('secret-token');
    expect(configText).not.toContain('plugin-secret-key');
    expect(configText).not.toContain('Secret Plugin');
    expect(Object.keys(commonsConfig?.headers ?? {}).map((key) => key.toLowerCase()).sort()).toEqual([
      'accept',
      'api-user-agent',
    ]);
    expect(snapshotStorage()).toEqual(beforeStorage);
    expect(screen.queryByTestId('search-auth-notice')).not.toBeInTheDocument();
  });

  it('shows a login-expired notice only for a real expired account signal', async () => {
    const expiredAccounts = {
      qq: {
        platform: 'qq' as const,
        uid: 'u1',
        nickname: 'Expired User',
        loginMethod: 'cookie' as const,
        connectedAt: 1,
        visible: true,
        authStatus: 'expired' as const,
      },
    };
    const first = render(<SearchOverlay {...makeOverlayProps({ accounts: expiredAccounts })} />);
    submitSearch('night');
    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    expect(screen.getByTestId('search-auth-notice')).toHaveTextContent('登录已失效');
    first.unmount();

    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    expect(screen.queryByTestId('search-auth-notice')).not.toBeInTheDocument();
  });

  it('shows an offline error without a request and recovers when retry succeeds', async () => {
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    const view = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    const offlineError = await screen.findByTestId('commons-search-error');
    expect(offlineError).toHaveAttribute('data-error-kind', 'offline');
    expect(offlineError).toHaveTextContent('网络不可用');
    expect(commonsCallCount).toBe(0);
    expect(screen.queryByTestId('commons-search-empty')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-auth-notice')).not.toBeInTheDocument();
    expect(offlineError).not.toHaveTextContent(/登录|无权限/);

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    commonsResponder = () =>
      okResponse(
        commonsApiResponse([
          commonsPage({ pageid: 2101, title: 'File:Retry_Success.ogg', objectName: 'Retry Success' }),
        ]),
      );
    fireEvent.click(screen.getByRole('button', { name: '重试开放曲库搜索' }));
    expect(await screen.findByText('Retry Success')).toBeInTheDocument();
    expect(screen.queryByTestId('commons-search-error')).not.toBeInTheDocument();
    expect(commonsCallCount).toBe(1);
    view.unmount();
  });
});

describe('SearchOverlay open library failure recovery and stale protection', () => {
  let commonsResponder: CommonsResponder;
  let commonsCallCount: number;
  let capturedConfigs: HttpRequestConfig[];

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    commonsCallCount = 0;
    capturedConfigs = [];
    commonsResponder = () => okResponse(commonsApiResponse([commonsPage()]));
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async (config) => {
      capturedConfigs.push(config);
      if (config.url === COMMONS_API_ENDPOINT) {
        commonsCallCount += 1;
        return commonsResponder(config, commonsCallCount);
      }
      return okResponse({});
    });
    vi.spyOn(PluginManager.prototype, 'searchAll').mockResolvedValue([]);
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('retries an HTTP 200 service-busy error once and recovers', async () => {
    commonsResponder = (_config, call) => {
      if (call === 1) {
        return okResponse({ error: { code: 'maxlag', info: 'Waiting for replication' } });
      }
      return okResponse(
        commonsApiResponse([
          commonsPage({
            pageid: 2102,
            title: 'File:Busy_Recovered.ogg',
            objectName: 'Busy Recovered',
          }),
        ]),
      );
    };

    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    expect(
      await screen.findByText('Busy Recovered', {}, { timeout: 2000 }),
    ).toBeInTheDocument();
    expect(commonsCallCount).toBe(2);
    expect(screen.queryByTestId('commons-search-error')).not.toBeInTheDocument();
  });

  it('shows HTTP 200 busy and timeout errors distinctly after retry exhaustion', async () => {
    commonsResponder = () =>
      okResponse({ error: { code: 'maxlag', info: 'Waiting for replication' } });
    const busyView = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    const busyError = await screen.findByTestId('commons-search-error', {}, { timeout: 2000 });
    expect(busyError).toHaveAttribute('data-error-kind', 'busy');
    expect(busyError).toHaveTextContent('服务繁忙');
    expect(commonsCallCount).toBe(2);
    expect(screen.queryByTestId('commons-search-empty')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-auth-notice')).not.toBeInTheDocument();
    expect(busyError).not.toHaveTextContent(/登录|无权限/);
    busyView.unmount();

    commonsCallCount = 0;
    commonsResponder = () =>
      Promise.reject(Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }));
    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    const timeoutError = await screen.findByTestId('commons-search-error', {}, { timeout: 2000 });
    expect(timeoutError).toHaveAttribute('data-error-kind', 'timeout');
    expect(timeoutError).toHaveTextContent('请求超时');
    expect(commonsCallCount).toBe(2);
    expect(screen.queryByTestId('search-auth-notice')).not.toBeInTheDocument();
    expect(timeoutError).not.toHaveTextContent(/登录|无权限/);
  });

  it('shows permission only for a real permission signal and keeps empty results separate', async () => {
    commonsResponder = () => ({ status: 403, headers: {}, data: {} });
    const permissionView = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    const permissionError = await screen.findByTestId('commons-search-error');
    expect(permissionError).toHaveAttribute('data-error-kind', 'permission');
    expect(permissionError).toHaveTextContent('访问受限');
    expect(commonsCallCount).toBe(1);
    permissionView.unmount();

    commonsCallCount = 0;
    commonsResponder = () => okResponse(commonsApiResponse([]));
    const emptyView = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    const empty = await screen.findByTestId('commons-search-empty');
    expect(empty).toHaveTextContent('开放曲库未找到匹配的 CC0 / 公有领域录音');
    expect(screen.queryByTestId('commons-search-error')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-auth-notice')).not.toBeInTheDocument();
    emptyView.unmount();

    commonsCallCount = 0;
    commonsResponder = () =>
      okResponse(
        commonsApiResponse([
          commonsPage({
            pageid: 2110,
            title: 'File:No_Use.ogg',
            objectName: 'No Use',
            license: 'by-sa',
          }),
        ]),
      );
    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    const filteredEmpty = await screen.findByTestId('commons-search-empty');
    expect(filteredEmpty).toHaveTextContent('已过滤 1 条');
    expect(screen.queryByText('No Use')).not.toBeInTheDocument();
  });

  it('prevents stale responses from overwriting the latest search and supports cancellation', async () => {
    let resolveFirst!: (response: HttpResponse<unknown>) => void;
    let resolveSecond!: (response: HttpResponse<unknown>) => void;
    commonsResponder = (_config, call) =>
      new Promise<HttpResponse<unknown>>((resolve) => {
        if (call === 1) {
          resolveFirst = resolve;
        } else {
          resolveSecond = resolve;
        }
      });
    let resolvePlugin!: (tracks: Track[]) => void;
    vi.spyOn(PluginManager.prototype, 'searchAll').mockImplementation(
      () =>
        new Promise<Track[]>((resolve) => {
          resolvePlugin = resolve;
        }),
    );

    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('old');
    expect(screen.getByTestId('commons-search-loading')).toBeInTheDocument();

    const input = screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' });
    fireEvent.change(input, { target: { value: 'new' } });
    fireEvent.submit(input.closest('form')!);

    await act(async () => {
      resolveSecond(
        okResponse(
          commonsApiResponse([
            commonsPage({ pageid: 2202, title: 'File:New_Track.ogg', objectName: 'New Track' }),
          ]),
        ),
      );
      await Promise.resolve();
    });
    expect(await screen.findByText('New Track')).toBeInTheDocument();

    await act(async () => {
      resolveFirst(
        okResponse(
          commonsApiResponse([
            commonsPage({ pageid: 2201, title: 'File:Old_Track.ogg', objectName: 'Old Track' }),
          ]),
        ),
      );
      await Promise.resolve();
    });
    expect(screen.queryByText('Old Track')).not.toBeInTheDocument();
    expect(screen.getByText('New Track')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '取消搜索' }));
    await act(async () => {
      resolvePlugin([
        {
          id: 'plugin:late',
          title: 'Late Plugin',
          artist: 'Late Artist',
          album: '',
          artwork: '',
          duration: 1,
          platform: 'custom',
        },
      ]);
      await Promise.resolve();
    });
    expect(screen.queryByText('Late Plugin')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '取消搜索' })).not.toBeInTheDocument();
  });

  it('sanitizes long metadata and keeps short-screen scroll layout classes', async () => {
    const longName = 'VeryLongTitle'.repeat(30);
    commonsResponder = () =>
      okResponse(
        commonsApiResponse([
          commonsPage({
            pageid: 2301,
            title: `File:${longName}.ogg`,
            objectName: longName,
            artist: '<a href="javascript:alert(1)">Long Artist</a><script>alert(1)</script>',
          }),
        ]),
      );

    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('long');
    const rendered = await screen.findByTitle(/VeryLongTitle/);
    expect((rendered.textContent ?? '').length).toBeLessThanOrEqual(161);
    expect(rendered.className).toContain('line-clamp-2');
    expect(rendered.className).toContain('break-words');
    const dialog = screen.getByRole('dialog', { name: '全局音乐搜索' });
    expect(dialog.className).toContain('max-h-[calc(100dvh-1.5rem)]');
    expect(screen.queryByText(/alert\(1\)/)).not.toBeInTheDocument();
    expect(screen.getByText(/Long Artist/)).toBeInTheDocument();
  });

  it('starts cleanly twice from empty storage, repeats stable search results, and plays via existing direct URL path', async () => {
    const loadSpy = vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    const observedIds: string[] = [];
    const observedUrls: string[] = [];

    for (let launch = 0; launch < 2; launch += 1) {
      window.localStorage.clear();
      resetStoresForApp();
      useLibraryStore.setState({ searchOpen: true });
      commonsCallCount = 0;
      commonsResponder = () =>
        okResponse(commonsApiResponse([commonsPage()]));

      const view = render(<App />);
      const input = await screen.findByRole('searchbox', { name: '搜索歌曲、歌手或专辑' });
      const beforeSearch = snapshotStorage();
      fireEvent.change(input, { target: { value: 'night' } });
      fireEvent.submit(input.closest('form')!);

      const title = await screen.findByText('Open Night');
      expect(screen.getAllByText('Open Night')).toHaveLength(1);
      expect(snapshotStorage()).toEqual(beforeSearch);
      expect(commonsCallCount).toBe(1);
      expect(window.localStorage.getItem('vinyl-stage:plugins')).toBeNull();
      expect(window.localStorage.getItem('sonra:platform-accounts')).toBeNull();

      const commonsConfig = capturedConfigs
        .filter((config) => config.url === COMMONS_API_ENDPOINT)
        .at(-1);
      expect(commonsConfig?.headers).toEqual({
        'Api-User-Agent': COMMONS_API_USER_AGENT,
        Accept: 'application/json',
      });

      fireEvent.click(title);
      await waitFor(() => {
        expect(loadSpy).toHaveBeenCalled();
      });
      const lastCall = loadSpy.mock.calls[loadSpy.mock.calls.length - 1] as [Track];
      const playedTrack = lastCall[0];
      observedIds.push(playedTrack.id);
      observedUrls.push(playedTrack.url ?? '');
      expect(playedTrack.platform).toBe('commons');
      expect(playedTrack.url).toBe(
        'https://upload.wikimedia.org/wikipedia/commons/a/ab/Open_Night.ogg',
      );
      expect(playedTrack.quality).toBeUndefined();
      const playerState = usePlayerStore.getState();
      expect(playerState.currentTrack?.id).toBe(playedTrack.id);
      expect(playerState.queue.some((track) => track.id === playedTrack.id)).toBe(true);
      expect(window.localStorage.getItem('vinyl-stage:plugins')).toBeNull();
      expect(window.localStorage.getItem('sonra:platform-accounts')).toBeNull();

      view.unmount();
    }

    expect(new Set(observedIds)).toEqual(new Set([`${COMMONS_TRACK_ID_PREFIX}2001`]));
    expect(observedUrls[0]).toBe(observedUrls[1]);
  });
});

describe('SearchOverlay source scoping, isolation and deadlines', () => {
  const PLUGIN_TRACK: Track = {
    id: 'plugin:night',
    title: 'Night Plugin',
    artist: 'Plugin Artist',
    album: '',
    artwork: '',
    duration: 90,
    platform: 'custom',
    url: 'https://example.com/plugin.mp3',
  };

  let commonsResponder: CommonsResponder;
  let commonsCallCount: number;
  let capturedConfigs: HttpRequestConfig[];
  let pluginCalls: Array<{ query: string; type: string; scope?: string }>;
  let pluginResponder: (query: string, type: string, scope?: string) => Promise<Track[]>;
  let httpOverride:
    | ((
        config: HttpRequestConfig,
        call: number,
      ) => HttpResponse<unknown> | Promise<HttpResponse<unknown>>)
    | null;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
    commonsCallCount = 0;
    capturedConfigs = [];
    pluginCalls = [];
    httpOverride = null;
    pluginResponder = async () => [];
    commonsResponder = () => okResponse(commonsApiResponse([commonsPage()]));
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async (config) => {
      capturedConfigs.push(config);
      if (httpOverride) {
        return httpOverride(config, capturedConfigs.length);
      }
      if (config.url === COMMONS_API_ENDPOINT) {
        commonsCallCount += 1;
        return commonsResponder(config, commonsCallCount);
      }
      return okResponse({});
    });
    vi.spyOn(PluginManager.prototype, 'searchAll').mockImplementation(
      async (query, type, scope) => {
        const normalizedType = typeof type === 'string' ? type : 'music';
        pluginCalls.push({
          query: String(query),
          type: normalizedType,
          scope: typeof scope === 'string' ? scope : undefined,
        });
        return pluginResponder(String(query), normalizedType, typeof scope === 'string' ? scope : undefined);
      },
    );
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  const commonsConfigs = () =>
    capturedConfigs.filter((config) => config.url === COMMONS_API_ENDPOINT);
  const directConfigs = () =>
    capturedConfigs.filter((config) => config.url !== COMMONS_API_ENDPOINT);

  it('default all launches commons, direct platforms and plugins in parallel', async () => {
    let commonsStartedBeforePlugin = false;
    let directStartedBeforePlugin = false;
    pluginResponder = async () => {
      commonsStartedBeforePlugin = commonsConfigs().length > 0;
      directStartedBeforePlugin = directConfigs().length > 0;
      return [PLUGIN_TRACK];
    };

    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');

    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    expect(await screen.findByText('Night Plugin')).toBeInTheDocument();
    expect(screen.getByText('Night Local')).toBeInTheDocument();
    expect(pluginCalls).toHaveLength(1);
    expect(commonsConfigs()).toHaveLength(1);
    expect(directConfigs().length).toBeGreaterThan(0);
    expect(commonsStartedBeforePlugin).toBe(true);
    expect(directStartedBeforePlugin).toBe(true);
  });

  it('only queries the open library in commons submit/retry and preserves other source results', async () => {
    pluginResponder = async () => [PLUGIN_TRACK];
    commonsResponder = () => ({ status: 403, headers: {}, data: {} });

    render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    expect(await screen.findByText('Night Plugin')).toBeInTheDocument();
    const openError = await screen.findByTestId('commons-search-error');
    expect(openError).toHaveAttribute('data-error-kind', 'permission');
    expect(pluginCalls).toHaveLength(1);
    expect(pluginCalls[0]).toMatchObject({ query: 'night', type: 'music', scope: 'all' });
    expect(commonsConfigs()).toHaveLength(1);
    const directCountBefore = directConfigs().length;
    expect(directCountBefore).toBeGreaterThan(0);

    commonsResponder = () =>
      okResponse(
        commonsApiResponse([
          commonsPage({ pageid: 3101, title: 'File:Open_Retry.ogg', objectName: 'Open Retry' }),
        ]),
      );
    fireEvent.click(screen.getByRole('tab', { name: '开放曲库' }));
    fireEvent.click(await screen.findByRole('button', { name: '重试开放曲库搜索' }));
    expect(await screen.findByText('Open Retry')).toBeInTheDocument();
    expect(commonsConfigs()).toHaveLength(2);
    expect(pluginCalls).toHaveLength(1);
    expect(directConfigs()).toHaveLength(directCountBefore);

    fireEvent.click(screen.getByRole('tab', { name: '自定义' }));
    expect(screen.getByText('Night Plugin')).toBeInTheDocument();
    expect(screen.queryByText('Open Retry')).not.toBeInTheDocument();
    expect(pluginCalls).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: '全部' }));
    expect(screen.getByText('Night Plugin')).toBeInTheDocument();
    expect(screen.getByText('Open Retry')).toBeInTheDocument();
    expect(commonsConfigs()).toHaveLength(2);
    expect(pluginCalls).toHaveLength(1);
    expect(directConfigs()).toHaveLength(directCountBefore);
  });

  it('single-filter commons submit skips other sources and switching to an unqueried source triggers it', async () => {
    pluginResponder = async () => [PLUGIN_TRACK];
    render(<SearchOverlay {...makeOverlayProps()} />);

    fireEvent.click(screen.getByRole('tab', { name: '开放曲库' }));
    submitSearch('night');
    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    expect(pluginCalls).toHaveLength(0);
    expect(directConfigs()).toHaveLength(0);
    expect(commonsConfigs()).toHaveLength(1);
    expect(screen.queryByText('Night Local')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '自定义' }));
    expect(await screen.findByText('Night Plugin')).toBeInTheDocument();
    expect(pluginCalls).toHaveLength(1);
    expect(pluginCalls[0]).toMatchObject({ query: 'night', type: 'music', scope: 'all' });
    expect(directConfigs()).toHaveLength(0);
    expect(screen.queryByText('Open Night')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '开放曲库' }));
    expect(screen.getByText('Open Night')).toBeInTheDocument();
    expect(commonsConfigs()).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: '全部' }));
    await waitFor(() => expect(directConfigs().length).toBeGreaterThan(0));
    expect(pluginCalls).toHaveLength(1);
    expect(commonsConfigs()).toHaveLength(1);
    expect(screen.getByText('Open Night')).toBeInTheDocument();
    expect(screen.getByText('Night Plugin')).toBeInTheDocument();
  });

  it('never sends keywords externally for the local filter or local source scope', async () => {
    const localView = render(<SearchOverlay {...makeOverlayProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: '本地' }));
    submitSearch('night');
    expect(await screen.findByText('Night Local')).toBeInTheDocument();
    expect(capturedConfigs).toHaveLength(0);
    expect(pluginCalls).toHaveLength(0);
    localView.unmount();

    const localScopeView = render(
      <SearchOverlay {...makeOverlayProps({ sourceScope: 'local' })} />,
    );
    const input = screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' });
    fireEvent.change(input, { target: { value: 'night' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('Night Local')).toBeInTheDocument();
    expect(capturedConfigs).toHaveLength(0);
    expect(pluginCalls).toHaveLength(0);
    const openTab = screen.getByRole('tab', { name: '开放曲库' });
    expect(openTab).toBeDisabled();
    fireEvent.click(openTab);
    expect(capturedConfigs).toHaveLength(0);
    expect(pluginCalls).toHaveLength(0);
    localScopeView.unmount();
  });

  it('isolates specified platform and plugin source scopes', async () => {
    const qqView = render(<SearchOverlay {...makeOverlayProps({ sourceScope: 'qq' })} />);
    submitSearch('night');
    await waitFor(() => expect(capturedConfigs.length).toBeGreaterThan(0));
    expect(pluginCalls).toHaveLength(0);
    expect(commonsConfigs()).toHaveLength(0);
    expect(capturedConfigs.every((config) => config.url.includes('qq.com'))).toBe(true);
    expect(screen.queryByText('Night Local')).not.toBeInTheDocument();
    expect(screen.queryByTestId('commons-results-section')).not.toBeInTheDocument();
    qqView.unmount();

    capturedConfigs = [];
    pluginCalls = [];
    pluginResponder = async () => [PLUGIN_TRACK];
    const pluginView = render(
      <SearchOverlay {...makeOverlayProps({ sourceScope: 'my-plugin' })} />,
    );
    submitSearch('night');
    expect(await screen.findByText('Night Plugin')).toBeInTheDocument();
    expect(pluginCalls).toEqual([{ query: 'night', type: 'music', scope: 'my-plugin' }]);
    expect(capturedConfigs).toHaveLength(0);
    expect(screen.queryByText('Night Local')).not.toBeInTheDocument();
    expect(screen.queryByTestId('commons-results-section')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '开放曲库' })).toBeDisabled();
    pluginView.unmount();
  });

  it('clears old results on account switch/logout/source-scope change and ignores stale responses', async () => {
    const accountsA = {
      netease: {
        platform: 'netease' as const,
        uid: 'account-a',
        nickname: 'Account A',
        loginMethod: 'cookie' as const,
        connectedAt: 1,
        visible: true,
        cookie: 'cookie-a',
        authStatus: 'authenticated' as const,
      },
    };
    const accountsB = {
      netease: {
        platform: 'netease' as const,
        uid: 'account-b',
        nickname: 'Account B',
        loginMethod: 'cookie' as const,
        connectedAt: 2,
        visible: true,
        cookie: 'cookie-b',
        authStatus: 'authenticated' as const,
      },
    };
    pluginResponder = async () => [PLUGIN_TRACK];
    const view = render(<SearchOverlay {...makeOverlayProps({ accounts: accountsA })} />);
    submitSearch('night');
    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    expect(await screen.findByText('Night Plugin')).toBeInTheDocument();

    view.rerender(<SearchOverlay {...makeOverlayProps({ accounts: accountsB })} />);
    expect(screen.queryByText('Open Night')).not.toBeInTheDocument();
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();
    expect(screen.queryByText('Night Local')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' })).toHaveValue('');

    let resolveLate!: (response: HttpResponse<unknown>) => void;
    commonsResponder = () =>
      new Promise<HttpResponse<unknown>>((resolve) => {
        resolveLate = resolve;
      });
    submitSearch('late');
    expect(screen.getByTestId('commons-search-loading')).toBeInTheDocument();
    view.rerender(<SearchOverlay {...makeOverlayProps({ accounts: accountsA })} />);
    expect(screen.queryByTestId('commons-search-loading')).not.toBeInTheDocument();
    await act(async () => {
      resolveLate(
        okResponse(
          commonsApiResponse([
            commonsPage({
              pageid: 9001,
              title: 'File:Stale_Account.ogg',
              objectName: 'Stale Account',
            }),
          ]),
        ),
      );
      await Promise.resolve();
    });
    expect(screen.queryByText('Stale Account')).not.toBeInTheDocument();

    pluginResponder = async () => [PLUGIN_TRACK];
    commonsResponder = () => okResponse(commonsApiResponse([commonsPage()]));
    submitSearch('night');
    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    view.rerender(<SearchOverlay {...makeOverlayProps({ accounts: {} })} />);
    expect(screen.queryByText('Open Night')).not.toBeInTheDocument();
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();

    submitSearch('night');
    expect(await screen.findByText('Open Night')).toBeInTheDocument();
    view.rerender(
      <SearchOverlay {...makeOverlayProps({ accounts: {}, sourceScope: 'local' })} />,
    );
    expect(screen.queryByText('Open Night')).not.toBeInTheDocument();
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' })).toHaveValue('');
    const configsBefore = capturedConfigs.length;
    const pluginCallsBefore = pluginCalls.length;
    submitSearch('night');
    expect(await screen.findByText('Night Local')).toBeInTheDocument();
    expect(capturedConfigs).toHaveLength(configsBefore);
    expect(pluginCalls).toHaveLength(pluginCallsBefore);
  });

  it('bounds slow plugin search with a deadline, cleans up timers and ignores late results', async () => {
    vi.useFakeTimers();
    let resolveSlowPlugin!: (tracks: Track[]) => void;
    pluginResponder = () =>
      new Promise<Track[]>((resolve) => {
        resolveSlowPlugin = resolve;
      });
    const view = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('Open Night')).toBeInTheDocument();
    expect(screen.getByText('正在检索在线音源…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消搜索' })).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_SOURCE_DEADLINE_MS);
    });
    expect(screen.queryByText('正在检索在线音源…')).not.toBeInTheDocument();
    expect(screen.getByText(/插件音源搜索超时/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '取消搜索' })).not.toBeInTheDocument();
    await act(async () => {
      resolveSlowPlugin([PLUGIN_TRACK]);
      await Promise.resolve();
    });
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();
    view.unmount();

    // Manual cancellation clears the deadline timer; advancing past it must not produce a timeout error.
    let resolveCancelledPlugin!: (tracks: Track[]) => void;
    pluginResponder = () =>
      new Promise<Track[]>((resolve) => {
        resolveCancelledPlugin = resolve;
      });
    const cancelView = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('button', { name: '取消搜索' }));
    expect(screen.queryByRole('button', { name: '取消搜索' })).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_SOURCE_DEADLINE_MS + 100);
    });
    expect(screen.queryByText(/插件音源搜索超时/)).not.toBeInTheDocument();
    await act(async () => {
      resolveCancelledPlugin([PLUGIN_TRACK]);
      await Promise.resolve();
    });
    expect(screen.queryByText('Night Plugin')).not.toBeInTheDocument();
    cancelView.unmount();
  });

  it('retains a fast platform and custom result when another platform hangs', async () => {
    vi.useFakeTimers();
    httpOverride = config => {
      if (config.url.includes('mobilecdn.kugou.com')) {
        return okResponse({ data: { info: [{ hash: 'aaaa', filename: 'Singer - Fast Result' }] } });
      }
      if (config.url === COMMONS_API_ENDPOINT) return okResponse(commonsApiResponse([]));
      return new Promise<HttpResponse<unknown>>(() => {});
    };
    pluginResponder = async () => [PLUGIN_TRACK];
    const view = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText(/Fast Result/)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_SOURCE_DEADLINE_MS); });
    expect(screen.getByText(/Fast Result/)).toBeInTheDocument();
    expect(screen.getByText('Night Plugin')).toBeInTheDocument();
    view.unmount();
  });

  it('bounds slow platform search with a deadline and stops loading', async () => {
    vi.useFakeTimers();
    httpOverride = (config) => {
      if (config.url === COMMONS_API_ENDPOINT) {
        commonsCallCount += 1;
        return commonsResponder(config, commonsCallCount);
      }
      return new Promise<HttpResponse<unknown>>(() => {});
    };
    pluginResponder = async () => [];
    const view = render(<SearchOverlay {...makeOverlayProps()} />);
    submitSearch('night');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('Open Night')).toBeInTheDocument();
    expect(screen.getByText('正在检索在线音源…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消搜索' })).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_SOURCE_DEADLINE_MS);
    });
    expect(screen.queryByText('正在检索在线音源…')).not.toBeInTheDocument();
    expect(screen.getByText(/平台音源搜索超时/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '取消搜索' })).not.toBeInTheDocument();
    view.unmount();
  });
});
