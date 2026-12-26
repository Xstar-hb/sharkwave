import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import * as playlistSync from '../plugins/playlistSync';
import { PluginManager } from '../plugins/pluginManager';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard, Track } from '../types/music';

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

  it('renders active lyric line highlighted when lyricsOpen is true and clicking a line seeks', () => {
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

    const dialog = screen.getByRole('dialog', { name: '全屏歌词播放器' });
    expect(dialog).toBeInTheDocument();

    const activeLine = screen.getByRole('button', {
      name: /窗外的余光慢慢停在桌面/,
    });
    expect(activeLine).toHaveAttribute('data-active', 'true');

    const thirdLine = screen.getByRole('button', {
      name: /唱针轻落，时间放慢了节拍/,
    });
    expect(thirdLine).toHaveAttribute('data-active', 'false');

    fireEvent.click(thirdLine);
    expect(audioEngine.seek).toHaveBeenCalledWith(5);
    expect(usePlayerStore.getState().currentTime).toBe(5);
  });

  it('toggles between 黑胶 and 封面 modes and collapses cleanly', () => {
    const track = DEMO_ALBUMS[0].tracks[0];
    act(() => {
      usePlayerStore.setState({
        currentTrack: track,
        currentCardId: DEMO_ALBUMS[0].id,
        queue: DEMO_ALBUMS[0].tracks,
        queueIndex: 0,
        isPlaying: true,
        currentTime: 0,
        duration: 192,
        lyricsOpen: true,
        vinylMode: true,
      });
    });

    render(<App />);

    expect(screen.getByTestId('acrylic-vinyl-platter')).toBeInTheDocument();
    expect(screen.queryByTestId('pure-cover-art')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '封面' }));
    expect(usePlayerStore.getState().vinylMode).toBe(false);
    expect(screen.getByTestId('pure-cover-art')).toBeInTheDocument();
    expect(screen.queryByTestId('acrylic-vinyl-platter')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '黑胶' }));
    expect(usePlayerStore.getState().vinylMode).toBe(true);
    expect(screen.getByTestId('acrylic-vinyl-platter')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '收起全屏歌词' }));
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    expect(screen.queryByRole('dialog', { name: '全屏歌词播放器' })).not.toBeInTheDocument();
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
      expect(searchSpy).toHaveBeenCalledWith('霓虹', 'music', 'all');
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
});
