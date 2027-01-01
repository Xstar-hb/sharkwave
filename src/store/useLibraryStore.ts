import { create } from 'zustand';
import { LOCAL_FALLBACK_ARTWORK } from '../data/demoArtwork';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { classifyColorBucket } from '../lib/colorPalette';
import { loadJson, saveJson } from '../lib/storage';
import type {
  AlbumCard,
  ColorBucketId,
  PluginMeta,
  SourceScope,
  StageTab,
  Track,
} from '../types/music';

const STORAGE_KEYS = {
  playlists: 'vinyl-stage:playlists',
  syncedAlbums: 'sonra:synced-albums',
  plugins: 'vinyl-stage:plugins',
  orientationLocked: 'vinyl-stage:orientationLocked',
  gravitySwitchEnabled: 'sharkwave:gravitySwitchEnabled',
  wheelSoundEnabled: 'sharkwave:wheelSoundEnabled',
} as const;

const LIKED_PLAYLIST_ID = 'liked-collection';
const LOCAL_LIBRARY_ID = 'local-library';

export function clampCardIndex(index: number, count: number): number {
  if (!Number.isFinite(index) || count <= 0) {
    return 0;
  }
  return Math.min(Math.max(0, Math.round(index)), count - 1);
}

interface FilterSlice {
  albums: AlbumCard[];
  playlists: AlbumCard[];
  exploreCards: AlbumCard[];
  plugins: PluginMeta[];
  activeTab: StageTab;
  sourceScope: SourceScope;
  colorFilter: ColorBucketId;
}

export function selectVisibleCards(state: FilterSlice): AlbumCard[] {
  let cards: AlbumCard[];
  switch (state.activeTab) {
    case 'playlists':
      cards = state.playlists;
      break;
    case 'palette': {
      const seen = new Set<string>();
      cards = [...state.albums, ...state.playlists].filter((card) => {
        if (seen.has(card.id)) {
          return false;
        }
        seen.add(card.id);
        return true;
      });
      break;
    }
    case 'explore':
      cards = state.exploreCards;
      break;
    case 'albums':
    default:
      cards = state.albums;
      // The chart is a temporary starter library. Never persist it as a personal import.
      if (cards === DEMO_ALBUMS || !cards.length) {
        const chart = state.exploreCards.find(card => card.id === 'explore:netease:hot');
        if (chart?.tracks.length) {
          cards = chart.tracks.map(track => ({
            ...chart, id: 'explore:single:' + track.id, kind: 'single',
            title: track.title, subtitle: track.artist, artwork: track.artwork,
            dominantColor: track.dominantColor || chart.dominantColor,
            colorBucket: classifyColorBucket(track.dominantColor || chart.dominantColor),
            tracks: [track],
          }));
        }
      }
      break;
  }

  if (state.sourceScope !== 'all') {
    if (state.sourceScope === 'local') {
      cards = cards.filter(
        (card) =>
          card.platform === 'local' ||
          card.tracks.some((t) => t.platform === 'local' || Boolean(t.localUri)),
      );
    } else {
      const plugin = state.plugins.find((p) => p.id === state.sourceScope);
      const targetPlatform = plugin ? plugin.platform : state.sourceScope;
      cards = cards.filter(
        (card) => card.platform === state.sourceScope || card.platform === targetPlatform,
      );
    }
  }

  // Palette color filtering must never alter playlists or explore feeds
  if (
    state.colorFilter !== 'all' &&
    (state.activeTab === 'albums' || state.activeTab === 'palette')
  ) {
    cards = cards.filter((card) => card.colorBucket === state.colorFilter);
  }

  return cards;
}

export interface LibraryState {
  albums: AlbumCard[];
  playlists: AlbumCard[];
  exploreCards: AlbumCard[];
  plugins: PluginMeta[];
  activeTab: StageTab;
  wallView: boolean;
  sourceScope: SourceScope;
  colorFilter: ColorBucketId;
  activeIndex: number;
  orientationLocked: boolean;
  gravitySwitchEnabled: boolean;
  wheelSoundEnabled: boolean;
  searchOpen: boolean;
  pluginModalOpen: boolean;
  queueOpen: boolean;
  setActiveTab: (tab: StageTab) => void;
  setWallView: (v: boolean) => void;
  setSourceScope: (scope: SourceScope) => void;
  setColorFilter: (bucket: ColorBucketId) => void;
  setActiveIndex: (index: number) => void;
  pickRandomCard: () => number;
  addOrUpdatePlaylist: (card: AlbumCard) => void;
  syncPlatformLibrary: (platform: string, playlists: AlbumCard[], albums: AlbumCard[], partial?: boolean) => void;
  removePlatformLibrary: (platform: string) => void;
  bookmarkTrack: (track: Track) => void;
  toggleFavoriteTrack: (track: Track) => boolean;
  setLocalTracks: (tracks: Track[]) => void;
  setExploreCards: (cards: AlbumCard[]) => void;
  setPlugins: (plugins: PluginMeta[]) => void;
  setOrientationLocked: (v: boolean) => void;
  setGravitySwitchEnabled: (v: boolean) => void;
  setWheelSoundEnabled: (v: boolean) => void;
  setSearchOpen: (v: boolean) => void;
  setPluginModalOpen: (v: boolean) => void;
  setQueueOpen: (v: boolean) => void;
  getVisibleCards: () => AlbumCard[];
}

