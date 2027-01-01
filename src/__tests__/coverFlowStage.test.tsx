import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { getOptimizedArtworkUrl } from '../lib/artworkUrl';
import {
  computeGravityVelocity,
  computeReleaseVelocity,
  createGravityCalibrator,
  planFlickLanding,
} from '../lib/coverFlowPhysics';
import { PluginManager } from '../plugins/pluginManager';
import type { ResolvedMediaSource } from '../plugins/pluginSandbox';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard } from '../types/music';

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
    gravitySwitchEnabled: false,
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

describe('CoverFlow Main Stage & Apple Liquid Glass HUD', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'seek').mockResolvedValue(undefined);
    resetStores();
  });

  it('uses a startup chart only in place of the demo deck, never over user albums', () => {
    const chart = { ...DEMO_ALBUMS[0], id: 'explore:netease:hot', platform: 'netease' };
    useLibraryStore.getState().setExploreCards([chart]);
    const visible = () => useLibraryStore.getState().getVisibleCards();
    expect(visible()[0].id).toBe('explore:single:' + chart.tracks[0].id);
    expect(useLibraryStore.getState().albums).toBe(DEMO_ALBUMS);
    const personal = { ...DEMO_ALBUMS[1], id: 'personal', platform: 'qq' };
    useLibraryStore.setState({ albums: [personal] });
    expect(visible().map(card => card.id)).toEqual(['personal']);
  });

  it('keeps the playing sleeve and its reflection in sync with the dock without changing the playlist', () => {
    const list: AlbumCard = { ...DEMO_ALBUMS[0], kind: 'playlist' };
    useLibraryStore.setState({ playlists: [list], activeTab: 'playlists' });
    const { container } = render(<App />);
    for (const next of DEMO_ALBUMS.slice(1, 3)) {
      const track = { ...next.tracks[0], artwork: next.artwork };
      act(() => usePlayerStore.setState({ currentTrack: track, currentCardId: list.id }));
      const dock = screen.getByTestId('dock-expand-trigger').querySelector('img');
      expect(dock?.getAttribute('src') === track.artwork).toBe(true);
      expect(Array.from(container.querySelectorAll('img')).filter(img =>
        img.getAttribute('src') === track.artwork).length).toBeGreaterThanOrEqual(3);
      expect(useLibraryStore.getState().playlists[0].artwork === list.artwork).toBe(true);
    }
  });

  it('clicking the centered 3D card starts and pauses playback in place without opening FullScreenStage', () => {
    render(<App />);

    const heroCardBtn = screen.getByTestId('coverflow-active-card');
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);

    fireEvent.click(heroCardBtn);

    const player = usePlayerStore.getState();
    expect(player.isPlaying).toBe(true);
    expect(player.lyricsOpen).toBe(false);
    expect(player.currentCardId).toBe(DEMO_ALBUMS[0].id);
    expect(player.currentTrack?.id).toBe(DEMO_ALBUMS[0].tracks[0].id);
    expect(audioEngine.loadAndPlay).toHaveBeenCalledTimes(1);

    // Clicking the active centered card again pauses in place
    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    expect(audioEngine.pause).toHaveBeenCalledTimes(1);
  });

  it('dock body expands full-screen lyrics while transport buttons toggle playback without opening lyrics', () => {
    render(<App />);

    // First start playback via the centered card (stays in CoverFlow)
    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);

    // Clicking Play/Pause inside the bottom Liquid Glass dock toggles play state WITHOUT opening lyrics
    const dock = screen.getByTestId('bottom-liquid-dock');
    expect(dock).toHaveClass('apple-liquid-dock');

    const dockPauseBtn = screen.getByRole('button', { name: '暂停' });
    expect(dock).toContainElement(dockPauseBtn);

    fireEvent.click(dockPauseBtn);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '播放' }));
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);

    // Clicking queue button also must NOT open lyrics
    fireEvent.click(screen.getByRole('button', { name: '打开播放队列' }));
    expect(useLibraryStore.getState().queueOpen).toBe(true);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);

    // Clicking the track info / body of the Liquid Glass dock expands full-screen lyrics
    fireEvent.click(screen.getByTestId('dock-expand-trigger'));
    expect(usePlayerStore.getState().lyricsOpen).toBe(true);
  });

  it('switching from 专辑 to 色盘 renders palette swatches, density dots, and filters cards accurately', () => {
    render(<App />);

    // Palette view should not be rendered on default 'albums' tab
    expect(screen.queryByTestId('palette-radio-view')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '色盘' }));
    expect(useLibraryStore.getState().activeTab).toBe('palette');

    const filterGroup = screen.getByRole('group', { name: '色盘筛选' });
    const oceanSwatch = within(filterGroup).getByRole('button', { name: /深海/ });
    expect(oceanSwatch).toBeInTheDocument();
    expect(screen.getByTestId('palette-wheel-reset-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByTestId('palette-density-dot').length).toBeGreaterThan(0);

    fireEvent.click(oceanSwatch);
    expect(useLibraryStore.getState().colorFilter).toBe('ocean');

    const filteredCards = useLibraryStore.getState().getVisibleCards();
    expect(filteredCards.length).toBeGreaterThan(0);
    expect(filteredCards.every((c) => c.colorBucket === 'ocean')).toBe(true);
    expect(screen.getByTestId('palette-radio-view')).toBeInTheDocument();
    expect(screen.getByTestId('palette-radio-view')).toHaveTextContent(filteredCards[0].title);
    expect(screen.queryByTestId('dock-index-readout')).not.toBeInTheDocument();
  });

  it('counts unique songs across scoped albums and playlists, even with different cover hues', () => {
    const [one, two, three, other] = DEMO_ALBUMS.map(card => card.tracks[0]);
    const album: AlbumCard = { ...DEMO_ALBUMS[0], colorBucket: 'amber', dominantColor: '#e6a83a',
      platform: 'qq', tracks: [one, two] };
    const list: AlbumCard = { ...album, id: 'mix', kind: 'playlist', dominantColor: '#c26115', tracks: [two, three] };
    useLibraryStore.setState({ albums: [album, { ...album, id: 'other', platform: 'netease', tracks: [other] }],
      playlists: [list], activeTab: 'palette', sourceScope: 'qq' });
    render(<App />);
    const button = screen.getByRole('button', { name: /琥珀.*3 首/ });
    fireEvent.click(button);
    expect(screen.getByTestId('palette-wheel-reset-btn')).toHaveTextContent('3首');
    expect(screen.getByTestId('palette-color-wheel')).toHaveAttribute('aria-valuetext', '琥珀暖光，3 首');
    expect(screen.getByTestId('palette-density-dot')).toHaveAttribute('data-count', '3');
    expect(screen.getByText('3 首')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '播放同色系' }));
    expect(usePlayerStore.getState().queue.map(track => track.id)).toEqual([one.id, two.id, three.id]);
  });

  it('empty library renders serene empty state and displays 00 / 00 without NaN', () => {
    act(() => {
      useLibraryStore.setState({ albums: [], playlists: [], exploreCards: [] });
    });

    render(<App />);

    expect(screen.getByText('暂无可展示的唱片')).toBeInTheDocument();
    expect(screen.getByTestId('dock-index-readout')).toHaveTextContent('00 / 00');
    expect(document.body.textContent).not.toContain('NaN');
    expect(document.body.textContent).not.toContain('01 / 00');
  });

  it('supports album wall toggle, keyboard navigation, and 1-item library safely', () => {
    render(<App />);

    // ArrowRight moves to next album
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(useLibraryStore.getState().activeIndex).toBe(1);
    expect(screen.getByTestId('dock-index-readout')).toHaveTextContent(
      `02 / ${String(DEMO_ALBUMS.length).padStart(2, '0')}`,
    );

    // Toggle 专辑墙 view
    fireEvent.click(screen.getByRole('button', { name: /专辑墙/ }));
    expect(useLibraryStore.getState().wallView).toBe(true);
    expect(screen.getByTestId('album-wall-view')).toBeInTheDocument();

    // Single item library never produces NaN
    act(() => {
      useLibraryStore.setState({ albums: [DEMO_ALBUMS[0]], activeIndex: 0, wallView: false });
    });
    expect(screen.getByTestId('dock-index-readout')).toHaveTextContent('01 / 01');
    expect(document.body.textContent).not.toContain('NaN');
  });

  it('clicking an empty-tracks card does not restart the previously playing track', () => {
    const emptyCard: AlbumCard = {
      id: 'empty-playlist',
      title: '空歌单',
      subtitle: '暂无歌曲',
      artwork: '',
      dominantColor: '#3A3E47',
      colorBucket: 'obsidian',
      platform: 'local',
      kind: 'playlist',
      tracks: [],
    };
    act(() => {
      useLibraryStore.setState({ albums: [DEMO_ALBUMS[0], emptyCard], activeIndex: 0 });
    });

    render(<App />);

    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    expect(audioEngine.loadAndPlay).toHaveBeenCalledTimes(1);
    expect(usePlayerStore.getState().currentCardId).toBe(DEMO_ALBUMS[0].id);

    // Dismiss Fig-5 stage before navigating CoverFlow to the empty card
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.queryByTestId('coverflow-active-title')).not.toBeInTheDocument();
    expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute('aria-label', '播放 空歌单');
    fireEvent.click(screen.getByTestId('coverflow-active-card'));

    expect(audioEngine.loadAndPlay).toHaveBeenCalledTimes(1);
    expect(usePlayerStore.getState().statusMessage).toBe('当前卡片暂无可播放曲目');
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
  });

  it('pausing during in-flight plugin resolution clears stale loadedTrackId and resumes cleanly', async () => {
    const resolvers: Array<(value: ResolvedMediaSource | null) => void> = [];
    const resolveSpy = vi
      .spyOn(PluginManager.prototype, 'resolveMediaSourceWithFallback')
      .mockImplementation(
        () =>
          new Promise<ResolvedMediaSource | null>((resolve) => {
            resolvers.push(resolve);
          }),
      );

    const remoteCard: AlbumCard = {
      id: 'remote-album',
      title: '云端唱片',
      subtitle: 'REMOTE TEST',
      artwork: '',
      dominantColor: '#0E78A8',
      colorBucket: 'ocean',
      platform: 'netease',
      kind: 'album',
      tracks: [
        {
          id: 'netease:track-1',
          title: '远方信号',
          artist: 'Signal',
          album: '云端唱片',
          artwork: '',
          duration: 180,
          platform: 'netease',
        },
      ],
    };

    act(() => {
      useLibraryStore.setState({ albums: [remoteCard], activeIndex: 0 });
    });

    render(<App />);

    // Start playing remote track -> enters async plugin resolution
    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // Pause before resolution completes
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(audioEngine.pause).toHaveBeenCalledTimes(1);

    // First (stale) resolution completes -> must NOT start audio playback
    await act(async () => {
      resolvers[0]({ url: 'https://example.com/stale.mp3', quality: 'high' });
    });
    expect(audioEngine.loadAndPlay).not.toHaveBeenCalled();

    // Resume via dock Play button -> must re-resolve & loadAndPlay rather than calling audioEngine.play()
    fireEvent.click(screen.getByRole('button', { name: '播放' }));
    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(2));
    expect(audioEngine.play).not.toHaveBeenCalled();

    await act(async () => {
      resolvers[1]({ url: 'https://example.com/fresh.mp3', quality: 'high' });
    });
    await waitFor(() => {
      expect(audioEngine.loadAndPlay).toHaveBeenCalledTimes(1);
    });
    expect(audioEngine.loadAndPlay).toHaveBeenCalledWith(
      remoteCard.tracks[0],
      expect.objectContaining({ url: 'https://example.com/fresh.mp3' }),
    );
  });

  it('all transport buttons in dock stopPropagation without opening lyrics and HUD omits inline padding', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);

    const transportNames = ['切换播放模式', '上一首', '暂停', '播放', '下一首', '打开播放队列'];
    for (const name of transportNames) {
      const btn = screen.getByRole('button', { name });
      fireEvent.click(btn);
      expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    }

    // Ensure TopHudBar / BottomLiquidDock rely on CSS classes instead of overriding inline padding styles
    const header = document.querySelector('header.hud-top-pad') as HTMLElement;
    const footer = document.querySelector('footer.hud-bottom-pad') as HTMLElement;
    expect(header.style.paddingTop).toBe('');
    expect(footer.style.paddingBottom).toBe('');

    // Ensure AmbientBackdrop renders dual opacity layers for smooth radial cross-fade
    const layer0 = screen.getByTestId('ambient-spotlight-layer-0');
    const layer1 = screen.getByTestId('ambient-spotlight-layer-1');
    expect(layer0).toHaveStyle({ opacity: '1' });
    expect(layer1).toHaveStyle({ opacity: '0' });

    // Dismiss QueueDrawer (mounted as aria-modal in Task 6) before verifying background ArrowRight cross-fade
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().queueOpen).toBe(false);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(layer0).toHaveStyle({ opacity: '0' });
    expect(layer1).toHaveStyle({ opacity: '1' });
  });

  it('syncs orientationLocked to audioEngine on mount and renders full-bleed Vinyl Album Wall without main dock overlap', () => {
    const orientationSpy = vi
      .spyOn(audioEngine, 'setOrientationLock')
      .mockResolvedValue(undefined);

    act(() => {
      useLibraryStore.setState({ orientationLocked: true, wallView: false });
    });

    render(<App />);

    expect(orientationSpy).toHaveBeenCalledWith(true);
    const dockClass = screen.getByTestId('bottom-liquid-dock').className;
    expect(dockClass).toContain('w-[clamp(268px,34vw,320px)]');
    expect(dockClass).toContain('lg:w-[clamp(280px,31vw,336px)]');
    expect(document.querySelector('.bottom-hud-source')).toHaveClass('overflow-hidden');
    expect(document.querySelector('.bottom-hud-index')).toHaveClass('overflow-hidden');

    // Entering Album Wall hides the main top/bottom HUDs and shows Vinyl-style back button + compact cover card
    fireEvent.click(screen.getByRole('button', { name: /专辑墙/ }));
    expect(screen.getByTestId('album-wall-view')).toBeInTheDocument();
    expect(screen.getByTestId('album-wall-center-card')).toBeInTheDocument();
    expect(screen.queryByTestId('bottom-liquid-dock')).not.toBeInTheDocument();

    // Back button exits Album Wall cleanly
    fireEvent.click(screen.getByRole('button', { name: '退出专辑墙' }));
    expect(useLibraryStore.getState().wallView).toBe(false);
    expect(screen.getByTestId('bottom-liquid-dock')).toBeInTheDocument();

    // SharkWave is permanently locked to sensorLandscape even if legacy callers pass false
    act(() => {
      useLibraryStore.getState().setOrientationLocked(false);
    });
    expect(useLibraryStore.getState().orientationLocked).toBe(true);
  });

  it('lazily hydrates an Explore card on click and refreshes Explore when sourceScope changes', async () => {
    const rawExploreCard: AlbumCard = {
      id: 'mock:playlist:sheet-1',
      title: '探索歌单',
      subtitle: 'MockSrc',
      artwork: '',
      dominantColor: '#0E78A8',
      colorBucket: 'ocean',
      platform: 'MockSrc',
      kind: 'playlist',
      tracks: [],
      exploreKind: 'sheet',
      rawPluginItem: { id: 'sheet-1', title: '探索歌单' },
    };

    const hydratedCard: AlbumCard = {
      ...rawExploreCard,
      tracks: [
        {
          id: 'MockSrc:song-1',
          title: '懒加载曲目',
          artist: 'Explorer',
          album: '探索歌单',
          artwork: '',
          duration: 180,
          platform: 'MockSrc',
          url: 'https://example.com/explore.mp3',
        },
      ],
    };

    const getExploreSpy = vi
      .spyOn(PluginManager.prototype, 'getExploreSheets')
      .mockResolvedValue([rawExploreCard]);
    const hydrateSpy = vi
      .spyOn(PluginManager.prototype, 'hydrateExploreCard')
      .mockResolvedValue(hydratedCard);

    act(() => {
      useLibraryStore.setState({
        plugins: [
          {
            id: 'mock-1',
            name: 'MockSrc',
            version: '1.0.0',
            platform: 'MockSrc',
            enabled: true,
            code: "module.exports = { platform: 'MockSrc', version: '1.0.0' };",
            addedAt: 1,
          },
        ],
        activeTab: 'explore',
        sourceScope: 'all',
      });
    });

    render(<App />);

    await waitFor(() => {
      expect(getExploreSpy).toHaveBeenCalledWith('all');
    });
    expect(screen.getByTestId('explore-taste-view')).toBeInTheDocument();
    const exploreChip = screen.getByRole('button', { name: '探索歌单' });
    fireEvent.click(exploreChip);
    await waitFor(() => {
      expect(hydrateSpy).toHaveBeenCalledWith(expect.objectContaining({ id: rawExploreCard.id }));
      expect(audioEngine.loadAndPlay).toHaveBeenCalledWith(hydratedCard.tracks[0]);
    });
    expect(useLibraryStore.getState().exploreCards[0].tracks).toHaveLength(1);

    // Changing sourceScope while on Explore refreshes Explore sheets for the new scope
    act(() => {
      useLibraryStore.getState().setSourceScope('mock-1');
    });
    await waitFor(() => {
      expect(getExploreSpy).toHaveBeenCalledWith('mock-1');
    });
  });

  it('silences previous audio and keeps an unresolvable track selected', async () => {
    const stopSpy = vi.spyOn(audioEngine, 'stopForSwitch');
    vi.spyOn(PluginManager.prototype, 'resolveMediaSourceWithFallback').mockResolvedValue(null);

    const brokenRemote: AlbumCard = {
      id: 'broken-remote',
      title: '无法解析专辑',
      subtitle: 'Mock',
      artwork: '',
      dominantColor: '#3A3E47',
      colorBucket: 'obsidian',
      platform: 'MockSrc',
      kind: 'album',
      tracks: [
        {
          id: 'MockSrc:missing-1',
          title: '缺失曲目',
          artist: 'Unknown',
          album: '无法解析专辑',
          artwork: '',
          duration: 210,
          platform: 'MockSrc',
        },
      ],
    };

    act(() => {
      useLibraryStore.setState({ albums: [DEMO_ALBUMS[0], brokenRemote], activeIndex: 0 });
    });

    render(<App />);
    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    // Switch to the second card and keep that selection if no authorized stream is available.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.click(screen.getByTestId('coverflow-active-card'));

    await waitFor(() => {
      expect(usePlayerStore.getState().statusMessage).toBe('暂时找不到可播放的版本');
    });
    expect(stopSpy).toHaveBeenCalled();
    expect(usePlayerStore.getState().currentCardId).toBe(brokenRemote.id);
    expect(usePlayerStore.getState().currentTrack?.id).toBe(brokenRemote.tracks[0].id);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(audioEngine.loadAndPlay).toHaveBeenCalledTimes(1);

    // When the entire library has only unplayable tracks, playback stops cleanly at 0
    act(() => {
      useLibraryStore.setState({ albums: [brokenRemote], activeIndex: 0 });
      usePlayerStore.setState({
        currentCardId: null,
        currentTrack: null,
        queue: [],
        queueIndex: -1,
        isPlaying: false,
      });
    });
    fireEvent.click(screen.getByTestId('coverflow-active-card'));
    await waitFor(() => {
      expect(usePlayerStore.getState().isPlaying).toBe(false);
    });
    expect(usePlayerStore.getState().currentTime).toBe(0);
  });

  it('hides center play button during drag/settling, reveals after settle, and fires haptic ticks across notches', () => {
    vi.useFakeTimers();
    try {
      const hapticSpy = vi.spyOn(audioEngine, 'hapticTick').mockImplementation(() => {});
      render(<App />);

      const stage = screen.getByLabelText('3D 唱片舞台');
      const heroBtn = screen.getByTestId('coverflow-active-card');
      expect(heroBtn).toHaveAttribute('data-play-visible', 'true');

      // Drag left across 1+ card slot -> hides play disc and fires haptic tick
      const dispatchPointer = (type: string, clientX: number) => {
        const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
        Object.defineProperty(evt, 'pointerType', { value: 'touch' });
        stage.dispatchEvent(evt);
      };

      act(() => {
        dispatchPointer('pointerdown', 400);
        dispatchPointer('pointermove', 250);
      });
      expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute(
        'data-play-visible',
        'false',
      );
      expect(hapticSpy).toHaveBeenCalled();

      // Release drag -> index advances, stays hidden while gliding into center, then floats in
      act(() => {
        dispatchPointer('pointerup', 250);
      });
      expect(useLibraryStore.getState().activeIndex).toBe(1);
      expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute(
        'data-play-visible',
        'false',
      );

      act(() => {
        vi.advanceTimersByTime(1200);
      });
      expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute(
        'data-play-visible',
        'true',
      );
      // Settling after drag auto-plays the newly centered album in place
      expect(usePlayerStore.getState().currentCardId).toBe(DEMO_ALBUMS[1].id);
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-hides top HUD and morphs bottom dock into Dynamic Island after 5s of playback inactivity', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      fireEvent.click(screen.getByTestId('coverflow-active-card'));
      expect(usePlayerStore.getState().isPlaying).toBe(true);
      // Close Fig-5 stage to stay on CoverFlow and test the 5s auto-morph to Dynamic Island
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(usePlayerStore.getState().lyricsOpen).toBe(false);

      const header = document.querySelector('header[data-immersive-hidden]') as HTMLElement;
      const dock = screen.getByTestId('bottom-liquid-dock');
      expect(header).toHaveAttribute('data-immersive-hidden', 'false');
      expect(dock).toHaveAttribute('data-island-mode', 'false');

      act(() => {
        vi.advanceTimersByTime(5100);
      });
      expect(header).toHaveAttribute('data-immersive-hidden', 'true');
      expect(dock).toBeVisible();
      expect(dock).toHaveAttribute('data-island-mode', 'true');
      expect(dock).toHaveClass('apple-liquid-dock--island');

      // Clicking the Dynamic Island's own Pause button must work without pointerdown race swallowing it
      const islandPauseBtn = screen.getByRole('button', { name: '暂停' });
      fireEvent.pointerDown(islandPauseBtn);
      fireEvent.click(islandPauseBtn);
      expect(usePlayerStore.getState().isPlaying).toBe(false);

      // Restart playback via dock Play button (stays in CoverFlow) and verify tapping outside wakes HUD
      fireEvent.click(screen.getByRole('button', { name: '播放' }));
      act(() => {
        vi.advanceTimersByTime(5100);
      });
      expect(header).toHaveAttribute('data-immersive-hidden', 'true');
      act(() => {
        window.dispatchEvent(new Event('pointerdown'));
      });
      expect(header).toHaveAttribute('data-immersive-hidden', 'false');
      expect(dock).toHaveAttribute('data-island-mode', 'false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('velocity-sensitive CoverFlow physics scales travel distance and coast speed with swipe velocity', () => {
    // Slow swipe (~1.5 cards/sec) advances 1 card without long inertial coast
    const slowVel = computeReleaseVelocity(
      [
        { x: 300, t: 100 },
        { x: 282, t: 200 },
      ],
      205,
      120,
    );
    const slowPlan = planFlickLanding({
      currentPos: 0.35,
      dragBaseIndex: 0,
      totalDeltaPx: -42,
      velocityCardsPerSec: slowVel,
      cardCount: 40,
    });
    expect(slowPlan.targetUnwrapped).toBe(1);
    expect(slowPlan.useCoast).toBe(false);

    // Medium flick (~9 cards/sec) coasts across multiple cards
    const medVel = computeReleaseVelocity(
      [
        { x: 400, t: 100 },
        { x: 346, t: 150 },
      ],
      155,
      120,
    );
    const medPlan = planFlickLanding({
      currentPos: 0.6,
      dragBaseIndex: 0,
      totalDeltaPx: -72,
      velocityCardsPerSec: medVel,
      cardCount: 40,
    });
    expect(medPlan.useCoast).toBe(true);
    expect(medPlan.targetUnwrapped).toBeGreaterThanOrEqual(2);

    // Fast whip flick (~22 cards/sec) travels significantly farther than medium flick
    const fastVel = computeReleaseVelocity(
      [
        { x: 500, t: 100 },
        { x: 368, t: 150 },
      ],
      155,
      120,
    );
    const fastPlan = planFlickLanding({
      currentPos: 1.1,
      dragBaseIndex: 0,
      totalDeltaPx: -132,
      velocityCardsPerSec: fastVel,
      cardCount: 40,
    });
    expect(fastPlan.useCoast).toBe(true);
    expect(fastPlan.targetUnwrapped).toBeGreaterThan(medPlan.targetUnwrapped + 2);
  });

  it('Palette Radio wheel supports continuous pointer slide dragging to switch colors with haptic ticks', () => {
    const hapticSpy = vi.spyOn(audioEngine, 'hapticTick').mockImplementation(() => {});
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: '色盘' }));
    const wheel = screen.getByTestId('palette-color-wheel');
    vi.spyOn(wheel, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 100,
      height: 100,
      right: 100,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    const fireWheelPointer = (type: string, clientX: number, clientY: number) => {
      const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
      Object.defineProperty(evt, 'pointerType', { value: 'touch' });
      wheel.dispatchEvent(evt);
    };

    // Start near top-right (~50deg -> amber), then slide to bottom (~200deg -> ocean)
    act(() => {
      fireWheelPointer('pointerdown', 85, 25);
    });
    expect(useLibraryStore.getState().colorFilter).toBe('amber');

    act(() => {
      fireWheelPointer('pointermove', 35, 92);
    });
    expect(useLibraryStore.getState().colorFilter).toBe('ocean');
    expect(hapticSpy).toHaveBeenCalled();

    act(() => {
      fireWheelPointer('pointerup', 35, 92);
    });
  });

  it('optimizes NetEase and QQ CDN artwork URLs to GPU-safe thumbnail sizes', () => {
    expect(
      getOptimizedArtworkUrl('https://p1.music.126.net/abc/12345.jpg', 360),
    ).toBe('https://p1.music.126.net/abc/12345.jpg?param=360y360');
    expect(
      getOptimizedArtworkUrl('https://p2.music.126.net/abc/12345.jpg?param=200y200', 360),
    ).toBe('https://p2.music.126.net/abc/12345.jpg?param=200y200');
    expect(
      getOptimizedArtworkUrl('https://p2.music.126.net/abc/12345.jpg?param=1400y1400', 360),
    ).toBe('https://p2.music.126.net/abc/12345.jpg?param=360y360');
    expect(
      getOptimizedArtworkUrl(
        'https://y.gtimg.cn/music/photo_new/T002R800x800M000001abc.jpg',
        360,
      ),
    ).toBe('https://y.gtimg.cn/music/photo_new/T002R300x300M000001abc.jpg');
    expect(getOptimizedArtworkUrl('data:image/svg+xml;base64,AAA', 360)).toBe(
      'data:image/svg+xml;base64,AAA',
    );
  });

  it('gravity tilt mode calibrates zero-point across steep postures, prevents drift via hysteresis, and resets on touch', () => {
    // Pure physics curve: 0..10.5 deg stopped deadzone -> 0; hysteresis holds until 8.0 deg once moving
    expect(computeGravityVelocity(0)).toBe(0);
    expect(computeGravityVelocity(7.5)).toBe(0);
    expect(computeGravityVelocity(9.5, false)).toBe(0);
    expect(computeGravityVelocity(9.5, true)).toBeGreaterThan(0);
    const gentle = computeGravityVelocity(14, false);
    const medium = computeGravityVelocity(28, true);
    const steep = computeGravityVelocity(46, true);
    expect(gentle).toBeGreaterThan(0.5);
    expect(medium).toBeGreaterThan(gentle * 2);
    expect(steep).toBeGreaterThan(medium * 1.5);
    expect(steep).toBeLessThanOrEqual(14);
    expect(computeGravityVelocity(-28, true)).toBeCloseTo(-medium, 5);

    // Multi-sample calibrator: skips 2 initial tap-shake samples, averages 10 samples at steep 46 deg posture
    const calibrator = createGravityCalibrator();
    expect(calibrator.isCalibrating()).toBe(true);
    expect(calibrator.update(75)).toBe(0); // skipped tap jitter #1
    expect(calibrator.update(12)).toBe(0); // skipped tap jitter #2
    for (let i = 0; i < 9; i += 1) {
      expect(calibrator.update(46)).toBe(0);
    }
    expect(calibrator.update(46)).toBe(0);
    expect(calibrator.isCalibrating()).toBe(false);
    expect(calibrator.getBaseline()).toBeCloseTo(46, 3);
    // Holding steady at 46 deg produces ZERO drift even though raw tilt > 35 deg
    expect(calibrator.update(49)).toBe(0);

    vi.useFakeTimers();
    try {
      let tiltCallback: ((deg: number) => void) | null = null;
      vi.spyOn(audioEngine, 'setGravitySensor').mockResolvedValue(true);
      vi.spyOn(audioEngine, 'onGravityTilt').mockImplementation((cb) => {
        tiltCallback = cb;
        return () => {
          tiltCallback = null;
        };
      });

      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: '重力' }));
      expect(useLibraryStore.getState().gravitySwitchEnabled).toBe(true);
      expect(tiltCallback).not.toBeNull();

      // Feed 2 tap-jitter samples + 10 calm samples around 42 deg holding posture
      act(() => {
        tiltCallback?.(18);
        tiltCallback?.(60);
        for (let i = 0; i < 10; i += 1) {
          tiltCallback?.(42);
        }
      });
      expect(useLibraryStore.getState().activeIndex).toBe(0);

      // Tilt +26° relative to calibrated 42° baseline (68° raw) -> continuously glides across covers
      act(() => {
        tiltCallback?.(68);
        vi.advanceTimersByTime(650);
      });
      expect(useLibraryStore.getState().activeIndex).toBeGreaterThanOrEqual(1);

      // Level back to calibrated zero (42° raw) -> stops, settles, and auto-plays centered album
      act(() => {
        tiltCallback?.(42);
        vi.advanceTimersByTime(900);
      });
      expect(usePlayerStore.getState().isPlaying).toBe(true);
      expect(usePlayerStore.getState().currentCardId).toBe(
        DEMO_ALBUMS[useLibraryStore.getState().activeIndex].id,
      );

      // Touching stage resets calibration cleanly to new posture after release
      const stage = screen.getByLabelText('3D 唱片舞台');
      act(() => {
        const down = new MouseEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          clientX: 300,
          button: 0,
        });
        Object.defineProperty(down, 'pointerType', { value: 'touch' });
        stage.dispatchEvent(down);
        const up = new MouseEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          clientX: 300,
          button: 0,
        });
        Object.defineProperty(up, 'pointerType', { value: 'touch' });
        stage.dispatchEvent(up);
      });
      // Immediately tilting slightly won't glide while freshly recalibrating to 15 deg
      act(() => {
        for (let i = 0; i < 12; i += 1) {
          tiltCallback?.(15);
        }
        vi.advanceTimersByTime(300);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('rehydrates native background queue on mount, skips cold empty overwrite, syncs trackChanged & visibilitychange, and gates gravity sensor on overlays', async () => {
    const t0 = DEMO_ALBUMS[0].tracks[0];
    const t1 = DEMO_ALBUMS[1].tracks[0];
    let trackChangedCb: ((p: { trackId: string; queueIndex: number }) => void) | null = null;

    const syncSpy = vi.spyOn(audioEngine, 'syncPlaybackContext').mockResolvedValue(undefined);
    const gravitySensorSpy = vi.spyOn(audioEngine, 'setGravitySensor').mockResolvedValue(true);
    vi.spyOn(audioEngine, 'onTrackChanged').mockImplementation((cb) => {
      trackChangedCb = cb;
      return () => {
        trackChangedCb = null;
      };
    });
    const getStateSpy = vi.spyOn(audioEngine, 'getNativeState').mockResolvedValue({
      isPlaying: true,
      currentTime: 45,
      duration: 210,
      trackId: t1.id,
      queueIndex: 1,
      playMode: 'shuffle',
      queue: [t0, t1].map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album,
        artwork: t.artwork,
        duration: t.duration,
        platform: t.platform,
        directUrl: t.url,
      })),
    });

    render(<App />);

    // Cold render with empty store queue must NOT overwrite existing native background queue
    expect(syncSpy).not.toHaveBeenCalled();

    // Native mount rehydration restores background queue, active track, playMode & progress
    await waitFor(() => {
      const player = usePlayerStore.getState();
      expect(player.queue).toHaveLength(2);
      expect(player.currentTrack?.id).toBe(t1.id);
      expect(player.queueIndex).toBe(1);
      expect(player.playMode).toBe('shuffle');
      expect(player.isPlaying).toBe(true);
      expect(player.currentTime).toBe(45);
    });

    // Native trackChanged advances React player state cleanly
    act(() => {
      trackChangedCb?.({ trackId: t0.id, queueIndex: 0 });
    });
    expect(usePlayerStore.getState().currentTrack?.id).toBe(t0.id);
    expect(usePlayerStore.getState().queueIndex).toBe(0);

    // visibilitychange back to visible pulls latest native playback snapshot
    getStateSpy.mockResolvedValueOnce({
      isPlaying: false,
      currentTime: 88,
      duration: 210,
      trackId: t1.id,
      queueIndex: 1,
      playMode: 'loop-one',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => {
      const player = usePlayerStore.getState();
      expect(player.currentTrack?.id).toBe(t1.id);
      expect(player.isPlaying).toBe(false);
      expect(player.currentTime).toBe(88);
      expect(player.playMode).toBe('loop-one');
    });

    // Gravity sensor stays active on CoverFlow and disables automatically inside Album Wall overlay
    gravitySensorSpy.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '重力' }));
    expect(gravitySensorSpy).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /专辑墙/ }));
    expect(gravitySensorSpy).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: '退出专辑墙' }));
    expect(gravitySensorSpy).toHaveBeenLastCalledWith(true);
  });
});
