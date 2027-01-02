import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { PlatformConnectPane } from '../components/drawers/PlatformConnectPane';
import { PluginsTab, mergePlugins } from '../components/drawers/PluginsTab';
import * as platformServices from '../services/platforms';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import * as playlistSync from '../plugins/playlistSync';
import { PluginManager } from '../plugins/pluginManager';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import {
  getCanvasCalls,
  getCanvasPixel,
  getCanvasSurface,
} from '../test/canvas2dStub';
import type { AlbumCard, PluginMeta, Track } from '../types/music';

function resetStores() {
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

describe('Task 6: FullScreenStage, PluginSyncModal, SearchOverlay & QueueDrawer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'seek').mockResolvedValue(undefined);
    resetStores();
  });

  it('renders Fig-3 Vinyl turntable stage, toggles Fig-4 album tracklist on cover tap, pauses on vinyl tap, expands bottom dock on blank tap, and switches to multi-line lyrics', () => {
    const track = DEMO_ALBUMS[0].tracks[0];
    act(() => {
      usePlayerStore.setState({
        currentTrack: track,
        currentCardId: DEMO_ALBUMS[0].id,
        queue: DEMO_ALBUMS[0].tracks,
        queueIndex: 0,
        isPlaying: true,
        currentTime: 2.5,
        duration: 192,
        lyricsOpen: true,
        vinylMode: true,
      });
    });

    render(<App />);

    const dialog = screen.getByRole('dialog', { name: '黑胶沉浸播放器' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByTestId('fluid-ripple-backdrop')).toBeInTheDocument();
    expect(screen.getByTestId('stage-minimal-timeline')).toBeInTheDocument();

    // Tapping right translucent vinyl toggles play/pause
    fireEvent.click(screen.getByTestId('acrylic-vinyl-platter'));
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    fireEvent.click(screen.getByTestId('acrylic-vinyl-platter'));
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // Tapping left cover flips into Fig-4 translucent album tracklist
    fireEvent.click(screen.getByTestId('vinyl-left-cover'));
    expect(screen.getByTestId('vinyl-sleeve-tracklist')).toBeInTheDocument();
    expect(screen.getByTestId('vinyl-sleeve-tracklist')).toHaveTextContent(
      DEMO_ALBUMS[0].tracks[1].title,
    );

    // Tapping empty stage background expands bottom minimal timeline into Fig-2 transport capsule
    fireEvent.click(dialog);
    expect(screen.getByTestId('stage-expanded-dock')).toBeInTheDocument();

    // Clicking multi-line lyrics toggle reveals SpatialLyricsList where tapping a line seeks
    fireEvent.click(screen.getByRole('button', { name: '切换多行歌词' }));
    const activeLine = screen.getByRole('button', {
      name: /窗外的余光慢慢停在桌面/,
    });
    expect(activeLine).toHaveAttribute('data-active', 'true');

    const thirdLine = screen.getByRole('button', {
      name: /唱针轻落，时间放慢了节拍/,
    });
    fireEvent.click(thirdLine);
    expect(audioEngine.seek).toHaveBeenCalledWith(5);
    expect(usePlayerStore.getState().currentTime).toBe(5);
  });

  it('Album Wall background click opens Fig-2 AlbumDetailView with water ripple backdrop, playing enters Fig-3 with Wall/Home shortcuts', () => {
    render(<App />);

    // Enter Album Wall
    fireEvent.click(screen.getByRole('button', { name: /专辑墙/ }));
    expect(screen.getByTestId('album-wall-view')).toBeInTheDocument();

    // Click a background album tile -> enters Fig-2 AlbumDetailView (does NOT stay on wall)
    const wallTile = screen.getAllByRole('button', {
      name: `播放 ${DEMO_ALBUMS[1].title}`,
    })[0];
    fireEvent.click(wallTile);

    const detail = screen.getByTestId('album-detail-view');
    expect(detail).toBeInTheDocument();
    expect(detail).toHaveTextContent(DEMO_ALBUMS[1].title);
    // The backdrop layer carries the solid base color so it fades via GPU opacity without flashing.
    const detailBackdrop = detail.querySelector('[data-backdrop-style]') as HTMLElement;
    expect(getComputedStyle(detailBackdrop).backgroundColor).toMatch(/^rgb\(/);

    // Click Play inside Fig-2 -> directly opens Fig-3 Vinyl Turntable Player with Wall & Home shortcuts
    fireEvent.click(screen.getByTestId('album-detail-play-btn'));
    expect(usePlayerStore.getState().lyricsOpen).toBe(true);
    expect(usePlayerStore.getState().currentCardId).toBe(DEMO_ALBUMS[1].id);
    const stageBackdrop = screen.getByTestId('vinyl-fullscreen-stage').querySelector('[data-backdrop-style]') as HTMLElement;
    expect(getComputedStyle(stageBackdrop).backgroundColor).toMatch(/^rgb\(/);
    expect(screen.getByRole('button', { name: '快捷前往专辑墙' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '快捷返回主页' })).toBeInTheDocument();

    // Clicking Home shortcut jumps cleanly back to main CoverFlow stage
    fireEvent.click(screen.getByRole('button', { name: '快捷返回主页' }));
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    expect(useLibraryStore.getState().wallView).toBe(false);
    expect(screen.queryByTestId('album-detail-view')).not.toBeInTheDocument();
  });

  it('keeps the originating sleeve until the visible song image loads and finishes fading', async () => {
    const album = DEMO_ALBUMS[1];
    const song = { ...album.tracks[0], artwork: 'https://example.com/slow.jpg' };
    useLibraryStore.setState({ albums: [{ ...album, tracks: [song] }], wallView: true });
    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: '播放 ' + album.title })[0]);
    fireEvent.click(screen.getByTestId('album-track-scroll').querySelector('button')!);
    const sleeve = screen.getByTestId('vinyl-left-cover');
    const [incoming, origin] = sleeve.querySelectorAll('img');
    expect(origin).toHaveAttribute('src', album.artwork);
    expect(origin).not.toHaveClass('sleeve-handoff');
    let land!: () => void;
    const finished = new Promise<void>(resolve => { land = resolve; });
    Object.defineProperty(screen.getByTestId('vinyl-turntable-center'), 'getAnimations', {
      value: () => [{ finished }],
    });
    Object.defineProperty(incoming, 'naturalWidth', { value: 600 });
    await act(async () => { fireEvent.load(incoming); });
    expect(origin).not.toHaveClass('sleeve-handoff');
    await act(async () => land());
    expect(origin).toHaveClass('sleeve-handoff');
    fireEvent.animationEnd(origin);
    expect(origin.isConnected).toBe(false);
    expect(incoming.isConnected).toBe(true);
  });

  it('syncs a pasted NetEase/QQ/KuGou playlist share link into useLibraryStore.playlists', async () => {
    const syncedCard: AlbumCard = {
      id: 'playlist-netease-987654321',
      title: '深夜黑胶精选',
      subtitle: '2 首',
      artwork: '',
      dominantColor: '#C8324B',
      colorBucket: 'crimson',
      platform: 'netease',
      kind: 'playlist',
      sourceUrl: 'https://music.163.com/playlist?id=987654321',
      syncedAt: Date.now(),
      tracks: [
        {
          id: 'netease:1001',
          title: '午夜星河',
          artist: '林间电台',
          album: '深夜黑胶精选',
          artwork: '',
          duration: 215,
          platform: 'netease',
        },
        {
          id: 'netease:1002',
          title: '玻璃雨声',
          artist: 'Sora',
          album: '深夜黑胶精选',
          artwork: '',
          duration: 198,
          platform: 'netease',
        },
      ],
    };

    const syncSpy = vi
      .spyOn(playlistSync, 'syncExternalPlaylist')
      .mockResolvedValue(syncedCard);

    act(() => {
      useLibraryStore.setState({ pluginModalOpen: true });
    });

    render(<App />);

    expect(screen.getByRole('dialog', { name: '音源与歌单同步' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '歌单同步' }));

    const input = screen.getByPlaceholderText(/网易云/);
    fireEvent.change(input, {
      target: {
        value: '分享歌单《深夜黑胶精选》 https://music.163.com/playlist?id=987654321',
      },
    });

    // Live platform detection badge should recognize NetEase immediately
    expect(screen.getByTestId('detected-platform-badge')).toHaveTextContent('网易云音乐');

    fireEvent.click(screen.getByRole('button', { name: '同步到 3D 歌单架' }));

    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledTimes(1);
    });
    expect(useLibraryStore.getState().playlists).toHaveLength(1);
    expect(useLibraryStore.getState().playlists[0].id).toBe(syncedCard.id);
    expect(useLibraryStore.getState().activeTab).toBe('playlists');
  });

  it('searches local and mocked plugin results and bookmarks a result onto the shelf', async () => {
    const remoteTrack: Track = {
      id: 'qq:songmid-99',
      title: '霓虹潮汐',
      artist: 'City Drift',
      album: '湾岸电台',
      artwork: '',
      duration: 224,
      platform: 'qq',
      quality: 'super',
    };

    const searchSpy = vi
      .spyOn(PluginManager.prototype, 'searchAll')
      .mockResolvedValue([remoteTrack]);

    act(() => {
      useLibraryStore.setState({ searchOpen: true });
    });

    render(<App />);

    const input = screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' });
    fireEvent.change(input, { target: { value: '霓虹' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('霓虹', 'music', 'all', 1, expect.any(Function));
    });

    // Both local demo match ("失焦霓虹") and remote plugin match ("霓虹潮汐") appear
    expect(await screen.findByText('霓虹潮汐')).toBeInTheDocument();
    expect(screen.getByText('失焦霓虹')).toBeInTheDocument();

    const bookmarkBtn = screen.getByRole('button', { name: '收藏 霓虹潮汐 到书架' });
    fireEvent.click(bookmarkBtn);

    const liked = useLibraryStore.getState().playlists.find((p) => p.id === 'liked-collection');
    expect(liked).toBeDefined();
    expect(liked?.tracks.some((t) => t.id === remoteTrack.id)).toBe(true);
  });

  it('opens QueueDrawer showing synced playlist tracks and resync trigger, and closes topmost overlay on Escape', () => {
    const syncedPlaylist: AlbumCard = {
      id: 'playlist-qq-55555',
      title: '晴朗公路',
      subtitle: '1 首',
      artwork: '',
      dominantColor: '#16A36E',
      colorBucket: 'emerald',
      platform: 'qq',
      kind: 'playlist',
      sourceUrl: 'https://y.qq.com/n/ryqq/playlist/55555',
      syncedAt: Date.now(),
      tracks: [
        {
          id: 'qq:track-1',
          title: '海边微风',
          artist: 'Coastal',
          album: '晴朗公路',
          artwork: '',
          duration: 190,
          platform: 'qq',
        },
      ],
    };

    act(() => {
      useLibraryStore.setState({
        playlists: [syncedPlaylist],
        activeTab: 'playlists',
        activeIndex: 0,
        queueOpen: true,
      });
      usePlayerStore.setState({
        lyricsOpen: true,
        currentCardId: syncedPlaylist.id,
        currentTrack: syncedPlaylist.tracks[0],
        queue: syncedPlaylist.tracks,
        queueIndex: 0,
      });
    });

    render(<App />);

    expect(screen.getByRole('dialog', { name: '播放队列' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新同步' })).toBeInTheDocument();

    // First Escape closes QueueDrawer while keeping FullScreenStage open
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().queueOpen).toBe(false);
    expect(usePlayerStore.getState().lyricsOpen).toBe(true);

    // Second Escape closes FullScreenStage
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
  });

  it('playing from SearchOverlay clears currentCardId so QueueDrawer does not show stale resync', async () => {
    const syncedPlaylist: AlbumCard = {
      id: 'playlist-netease-old',
      title: '旧同步歌单',
      subtitle: '1 首',
      artwork: '',
      dominantColor: '#C8324B',
      colorBucket: 'crimson',
      platform: 'netease',
      kind: 'playlist',
      sourceUrl: 'https://music.163.com/playlist?id=111222',
      syncedAt: Date.now(),
      tracks: [
        {
          id: 'netease:old-1',
          title: '旧曲目',
          artist: 'Old',
          album: '旧同步歌单',
          artwork: '',
          duration: 180,
          platform: 'netease',
        },
      ],
    };

    const searchTrack: Track = {
      id: 'local:search-hit',
      title: '晴空搜索命中',
      artist: 'Fresh',
      album: '新专辑',
      artwork: '',
      duration: 200,
      platform: 'local',
      url: 'https://example.com/fresh.mp3',
    };

    vi.spyOn(PluginManager.prototype, 'searchAll').mockResolvedValue([searchTrack]);

    act(() => {
      useLibraryStore.setState({
        playlists: [syncedPlaylist],
        activeTab: 'playlists',
        activeIndex: 0,
        searchOpen: true,
      });
      usePlayerStore.setState({
        currentCardId: syncedPlaylist.id,
        currentTrack: syncedPlaylist.tracks[0],
        queue: syncedPlaylist.tracks,
        queueIndex: 0,
      });
    });

    render(<App />);

    const input = screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' });
    fireEvent.change(input, { target: { value: '晴空' } });
    fireEvent.submit(input.closest('form')!);

    const hitBtn = await screen.findByText('晴空搜索命中');
    fireEvent.click(hitBtn);

    expect(usePlayerStore.getState().currentCardId).toBeNull();
    expect(usePlayerStore.getState().currentTrack?.id).toBe(searchTrack.id);

    act(() => {
      useLibraryStore.setState({ queueOpen: true });
    });

    const queueDialog = screen.getByRole('dialog', { name: '播放队列' });
    expect(queueDialog).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新同步' })).not.toBeInTheDocument();
    expect(queueDialog).not.toHaveTextContent('旧同步歌单');
  });

  it('clearing SearchOverlay input cancels an in-flight searchAll response', async () => {
    let resolveSearch!: (tracks: Track[]) => void;
    vi.spyOn(PluginManager.prototype, 'searchAll').mockImplementation(
      () =>
        new Promise<Track[]>((resolve) => {
          resolveSearch = resolve;
        }),
    );

    act(() => {
      useLibraryStore.setState({ searchOpen: true });
    });

    render(<App />);

    const input = screen.getByRole('searchbox', { name: '搜索歌曲、歌手或专辑' });
    fireEvent.change(input, { target: { value: '晚风' } });
    fireEvent.submit(input.closest('form')!);

    // Clear input before searchAll resolves
    fireEvent.change(input, { target: { value: '' } });

    await act(async () => {
      resolveSearch([
        {
          id: 'qq:late-1',
          title: '过期结果曲目',
          artist: 'Late',
          album: '晚风',
          artwork: '',
          duration: 180,
          platform: 'qq',
        },
      ]);
    });

    expect(screen.queryByText('过期结果曲目')).not.toBeInTheDocument();
  });

  it('resyncing a non-first playlist from PluginSyncModal updates active queue and preserves position', async () => {
    const firstPlaylist: AlbumCard = {
      id: 'playlist-first',
      title: '置顶歌单',
      subtitle: '1 首',
      artwork: '',
      dominantColor: '#0E78A8',
      colorBucket: 'ocean',
      platform: 'netease',
      kind: 'playlist',
      sourceUrl: 'https://music.163.com/playlist?id=10001',
      syncedAt: Date.now() - 60000,
      tracks: [
        {
          id: 'netease:first-1',
          title: '第一首',
          artist: 'A',
          album: '置顶歌单',
          artwork: '',
          duration: 180,
          platform: 'netease',
        },
      ],
    };

    const secondPlaylist: AlbumCard = {
      id: 'playlist-second',
      title: '夜跑歌单',
      subtitle: '1 首',
      artwork: '',
      dominantColor: '#16A36E',
      colorBucket: 'emerald',
      platform: 'qq',
      kind: 'playlist',
      sourceUrl: 'https://y.qq.com/n/ryqq/playlist/20002',
      syncedAt: Date.now() - 60000,
      tracks: [
        {
          id: 'qq:run-1',
          title: '起跑线',
          artist: 'Runner',
          album: '夜跑歌单',
          artwork: '',
          duration: 190,
          platform: 'qq',
        },
      ],
    };

    const refreshedSecond: AlbumCard = {
      ...secondPlaylist,
      subtitle: '2 首',
      syncedAt: Date.now(),
      tracks: [
        ...secondPlaylist.tracks,
        {
          id: 'qq:run-2',
          title: '冲刺节奏',
          artist: 'Runner',
          album: '夜跑歌单',
          artwork: '',
          duration: 205,
          platform: 'qq',
        },
      ],
    };

    const resyncSpy = vi
      .spyOn(playlistSync, 'resyncPlaylist')
      .mockResolvedValue(refreshedSecond);
    const syncSpy = vi
      .spyOn(playlistSync, 'syncExternalPlaylist')
      .mockResolvedValue(refreshedSecond);

    act(() => {
      useLibraryStore.setState({
        playlists: [firstPlaylist, secondPlaylist],
        activeTab: 'playlists',
        activeIndex: 1,
        pluginModalOpen: true,
      });
      usePlayerStore.setState({
        currentCardId: secondPlaylist.id,
        currentTrack: secondPlaylist.tracks[0],
        queue: secondPlaylist.tracks,
        queueIndex: 0,
      });
    });

    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: '歌单同步' }));

    // Resync the second playlist -> refreshes active queue without jumping activeIndex to 0
    const resyncButtons = screen.getAllByRole('button', { name: '重新同步' });
    fireEvent.click(resyncButtons[1]);

    await waitFor(() => {
      expect(resyncSpy).toHaveBeenCalledTimes(1);
    });
    expect(usePlayerStore.getState().queue).toHaveLength(2);
    expect(useLibraryStore.getState().activeIndex).toBe(1);

    // Syncing an existing non-first playlist directly focuses its actual index (1), not 0
    act(() => {
      useLibraryStore.setState({ activeIndex: 0 });
    });
    const input = screen.getByPlaceholderText(/网易云/);
    fireEvent.change(input, { target: { value: secondPlaylist.sourceUrl! } });
    fireEvent.click(screen.getByRole('button', { name: '同步到 3D 歌单架' }));

    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledTimes(1);
    });
    expect(useLibraryStore.getState().activeIndex).toBe(1);
  });

  it('mergePlugins preserves enabled state and saved userVariables, and PluginsTab masks secret inputs', () => {
    const existing: PluginMeta[] = [
      {
        id: 'plug-1',
        name: 'MySource',
        version: '1.0.0',
        platform: 'MySource',
        enabled: false,
        code: 'module.exports = { platform: "MySource", version: "1.0.0" };',
        userVariablesSpec: [
          { key: 'userCookie', name: '账号 Cookie' },
          { key: 'apiToken', name: 'API Token' },
          { key: 'region', name: '地区' },
        ],
        userVariables: { userCookie: 'secret-cookie', apiToken: 'tok-1' },
        addedAt: 100,
      },
    ];
    const incoming: PluginMeta[] = [
      {
        id: 'plug-1',
        name: 'MySource',
        version: '2.0.0',
        platform: 'MySource',
        enabled: true,
        code: 'module.exports = { platform: "MySource", version: "2.0.0" };',
        userVariablesSpec: existing[0].userVariablesSpec,
        userVariables: { region: 'cn' },
        addedAt: 200,
      },
    ];

    const merged = mergePlugins(existing, incoming);
    expect(merged).toHaveLength(1);
    expect(merged[0].version).toBe('2.0.0');
    expect(merged[0].enabled).toBe(false);
    expect(merged[0].userVariables).toEqual({
      region: 'cn',
      userCookie: 'secret-cookie',
      apiToken: 'tok-1',
    });

    render(
      <PluginsTab
        plugins={merged}
        sourceScope="all"
        onSetSourceScope={vi.fn()}
        onSetPlugins={vi.fn()}
        onStatusMessage={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '参数' }));
    const cookieInput = screen.getByLabelText('账号 Cookie');
    const tokenInput = screen.getByLabelText('API Token');
    const regionInput = screen.getByLabelText('地区');

    expect(cookieInput).toHaveAttribute('type', 'password');
    expect(cookieInput).toHaveAttribute('autocomplete', 'off');
    expect(tokenInput).toHaveAttribute('type', 'password');
    expect(tokenInput).toHaveAttribute('autocomplete', 'off');
    expect(regionInput).toHaveAttribute('type', 'text');
  });

  it('PlatformConnectPane keeps QR polling uninterrupted across frequent parent callback changes and polls on window focus', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(platformServices, 'createPlatformQr').mockResolvedValue({
        platform: 'netease',
        token: 'qr-tok-stable',
        qrImageDataUrl: 'data:image/png;base64,AAAA',
      });
      const pollSpy = vi
        .spyOn(platformServices, 'pollPlatformQr')
        .mockResolvedValue({ status: 'waiting', message: '等待扫码...' });

      const { rerender } = render(
        <PlatformConnectPane
          platform="netease"
          account={undefined}
          isActiveScope={false}
          onAccountConnected={() => {}}
          onAccountSynced={() => {}}
          onAccountLogout={() => {}}
          onSelectScope={() => {}}
          onStatusMessage={() => {}}
        />,
      );

      // Switch to QR mode first (default mode is passwordless direct web login)
      fireEvent.click(screen.getByRole('button', { name: '扫码登录' }));

      // Flush QR generation promise
      await act(async () => {
        await Promise.resolve();
      });

      // Simulate App re-rendering every 250ms during audio playback with fresh inline callbacks
      for (let i = 0; i < 10; i += 1) {
        rerender(
          <PlatformConnectPane
            platform="netease"
            account={undefined}
            isActiveScope={false}
            onAccountConnected={() => {}}
            onAccountSynced={() => {}}
            onAccountLogout={() => {}}
            onSelectScope={() => {}}
            onStatusMessage={() => {}}
          />,
        );
        await act(async () => {
          vi.advanceTimersByTime(250);
          await Promise.resolve();
        });
      }

      // 2500ms elapsed -> interval (2200ms) MUST have fired without being reset by parent re-renders
      expect(pollSpy).toHaveBeenCalledTimes(1);

      // Returning from NetEase App triggers window focus -> immediate extra poll
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        await Promise.resolve();
      });
      expect(pollSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Album Wall center artwork opens in-place frosted tracklist without leaving wall or toggling pause, and tapping blank area returns to cover', () => {
    const track = DEMO_ALBUMS[0].tracks[0];
    act(() => {
      usePlayerStore.setState({
        currentTrack: track,
        currentCardId: DEMO_ALBUMS[0].id,
        queue: DEMO_ALBUMS[0].tracks,
        queueIndex: 0,
        isPlaying: true,
        lyricsOpen: false,
      });
      useLibraryStore.setState({ wallView: true });
    });

    render(<App />);
    const centerArtworkBtn = screen.getByTestId('album-wall-center-artwork-btn');
    fireEvent.click(centerArtworkBtn);

    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    expect(useLibraryStore.getState().wallView).toBe(true);
    expect(screen.getByTestId('album-wall-view')).toBeInTheDocument();
    expect(screen.getByTestId('album-wall-center-tracklist')).toBeInTheDocument();
    expect(screen.getByTestId('album-wall-center-tracklist')).toHaveTextContent(
      DEMO_ALBUMS[0].tracks[1].title,
    );

    // Tapping empty space around tracklist returns to cover card while keeping wall open
    fireEvent.click(screen.getByTestId('album-wall-tracklist-backdrop'));
    expect(screen.queryByTestId('album-wall-center-tracklist')).not.toBeInTheDocument();
    expect(screen.getByTestId('album-wall-center-card')).toBeInTheDocument();
    expect(useLibraryStore.getState().wallView).toBe(true);

    // Escape closes in-place tracklist before exiting wall
    fireEvent.click(screen.getByTestId('album-wall-center-artwork-btn'));
    expect(screen.getByTestId('album-wall-center-tracklist')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('album-wall-center-tracklist')).not.toBeInTheDocument();
    expect(useLibraryStore.getState().wallView).toBe(true);
  });

  it('FullScreenStage merges audio settings into bottom-left HQ and puts backdrop, walnut disc theme, and disc mode in animated bottom-right submenu', () => {
    const track = DEMO_ALBUMS[0].tracks[0];
    act(() => {
      usePlayerStore.setState({
        currentTrack: track,
        currentCardId: DEMO_ALBUMS[0].id,
        queue: DEMO_ALBUMS[0].tracks,
        queueIndex: 0,
        isPlaying: true,
        lyricsOpen: true,
        stageBackdropStyle: 'ambient',
        stagePlayerTheme: 'classic',
        vinylMode: true,
      });
    });

    render(<App />);
    expect(screen.getByTestId('fluid-ripple-backdrop')).toHaveAttribute(
      'data-backdrop-style',
      'ambient',
    );
    expect(screen.getByTestId('vinyl-turntable-center')).toHaveAttribute(
      'data-player-theme',
      'classic',
    );
    expect(screen.getByTestId('acrylic-vinyl-platter')).toHaveAttribute(
      'data-disc-material',
      'vinyl',
    );
    expect(screen.queryByTestId('stage-backdrop-toggle')).not.toBeInTheDocument();

    // Submenu starts mounted with data-state="closed" so it collapses back into the button on close
    const menu = screen.getByTestId('stage-appearance-menu');
    expect(menu).toHaveAttribute('data-state', 'closed');

    // Bottom-right appearance submenu controls backdrop, walnut disc theme, and vinyl/cover mode
    fireEvent.click(screen.getByTestId('stage-appearance-menu-btn'));
    expect(menu).toHaveAttribute('data-state', 'open');

    fireEvent.click(screen.getByRole('button', { name: '专辑水波纹' }));
    expect(usePlayerStore.getState().stageBackdropStyle).toBe('ripple');
    expect(screen.getByTestId('fluid-ripple-backdrop')).toHaveAttribute(
      'data-backdrop-style',
      'ripple',
    );
    expect(screen.getByTestId('water-ripple-canvas')).toBeInTheDocument();
    expect(screen.queryAllByTestId('water-ripple-ring')).toHaveLength(0);
    const rippleCanvas = screen.getByTestId('water-ripple-canvas') as HTMLCanvasElement;
    expect(getCanvasSurface(rippleCanvas)).toBeDefined();
    expect(getCanvasCalls(rippleCanvas, 'createImageData')).toHaveLength(1);
    expect(getCanvasCalls(rippleCanvas, 'putImageData').length).toBeGreaterThanOrEqual(1);
    expect(getCanvasPixel(rippleCanvas, 120, 67)[3]).toBe(255);

    for (const [name, id] of [['流动轻纱', 'veil'], ['柔光绸缎', 'satin'], ['液态丝绸', 'silk']]) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(usePlayerStore.getState().stageBackdropStyle).toBe(id);
      expect(localStorage.getItem('sharkwave:stageBackdropStyle')).toBe(JSON.stringify(id));
    }
    fireEvent.click(screen.getByRole('button', { name: '专辑水波纹' }));

    fireEvent.click(screen.getByRole('button', { name: '胡桃木唱机' }));
    expect(usePlayerStore.getState().stagePlayerTheme).toBe('walnut');
    expect(screen.getByTestId('vinyl-turntable-center')).toHaveAttribute(
      'data-player-theme',
      'walnut',
    );
    expect(screen.getByTestId('acrylic-vinyl-platter')).toHaveAttribute(
      'data-disc-material',
      'walnut',
    );
    expect(screen.getByTestId('vinyl-fullscreen-stage')).toHaveAttribute(
      'data-stage-theme',
      'walnut',
    );

    // Disc retracts/fades cleanly while staying mounted for smooth reverse animation
    fireEvent.click(screen.getByRole('button', { name: '纯专辑封面' }));
    expect(usePlayerStore.getState().vinylMode).toBe(false);
    expect(screen.getByTestId('vinyl-turntable-center')).toHaveAttribute(
      'data-vinyl-mode',
      'false',
    );
    expect(screen.getByTestId('acrylic-vinyl-platter')).toHaveAttribute(
      'data-visible',
      'false',
    );
    expect(screen.getByTestId('acrylic-vinyl-platter')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: '黑胶唱片' }));
    expect(usePlayerStore.getState().vinylMode).toBe(true);
    expect(screen.getByTestId('acrylic-vinyl-platter')).toHaveAttribute(
      'data-visible',
      'true',
    );

    // Escape closes the submenu first (data-state="closed") while keeping FullScreenStage open
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('stage-appearance-menu')).toHaveAttribute('data-state', 'closed');
    expect(usePlayerStore.getState().lyricsOpen).toBe(true);

    // Bottom-left HQ button opens unified AudioSettingsModal
    fireEvent.click(screen.getByTestId('stage-audio-settings-btn'));
    expect(screen.getByTestId('audio-settings-modal')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Hi-Res/ }));
    expect(usePlayerStore.getState().quality).toBe('super');

    fireEvent.click(screen.getByRole('button', { name: '摇滚' }));
    expect(usePlayerStore.getState().audioEffects.eqPreset).toBe('rock');
    expect(usePlayerStore.getState().audioEffects.eqEnabled).toBe(true);

    fireEvent.click(screen.getByRole('switch', { name: '耳机空间音效' }));
    expect(usePlayerStore.getState().audioEffects.spatialAudio).toBe(true);

    fireEvent.change(screen.getByRole('slider', { name: '歌曲淡入淡出时长' }), {
      target: { value: '3.5' },
    });
    expect(usePlayerStore.getState().audioEffects.crossfadeSec).toBe(3.5);
    expect(screen.getByTestId('crossfade-readout')).toHaveTextContent('3.5 秒');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('audio-settings-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('stage-audio-fx-dot')).toBeInTheDocument();
  });

  it('clicking a CoverFlow card plays in place without auto-entering FullScreenStage', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().currentCardId).toBe(DEMO_ALBUMS[0].id);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
  });

  it('redesigned PluginsTab renders Fig-7 hero summary, colored monogram card, and Apple switch', () => {
    const mockPlugin: PluginMeta = {
      id: 'wyy-opt',
      name: 'wyy音乐源',
      version: '1.1.6-opt',
      platform: 'netease',
      enabled: true,
      code: 'module.exports = {};',
      addedAt: Date.now(),
    };
    const onSetPlugins = vi.fn();
    render(
      <PluginsTab
        plugins={[mockPlugin]}
        sourceScope="all"
        onSetSourceScope={vi.fn()}
        onSetPlugins={onSetPlugins}
        onStatusMessage={vi.fn()}
      />,
    );

    expect(screen.getByTestId('plugins-tab-v2')).toBeInTheDocument();
    expect(screen.getByText('个播放源在用')).toBeInTheDocument();
    expect(screen.getAllByText('wyy音乐源').length).toBeGreaterThanOrEqual(1);
    const toggle = screen.getByRole('switch', { name: '启用或停用 wyy音乐源' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    expect(onSetPlugins).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'wyy-opt', enabled: false }),
    ]);
  });

  it('hides the background stage until the standby portal closes', () => {
    act(() => {
      usePlayerStore.setState({ currentTrack: DEMO_ALBUMS[0].tracks[0], lyricsOpen: true, isPlaying: true });
    });
    render(<App />);
    const main = screen.getByRole('main');
    fireEvent.click(screen.getByTestId('stage-standby-btn'));
    expect(main).not.toBeVisible();
    expect(screen.getByTestId('lockscreen-player-block')).toBeVisible();
    fireEvent.click(screen.getByTestId('exit-standby-btn'));
    expect(main).toBeVisible();
    expect(usePlayerStore.getState().lyricsOpen).toBe(true);
  });

  it('uses a decorative spectrum on Palette and Explore and keeps the index for cover flow', () => {
    render(<App />);
    expect(screen.getByTestId('dock-index-readout')).toBeInTheDocument();

    for (const name of ['色盘', '探索']) {
      fireEvent.click(screen.getByRole('tab', { name }));
      expect(screen.queryByTestId('dock-index-readout')).not.toBeInTheDocument();
      expect(screen.getByTestId('spectrum-capsule')).toBeInTheDocument();
    }
    for (const name of ['歌单', '专辑']) {
      fireEvent.click(screen.getByRole('tab', { name }));
      expect(screen.queryByTestId('spectrum-capsule')).not.toBeInTheDocument();
      expect(screen.getByTestId('dock-index-readout')).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('tab', { name: '探索' }));
    fireEvent.click(screen.getByTestId('spectrum-capsule'));
    expect(screen.queryByTestId('audio-settings-modal')).not.toBeInTheDocument();
  });

  it('FullScreenStage bottom-left Heart button toggles favorite and invokes platform cloud sync', async () => {
    const neteaseTrack: Track = {
      id: 'netease:888999',
      title: '海屿你',
      artist: 'Sea',
      album: '蓝调时刻',
      artwork: '',
      duration: 210,
      platform: 'netease',
    };
    const syncFavSpy = vi
      .spyOn(platformServices, 'syncPlatformTrackFavorite')
      .mockResolvedValue({
        synced: true,
        liked: true,
        platformLabel: '网易云',
        playlistName: '我喜欢的音乐',
        reason: 'ok',
      });

    act(() => {
      usePlayerStore.setState({
        currentTrack: neteaseTrack,
        currentCardId: null,
        queue: [neteaseTrack],
        queueIndex: 0,
        isPlaying: true,
        lyricsOpen: true,
      });
    });

    render(<App />);
    const favBtn = screen.getByTestId('stage-favorite-btn');
    expect(favBtn).toHaveAttribute('aria-pressed', 'false');
    expect(favBtn).toHaveAttribute('aria-label', '收藏到我喜欢的音乐');

    fireEvent.click(favBtn);
    expect(favBtn).toHaveAttribute('aria-pressed', 'true');
    expect(favBtn).toHaveAttribute('aria-label', '取消收藏');
    await waitFor(() => {
      expect(syncFavSpy).toHaveBeenCalledWith(neteaseTrack, true, expect.anything());
    });
    expect(
      useLibraryStore
        .getState()
        .playlists.find((p) => p.id === 'liked-collection')
        ?.tracks.some((t) => t.id === neteaseTrack.id),
    ).toBe(true);

    // Clicking again unlikes locally and syncs unlike to cloud
    fireEvent.click(favBtn);
    expect(favBtn).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => {
      expect(syncFavSpy).toHaveBeenCalledWith(neteaseTrack, false, expect.anything());
    });
    expect(
      useLibraryStore
        .getState()
        .playlists.find((p) => p.id === 'liked-collection')
        ?.tracks.some((t) => t.id === neteaseTrack.id),
    ).toBe(false);
  });
});