function loadInitialAlbums(): AlbumCard[] {
  const synced = loadJson<AlbumCard[]>(STORAGE_KEYS.syncedAlbums, []);
  return synced.length > 0 ? synced : DEMO_ALBUMS;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  albums: loadInitialAlbums(),
  playlists: loadJson<AlbumCard[]>(STORAGE_KEYS.playlists, []),
  exploreCards: [],
  plugins: loadJson<PluginMeta[]>(STORAGE_KEYS.plugins, []),
  activeTab: 'albums',
  wallView: false,
  sourceScope: 'all',
  colorFilter: 'all',
  activeIndex: 0,
  orientationLocked: true,
  gravitySwitchEnabled: loadJson<boolean>(STORAGE_KEYS.gravitySwitchEnabled, false),
  wheelSoundEnabled: true,
  searchOpen: false,
  pluginModalOpen: false,
  queueOpen: false,

  setActiveTab: (activeTab) =>
    set((state) => ({
      activeTab,
      activeIndex: clampCardIndex(state.activeIndex, selectVisibleCards({ ...state, activeTab }).length),
    })),

  setWallView: (wallView) => set({ wallView }),

  setSourceScope: (sourceScope) =>
    set((state) => ({
      sourceScope,
      activeIndex: clampCardIndex(
        state.activeIndex,
        selectVisibleCards({ ...state, sourceScope }).length,
      ),
    })),

  setColorFilter: (colorFilter) =>
    set((state) => ({
      colorFilter,
      activeIndex: clampCardIndex(
        state.activeIndex,
        selectVisibleCards({ ...state, colorFilter }).length,
      ),
    })),

  setActiveIndex: (index) =>
    set((state) => ({
      activeIndex: clampCardIndex(index, selectVisibleCards(state).length),
    })),

  pickRandomCard: () => {
    const state = get();
    const cards = selectVisibleCards(state);
    if (cards.length <= 1) {
      set({ activeIndex: 0 });
      return 0;
    }

    let nextIndex = Math.floor(Math.random() * cards.length);
    if (nextIndex === state.activeIndex) {
      nextIndex = (nextIndex + 1) % cards.length;
    }

    const clamped = clampCardIndex(nextIndex, cards.length);
    set({ activeIndex: clamped });
    return clamped;
  },

  addOrUpdatePlaylist: (card) =>
    set((state) => {
      const existingIdx = state.playlists.findIndex((item) => item.id === card.id);
      const playlists =
        existingIdx >= 0
          ? state.playlists.map((item, idx) => (idx === existingIdx ? card : item))
          : [card, ...state.playlists];
      saveJson(STORAGE_KEYS.playlists, playlists);
      return {
        playlists,
        activeIndex: clampCardIndex(
          state.activeIndex,
          selectVisibleCards({ ...state, playlists }).length,
        ),
      };
    }),

  syncPlatformLibrary: (platform, newPlaylists, newAlbums, partial = false) =>
    set((state) => {
      // Never wipe previously synced valid playlists/albums when a sync returns empty
      if (newPlaylists.length === 0 && newAlbums.length === 0) {
        return state;
      }

      if (partial) {
        const keepMissing = (old: AlbumCard[], updated: AlbumCard[], prefix: string) => {
          const ids = new Set(updated.map(item => item.id));
          return [...updated, ...old.filter(item => item.platform === platform &&
            item.id.startsWith(prefix) && !ids.has(item.id))];
        };
        newPlaylists = keepMissing(state.playlists, newPlaylists, 'synced:' + platform + ':');
        newAlbums = keepMissing(state.albums, newAlbums, 'synced-album:' + platform + ':');
      }
      const retainedPlaylists =
        newPlaylists.length > 0
          ? state.playlists.filter(
              (item) => !(item.platform === platform && item.id.startsWith(`synced:${platform}:`)),
            )
          : state.playlists;
      const playlists =
        newPlaylists.length > 0 ? [...newPlaylists, ...retainedPlaylists] : retainedPlaylists;
      saveJson(STORAGE_KEYS.playlists, playlists);

      const existingPlatformAlbums = state.albums.filter(
        (item) =>
          item.platform !== 'demo' &&
          item.id !== LOCAL_LIBRARY_ID &&
          item.platform === platform,
      );
      const retainedOtherAlbums = state.albums.filter(
        (item) =>
          item.platform !== 'demo' &&
          item.id !== LOCAL_LIBRARY_ID &&
          item.platform !== platform,
      );
      const localCard = state.albums.find((item) => item.id === LOCAL_LIBRARY_ID);
      const mergedSynced = [
        ...(newAlbums.length > 0 ? newAlbums : existingPlatformAlbums),
        ...retainedOtherAlbums,
      ];
      saveJson(STORAGE_KEYS.syncedAlbums, mergedSynced);

      const albums = [
        ...(localCard ? [localCard] : []),
        ...(mergedSynced.length > 0 ? mergedSynced : DEMO_ALBUMS),
      ];

      return {
        playlists,
        albums,
        activeIndex: clampCardIndex(
          0,
          selectVisibleCards({ ...state, playlists, albums }).length,
        ),
      };
    }),

  removePlatformLibrary: (platform) =>
    set((state) => {
      const playlists = state.playlists.filter(
        (item) => !(item.platform === platform && item.id.startsWith(`synced:${platform}:`)),
      );
      saveJson(STORAGE_KEYS.playlists, playlists);

      const retainedSynced = state.albums.filter(
        (item) =>
          item.platform !== 'demo' &&
          item.id !== LOCAL_LIBRARY_ID &&
          item.platform !== platform,
      );
      const localCard = state.albums.find((item) => item.id === LOCAL_LIBRARY_ID);
      saveJson(STORAGE_KEYS.syncedAlbums, retainedSynced);
      const albums = [
        ...(localCard ? [localCard] : []),
        ...(retainedSynced.length > 0 ? retainedSynced : DEMO_ALBUMS),
      ];
      return {
        playlists,
        albums,
        activeIndex: clampCardIndex(
          state.activeIndex,
          selectVisibleCards({ ...state, playlists, albums }).length,
        ),
      };
    }),

  bookmarkTrack: (track) =>
    set((state) => {
      const existing = state.playlists.find((item) => item.id === LIKED_PLAYLIST_ID);
      const dominantColor = track.dominantColor ?? existing?.dominantColor ?? '#C8324B';
      const likedTracks = existing
        ? existing.tracks.some((item) => item.id === track.id)
          ? existing.tracks
          : [track, ...existing.tracks]
        : [track];

      const likedCard: AlbumCard = {
        id: LIKED_PLAYLIST_ID,
        title: existing?.title ?? '我喜欢的音乐',
        subtitle: `已收藏 ${likedTracks.length} 首`,
        artwork: existing?.artwork || track.artwork,
        dominantColor,
        colorBucket: classifyColorBucket(dominantColor),
        platform: 'local',
        kind: 'playlist',
        tracks: likedTracks,
        syncedAt: Date.now(),
      };

      const playlists = existing
        ? state.playlists.map((item) => (item.id === LIKED_PLAYLIST_ID ? likedCard : item))
        : [likedCard, ...state.playlists];

      saveJson(STORAGE_KEYS.playlists, playlists);
      return {
        playlists,
        activeIndex: clampCardIndex(
          state.activeIndex,
          selectVisibleCards({ ...state, playlists }).length,
        ),
      };
    }),

  toggleFavoriteTrack: (track) => {
    let added = true;
    set((state) => {
      const existing = state.playlists.find((item) => item.id === LIKED_PLAYLIST_ID);
      const alreadyLiked = Boolean(existing?.tracks.some((item) => item.id === track.id));
      added = !alreadyLiked;

      const dominantColor = track.dominantColor ?? existing?.dominantColor ?? '#C8324B';
      const likedTracks = added
        ? [track, ...(existing?.tracks ?? []).filter((item) => item.id !== track.id)]
        : (existing?.tracks ?? []).filter((item) => item.id !== track.id);

      const likedCard: AlbumCard = {
        id: LIKED_PLAYLIST_ID,
        title: existing?.title ?? '我喜欢的音乐',
        subtitle: `已收藏 ${likedTracks.length} 首`,
        artwork: existing?.artwork || track.artwork,
        dominantColor,
        colorBucket: classifyColorBucket(dominantColor),
        platform: 'local',
        kind: 'playlist',
        tracks: likedTracks,
        syncedAt: Date.now(),
      };

      const isMatchingLikedPlaylist = (card: AlbumCard): boolean => {
        if (card.id === LIKED_PLAYLIST_ID) return false;
        if (card.kind !== 'playlist' || card.platform !== track.platform) return false;
        return card.title.includes('我喜欢的音乐') || card.title.includes('我喜欢');
      };

      const updatedPlaylists = existing
        ? state.playlists.map((item) => {
            if (item.id === LIKED_PLAYLIST_ID) return likedCard;
            if (isMatchingLikedPlaylist(item)) {
              const nextTracks = added
                ? [track, ...item.tracks.filter((t) => t.id !== track.id)]
                : item.tracks.filter((t) => t.id !== track.id);
              return {
                ...item,
                tracks: nextTracks,
                subtitle: item.subtitle.includes('·')
                  ? `${item.subtitle.split('·')[0].trim()} · ${nextTracks.length} 首`
                  : `${nextTracks.length} 首`,
              };
            }
            return item;
          })
        : [
            likedCard,
            ...state.playlists.map((item) => {
              if (!isMatchingLikedPlaylist(item)) return item;
              const nextTracks = added
                ? [track, ...item.tracks.filter((t) => t.id !== track.id)]
                : item.tracks.filter((t) => t.id !== track.id);
              return {
                ...item,
                tracks: nextTracks,
                subtitle: item.subtitle.includes('·')
                  ? `${item.subtitle.split('·')[0].trim()} · ${nextTracks.length} 首`
                  : `${nextTracks.length} 首`,
              };
            }),
          ];

      saveJson(STORAGE_KEYS.playlists, updatedPlaylists);
      return {
        playlists: updatedPlaylists,
        activeIndex: clampCardIndex(
          state.activeIndex,
          selectVisibleCards({ ...state, playlists: updatedPlaylists }).length,
        ),
      };
    });
    return added;
  },

  setLocalTracks: (tracks) =>
    set((state) => {
      const withoutLocal = state.albums.filter((card) => card.id !== LOCAL_LIBRARY_ID);
      let albums = withoutLocal;
      if (tracks.length > 0) {
        const dominantColor = tracks[0].dominantColor ?? '#2E3138';
        const localCard: AlbumCard = {
          id: LOCAL_LIBRARY_ID,
          title: '本地曲库',
          subtitle: `${tracks.length} 首本地音频`,
          artwork: tracks[0].artwork || LOCAL_FALLBACK_ARTWORK,
          dominantColor,
          colorBucket: classifyColorBucket(dominantColor),
          platform: 'local',
          kind: 'album',
          tracks,
          syncedAt: Date.now(),
        };
        albums = [localCard, ...withoutLocal];
      }
      return {
        albums,
        activeIndex: clampCardIndex(
          state.activeIndex,
          selectVisibleCards({ ...state, albums }).length,
        ),
      };
    }),

  setExploreCards: (exploreCards) =>
    set((state) => ({
      exploreCards,
      activeIndex: clampCardIndex(
        state.activeIndex,
        selectVisibleCards({ ...state, exploreCards }).length,
      ),
    })),

  setPlugins: (plugins) =>
    set((state) => {
      saveJson(STORAGE_KEYS.plugins, plugins);
      return {
        plugins,
        activeIndex: clampCardIndex(
          state.activeIndex,
          selectVisibleCards({ ...state, plugins }).length,
        ),
      };
    }),

  setOrientationLocked: () => {
    // SharkWave is permanently locked to sensorLandscape by product design
    saveJson(STORAGE_KEYS.orientationLocked, true);
    set({ orientationLocked: true });
  },

  setGravitySwitchEnabled: (gravitySwitchEnabled) => {
    saveJson(STORAGE_KEYS.gravitySwitchEnabled, gravitySwitchEnabled);
    set({ gravitySwitchEnabled });
  },

  setWheelSoundEnabled: () => {
    // Mechanical wheel feedback is permanently enabled by product design
    saveJson(STORAGE_KEYS.wheelSoundEnabled, true);
    set({ wheelSoundEnabled: true });
  },

  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setPluginModalOpen: (pluginModalOpen) => set({ pluginModalOpen }),
  setQueueOpen: (queueOpen) => set({ queueOpen }),

  getVisibleCards: () => selectVisibleCards(get()),
}));
