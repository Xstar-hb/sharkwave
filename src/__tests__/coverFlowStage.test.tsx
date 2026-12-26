import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';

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

describe('CoverFlow Main Stage & Apple Liquid Glass HUD', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'seek').mockResolvedValue(undefined);
    resetStores();
  });

  it('clicking the centered 3D card starts playback in place without opening lyrics', () => {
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

    // Clicking the active centered card again pauses in place, still keeping lyrics closed
    fireEvent.click(heroCardBtn);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    expect(audioEngine.pause).toHaveBeenCalledTimes(1);
  });

  it('dock body expands full-screen lyrics while transport buttons toggle playback without opening lyrics', () => {
    render(<App />);

    // First start playback via the centered card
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

  it('switching from 专辑 to 色盘 renders palette swatches and filters cards accurately', () => {
    render(<App />);

    // Palette bar should not be rendered on default 'albums' tab
    expect(screen.queryByRole('button', { name: '深海' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '色盘' }));
    expect(useLibraryStore.getState().activeTab).toBe('palette');

    const oceanSwatch = screen.getByRole('button', { name: '深海' });
    expect(oceanSwatch).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部' })).toBeInTheDocument();

    fireEvent.click(oceanSwatch);
    expect(useLibraryStore.getState().colorFilter).toBe('ocean');

    const filteredCards = useLibraryStore.getState().getVisibleCards();
    expect(filteredCards.length).toBeGreaterThan(0);
    expect(filteredCards.every((c) => c.colorBucket === 'ocean')).toBe(true);
    expect(screen.getByTestId('coverflow-active-title')).toHaveTextContent(filteredCards[0].title);
    expect(screen.getByTestId('dock-index-readout')).toHaveTextContent(
      `01 / ${String(filteredCards.length).padStart(2, '0')}`,
    );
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
});
