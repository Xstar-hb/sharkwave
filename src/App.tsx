import { localLxRoute, sourceEnabled, sourceRoutesChangedEvent } from './plugins/sourceRoutes';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from './audio/audioEngine';
import {
  isNativeAndroid,
  subscribeNativeSleepTimerEnded,
  syncNativeSleepTimer,
  type NativeQueueTrackPayload,
  type UpdateDownloadProgressEvent,
  type VinylAudioNativeState,
} from './audio/nativeBridge';
import { AudioSettingsModal } from './components/drawers/AudioSettingsModal';
import { UpdateNotice } from './components/drawers/UpdateNotice';
import { BrandMenuModal } from './components/drawers/BrandMenuModal';
import { PluginSyncModal } from './components/drawers/PluginSyncModal';
import { QueueDrawer } from './components/drawers/QueueDrawer';
import { SearchOverlay } from './components/drawers/SearchOverlay';
import { BottomLiquidDock } from './components/hud/BottomLiquidDock';
import { TopHudBar } from './components/hud/TopHudBar';
import { usePlayerTransition } from './components/lyrics/usePlayerTransition';
import { FullScreenStage } from './components/lyrics/FullScreenStage';
import { AlbumDetailView } from './components/stage/AlbumDetailView';
import { AlbumWallView } from './components/stage/AlbumWallView';
import { AmbientBackdrop } from './components/stage/AmbientBackdrop';
import { CoverFlowStage } from './components/stage/CoverFlowStage';
import { ExploreTasteView } from './components/stage/ExploreTasteView';
import { PaletteRadioView } from './components/stage/PaletteRadioView';
import { StandbyClockOverlay } from './components/stage/StandbyClockOverlay';
import { StartupSplashOverlay } from './components/stage/StartupSplashOverlay';
import { APP_VERSION } from './lib/appMeta';
import { extractAlbumAtmosphere } from './lib/albumAtmosphere';
import {
  AccountSyncGuard,
  isSameAccountSession,
  isSamePlatformAccount,
  readRestoredAppSettings,
  reconcilePlaylistResyncPlayback,
  recordAutoSyncSuccess,
  selectAutoSyncTargets,
} from './lib/appSyncHelpers';
import { warmDeckArtworks } from './lib/artworkDeckCache';
import {
  extractArtworkDominantColor,
  getCachedArtworkDominantColor,
} from './lib/artworkColor';
import { createGravityCalibrator } from './lib/coverFlowPhysics';
import {
  getAutoCheckUpdateEnabled,
  BACKUP_APPLIED_EVENT,
  restoreFromNativeMirrorIfEmpty,
  setAutoCheckUpdateEnabled,
  syncBackupToNativeMirror,
} from './lib/dataBackup';
import { getQualityLabel } from './lib/platformMeta';
import { loadTopPlayedTracks, recordTrackPlay, type PlayStatEntry } from './lib/playStats';
import { loadJson, onStorageError, saveJson } from './lib/storage';
import {
  ResolvedMediaCache,
  RESOLVED_MEDIA_TTL_MS,
  accountFingerprint,
  stripCredentialHeaders,
} from './plugins/mediaSourceCache';
import { RecoverableRetryGuard, isRecoverablePlaybackError, isNativeRecoveryMessage, isNativeStallMessage } from './plugins/recoverablePlayback';
import { ResolveCancelledError, withResolveBudget } from './plugins/pluginManager';
import { resolveLocalLx } from './plugins/localLxSource';
import { neteaseCatalogIssue } from './services/platforms/neteaseService';
import { playbackNotice, type PlaybackIssue } from './services/platforms/playbackNotice';
import { isFullStream, streamExpiry } from './plugins/streamAvailability';
import type { ResolvedMediaSource } from './plugins/pluginSandbox';
import { fetchPublicChart } from './services/platforms/neteaseService';
import { sharedPluginManager } from './plugins/runtime';
import {
  cancelAutoUpdate,
  checkLatestRelease,
  getRuntimeAppVersion,
  resumePendingAutoUpdateInstall,
  startAutoUpdate,
  type ReleaseCheckResult,
} from './services/appUpdater';
import {
  fetchDirectPlatformLyric,
  fetchFullAlbumDetails,
  rescueTrackAcrossPlatforms,
  resolveDirectPlatformTrack,
  restoreAllPlatformSessions,
  syncPlatformAccount,
  syncPlatformTrackFavorite,
  type CloudPlatformId,
  type HydratedAlbumInfo,
  type PlatformAccount,
  type PlatformSyncResult,
} from './services/platforms';
import { useAccountStore } from './store/useAccountStore';
import { uniquePaletteTracks } from './lib/colorPalette';
import { selectVisibleCards, useLibraryStore } from './store/useLibraryStore';
import { usePlayerStore } from './store/usePlayerStore';
import { clearKuGouVerification } from './services/platforms/kugouService';
import { KUGOU_VERIFICATION_REQUIRED } from './services/platforms/types';
import type { AlbumCard, AudioQuality, PlayMode, PlaybackSource, Track } from './types/music';

const PRE_RESOLVE_CONCURRENCY = 2;
const PRE_RESOLVE_BUDGET_MS = 10_000;
const RESOLVE_PLAY_BUDGET_MS = 20_000;

async function runWithConcurrencyLimit<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await tasks[idx]();
    }
  });
  await Promise.all(workers);
  return results;
}

interface AppProps {
  initialSplashOpen?: boolean;
}

export default function App({ initialSplashOpen }: AppProps = {}) {
  const albums = useLibraryStore((s) => s.albums);
  const playlists = useLibraryStore((s) => s.playlists);
  const exploreCards = useLibraryStore((s) => s.exploreCards);
  const plugins = useLibraryStore((s) => s.plugins);
  const activeTab = useLibraryStore((s) => s.activeTab);
  const wallView = useLibraryStore((s) => s.wallView);
  const sourceScope = useLibraryStore((s) => s.sourceScope);
  const colorFilter = useLibraryStore((s) => s.colorFilter);
  const activeIndex = useLibraryStore((s) => s.activeIndex);
  const gravitySwitchEnabled = useLibraryStore((s) => s.gravitySwitchEnabled);
  const orientationLocked = useLibraryStore((s) => s.orientationLocked);
  const wheelSoundEnabled = useLibraryStore((s) => s.wheelSoundEnabled);
  const searchOpen = useLibraryStore((s) => s.searchOpen);
  const pluginModalOpen = useLibraryStore((s) => s.pluginModalOpen);
  const queueOpen = useLibraryStore((s) => s.queueOpen);
  const getVisibleCards = useLibraryStore((s) => s.getVisibleCards);
  const setActiveTab = useLibraryStore((s) => s.setActiveTab);
  const setWallView = useLibraryStore((s) => s.setWallView);
  const setSourceScope = useLibraryStore((s) => s.setSourceScope);
  const setColorFilter = useLibraryStore((s) => s.setColorFilter);
  const setActiveIndex = useLibraryStore((s) => s.setActiveIndex);
  const addOrUpdatePlaylist = useLibraryStore((s) => s.addOrUpdatePlaylist);
  const syncPlatformLibrary = useLibraryStore((s) => s.syncPlatformLibrary);
  const removePlatformLibrary = useLibraryStore((s) => s.removePlatformLibrary);
  const toggleFavoriteTrack = useLibraryStore((s) => s.toggleFavoriteTrack);

  const accounts = useAccountStore((s) => s.accounts);
  const setAccount = useAccountStore((s) => s.setAccount);
  const removeAccount = useAccountStore((s) => s.removeAccount);
  const setLocalTracks = useLibraryStore((s) => s.setLocalTracks);
  const setExploreCards = useLibraryStore((s) => s.setExploreCards);
  const setPlugins = useLibraryStore((s) => s.setPlugins);
  const setGravitySwitchEnabled = useLibraryStore((s) => s.setGravitySwitchEnabled);
  const setSearchOpen = useLibraryStore((s) => s.setSearchOpen);
  const setPluginModalOpen = useLibraryStore((s) => s.setPluginModalOpen);
  const setQueueOpen = useLibraryStore((s) => s.setQueueOpen);

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCardId = usePlayerStore((s) => s.currentCardId);
  const queue = usePlayerStore((s) => s.queue);
  const queueIndex = usePlayerStore((s) => s.queueIndex);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playMode = usePlayerStore((s) => s.playMode);
  const quality = usePlayerStore((s) => s.quality);
  const stageBackdropStyle = usePlayerStore((s) => s.stageBackdropStyle);
  const stagePlayerTheme = usePlayerStore((s) => s.stagePlayerTheme);
  const audioEffects = usePlayerStore((s) => s.audioEffects);
  const lyricsOpen = usePlayerStore((s) => s.lyricsOpen);
  const vinylMode = usePlayerStore((s) => s.vinylMode);
  const showLyricTranslation = usePlayerStore((s) => s.showLyricTranslation);
  const lyricOffsetSec = usePlayerStore((s) => s.lyricOffsetSec);
  const sleepTimerMode = usePlayerStore((s) => s.sleepTimerMode);
  const sleepTimerEndAt = usePlayerStore((s) => s.sleepTimerEndAt);
  const statusMessage = usePlayerStore((s) => s.statusMessage);
  const playCardInPlace = usePlayerStore((s) => s.playCardInPlace);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const replaceQueuePreservingCurrent = usePlayerStore((s) => s.replaceQueuePreservingCurrent);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);
  const cyclePlayMode = usePlayerStore((s) => s.cyclePlayMode);
  const setQuality = usePlayerStore((s) => s.setQuality);
  const setStageBackdropStyle = usePlayerStore((s) => s.setStageBackdropStyle);
  const setStagePlayerTheme = usePlayerStore((s) => s.setStagePlayerTheme);
  const updateAudioEffects = usePlayerStore((s) => s.updateAudioEffects);
  const setEqPreset = usePlayerStore((s) => s.setEqPreset);
  const setEqBand = usePlayerStore((s) => s.setEqBand);
  const setLyricsOpen = usePlayerStore((s) => s.setLyricsOpen);
  const toggleVinylMode = usePlayerStore((s) => s.toggleVinylMode);
  const toggleLyricTranslation = usePlayerStore((s) => s.toggleLyricTranslation);
  const adjustLyricOffset = usePlayerStore((s) => s.adjustLyricOffset);
  const resetLyricOffset = usePlayerStore((s) => s.resetLyricOffset);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const clearSleepTimer = usePlayerStore((s) => s.clearSleepTimer);
  const setStatusMessage = usePlayerStore((s) => s.setStatusMessage);

  const [hydratedLyrics, setHydratedLyrics] = useState<Record<string, string>>({});
  const [lyricsLoadingId, setLyricsLoadingId] = useState<string | null>(null);
  const [vividCoverColor, setVividCoverColor] = useState<string | null>(null);
  const [stageCoverColor, setStageCoverColor] = useState<string | null>(null);
  const [detailCoverColor, setDetailCoverColor] = useState<string | null>(null);
  const [detailAlbum, setDetailAlbum] = useState<AlbumCard | null>(null);
  const [hydratedAlbums, setHydratedAlbums] = useState<Record<string, HydratedAlbumInfo>>({});
  const [albumLoadingId, setAlbumLoadingId] = useState<string | null>(null);
  const [immersiveHud, setImmersiveHud] = useState(false);
  const [stageInitialTracklistOpen, setStageInitialTracklistOpen] = useState(false);
  const [audioSettingsOpen, setAudioSettingsOpen] = useState(false);
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [standbyOpen, setStandbyOpen] = useState(false);
  const { stageRef: detailRef, dismiss: dismissDetail, capture: captureDetail } = usePlayerTransition(!!detailAlbum, 'detail');
  const closeDetail = useCallback(() => dismissDetail(() => setDetailAlbum(null)), [dismissDetail]);
  const { stageRef, capture, dismiss } = usePlayerTransition(lyricsOpen && !standbyOpen);
  const closePlayer = useCallback(() => dismiss(() => {
    setStageInitialTracklistOpen(false);
    setLyricsOpen(false);
  }), [dismiss, setLyricsOpen]);
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [releaseInfo, setReleaseInfo] = useState<ReleaseCheckResult | null>(null);
  const [noticePending, setNoticePending] = useState(false);
  const [showUpdates, setShowUpdates] = useState(false);
  const updateCheckId = useRef(0);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [downloadState, setDownloadState] = useState<UpdateDownloadProgressEvent | null>(null);
  const [autoCheckUpdate, setAutoCheckUpdate] = useState<boolean>(() => getAutoCheckUpdateEnabled());
  const [sleepTimerRemainLabel, setSleepTimerRemainLabel] = useState<string | null>(null);
  const [nativeSleepTimerReady, setNativeSleepTimerReady] = useState(() => !isNativeAndroid());
  const [cacheUsedMb, setCacheUsedMb] = useState(0);
  const [cacheLimitMb, setCacheLimitMb] = useState<number>(() =>
    loadJson<number>('sharkwave:audioCacheLimitMb', 1024),
  );
  const updateListenerCleanupRef = useRef<(() => void) | null>(null);
  const autoSyncStartedRef = useRef(false);
  const accountSyncGuardRef = useRef<AccountSyncGuard | null>(null);
  if (accountSyncGuardRef.current === null) {
    accountSyncGuardRef.current = new AccountSyncGuard();
  }
  const mirrorRestorePromiseRef = useRef<Promise<boolean> | null>(null);
  const mirrorReadyRef = useRef(false);
  const mirrorPendingBackupRef = useRef(false);
  const mirrorBackupTimerRef = useRef<number | null>(null);
  const cacheStatsRequestIdRef = useRef(0);
  const backupAppliedEventSeqRef = useRef(0);
  const mirrorRestoreStartSeqRef = useRef(0);
  const [splashOpen, setSplashOpen] = useState<boolean>(() => {
    if (typeof initialSplashOpen === 'boolean') {
      return initialSplashOpen;
    }
    return import.meta.env.MODE !== 'test';
  });
  const [topPlayed, setTopPlayed] = useState<PlayStatEntry[]>(() => loadTopPlayedTracks(10));

  const playRequestIdRef = useRef(0);
  const hydrateRequestIdRef = useRef(0);
  const loadedSourceRef = useRef<string | undefined>(undefined);
  const loadedTrackIdRef = useRef<string | null>(null);
  const exploreRequestRef = useRef(0);
  const spinTimerRef = useRef<number | null>(null);
  const resolvedMediaRef = useRef(new ResolvedMediaCache());
  const resolvingPluginIdsRef = useRef(new Map<string, number>());
  const preResolveEpochRef = useRef(0);
  const preResolveAbortRef = useRef<AbortController | null>(null);
  const recoverRetryGuardRef = useRef(new RecoverableRetryGuard());
  const resolveAbortRef = useRef<AbortController | null>(null);
  const playIntentRef = useRef(false);
  const syncQueueActiveRef = useRef(false);
  const hydratingAlbumIdsRef = useRef(new Set<string>());
  const hydratedAlbumsRef = useRef<Record<string, HydratedAlbumInfo>>({});
  hydratedAlbumsRef.current = hydratedAlbums;
  const gravityVelocityRef = useRef(0);
  const gravityCalibratorRef = useRef(createGravityCalibrator());
  const detailAlbumRef = useRef<AlbumCard | null>(null);
  detailAlbumRef.current = detailAlbum;
  const splashOpenRef = useRef(splashOpen);
  splashOpenRef.current = splashOpen;

  const visibleCards = useMemo(
    () => getVisibleCards(),
    // Recompute whenever library slices or active filters change.
    [albums, playlists, exploreCards, plugins, activeTab, sourceScope, colorFilter, getVisibleCards],
  );

  const safeIndex =
    visibleCards.length > 0
      ? Math.min(Math.max(0, activeIndex), visibleCards.length - 1)
      : 0;
  // A playing playlist keeps its identity and queue, but shows the playing song's sleeve.
  // Do not move the user's browsing position or change the library artwork.
  const stageCards = useMemo(() => {
    if (!currentTrack?.artwork || !currentCardId) return visibleCards;
    const index = visibleCards.findIndex(card => card.id === currentCardId);
    if (index < 0 || visibleCards[index].artwork === currentTrack.artwork) return visibleCards;
    const cards = visibleCards.slice();
    cards[index] = { ...cards[index], artwork: currentTrack.artwork };
    return cards;
  }, [visibleCards, currentCardId, currentTrack?.artwork]);
  const activeCard = visibleCards[safeIndex] ?? null;

  const currentCard = useMemo(() => {
    if (currentCardId) {
      return (
        albums.find((c) => c.id === currentCardId) ??
        playlists.find((c) => c.id === currentCardId) ??
        exploreCards.find((c) => c.id === currentCardId) ??
        null
      );
    }
    return currentTrack ? null : activeCard;
  }, [activeCard, albums, currentCardId, currentTrack, exploreCards, playlists]);

  const localTracks = useMemo(
    () => albums.find((c) => c.id === 'local-library')?.tracks ?? [],
    [albums],
  );

  const likedTrackIds = useMemo(() => {
    const likedCard = playlists.find((c) => c.id === 'liked-collection');
    return new Set(likedCard?.tracks.map((t) => t.id) ?? []);
  }, [playlists]);

  const activeRawLrc = useMemo(() => {
    if (!currentTrack) {
      return undefined;
    }
    return currentTrack.rawLrc || hydratedLyrics[currentTrack.id];
  }, [currentTrack, hydratedLyrics]);

  const paletteCards = useMemo(() => activeTab === 'palette'
    ? selectVisibleCards({ albums, playlists, exploreCards, plugins, activeTab, sourceScope, colorFilter: 'all' })
    : [], [albums, playlists, exploreCards, plugins, activeTab, sourceScope]);
  const totalTrackCount = useMemo(
    () => activeTab === 'palette' ? uniquePaletteTracks(visibleCards).length
      : visibleCards.reduce((sum, card) => sum + card.tracks.length, 0),
    [activeTab, visibleCards],
  );

  const baseDominantColor = activeCard?.dominantColor ?? '#4a3d34';
  const dominantColor = vividCoverColor ?? baseDominantColor;
  const stageDominantColor =
    stageCoverColor ??
    currentTrack?.dominantColor ??
    currentCard?.dominantColor ??
    dominantColor;

  // Resolve the active album card for Fig 4 sleeve tracklist inside FullScreenStage
  const stageAlbumCard = useMemo<AlbumCard | null>(() => {
    if (
      detailAlbum &&
      currentTrack &&
      (detailAlbum.tracks.some((t) => t.id === currentTrack.id) ||
        hydratedAlbums[detailAlbum.id]?.tracks.some((t) => t.id === currentTrack.id))
    ) {
      return detailAlbum;
    }
    if (currentCard && currentCard.tracks.length > 0) {
      return currentCard;
    }
    if (currentTrack) {
      const matchedAlbum = albums.find(
        (c) =>
          c.tracks.some((t) => t.id === currentTrack.id) ||
          (c.title === currentTrack.album && c.platform === currentTrack.platform),
      );
      if (matchedAlbum) return matchedAlbum;
      return {
        id: `virtual-album:${currentTrack.platform}:${currentTrack.album || currentTrack.id}`,
        title: currentTrack.album || currentTrack.title,
        subtitle: currentTrack.artist,
        artwork: currentTrack.artwork,
        dominantColor: currentTrack.dominantColor || '#4a3d34',
        colorBucket: 'obsidian',
        platform: currentTrack.platform,
        kind: 'album',
        tracks: [currentTrack],
      };
    }
    return activeCard;
  }, [activeCard, albums, currentCard, currentTrack, detailAlbum, hydratedAlbums]);

  const detailAlbumInfo = detailAlbum ? hydratedAlbums[detailAlbum.id] : undefined;
  const detailAlbumTracks = detailAlbumInfo?.tracks ?? detailAlbum?.tracks ?? [];
  const stageAlbumInfo = stageAlbumCard ? hydratedAlbums[stageAlbumCard.id] : undefined;
  const stageAlbumTracks = stageAlbumInfo?.tracks ?? stageAlbumCard?.tracks ?? [];

  // Sample true dominant color from the active cover artwork so stage lighting reflects real cover tones.
  // SVG/data URIs apply activeCard.dominantColor synchronously (zero timers), while remote artwork debounces briefly
  // to avoid backdrop strobing during rapid flicks.
  useEffect(() => {
    let cancelled = false;
    const fallback = activeCard?.dominantColor ?? '#4a3d34';
    const art = activeCard?.artwork;
    if (!art || art.startsWith('data:')) {
      setVividCoverColor(null);
      return;
    }
    const cached = getCachedArtworkDominantColor(art);
    if (cached) {
      const timer = window.setTimeout(() => {
        if (!cancelled) {
          setVividCoverColor(cached);
        }
      }, 90);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setVividCoverColor(fallback);
      }
      void extractArtworkDominantColor(art, fallback).then((hex) => {
        if (!cancelled) {
          setVividCoverColor(hex);
        }
      });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeCard?.artwork, activeCard?.dominantColor]);

  // Pre-warm active track's 300px cover, perceptual dominant color, and Lock Screen atmosphere immediately
  useEffect(() => {
    let cancelled = false;
    const art = currentTrack?.artwork;
    const fallback = currentTrack?.dominantColor ?? currentCard?.dominantColor ?? '#2f5f66';
    if (!art) {
      setStageCoverColor(null);
      return;
    }
    const stopWarm = warmDeckArtworks([art], 0);
    void extractAlbumAtmosphere(art);
    const cached = getCachedArtworkDominantColor(art);
    if (cached) {
      setStageCoverColor(cached);
      return () => {
        cancelled = true;
        stopWarm();
      };
    }
    void extractArtworkDominantColor(art, fallback).then((hex) => {
      if (!cancelled) setStageCoverColor(hex);
    });
    return () => {
      cancelled = true;
      stopWarm();
    };
  }, [currentCard?.dominantColor, currentTrack?.artwork, currentTrack?.dominantColor]);

  // Sample true dominant color for Fig 2 Album Detail fluid ripple backdrop
  useEffect(() => {
    let cancelled = false;
    const art = detailAlbum?.artwork || detailAlbum?.tracks[0]?.artwork;
    const fallback = detailAlbum?.dominantColor ?? '#2f5f66';
    if (!detailAlbum || !art) {
      setDetailCoverColor(null);
      return;
    }
    const cached = getCachedArtworkDominantColor(art);
    if (cached) {
      setDetailCoverColor(cached);
      return;
    }
    setDetailCoverColor(fallback);
    void extractArtworkDominantColor(art, fallback).then((hex) => {
      if (!cancelled) setDetailCoverColor(hex);
    });
    return () => {
      cancelled = true;
    };
  }, [detailAlbum]);

  // Automatically hydrate full online album tracklist when opening Fig 2 Album Detail, Fig 4 Sleeve Tracklist, or Album Wall
  const hydrationTargetCard = detailAlbum ?? (lyricsOpen || wallView ? stageAlbumCard : null);
  const hydrationTargetId = hydrationTargetCard?.id ?? null;
  const hydrationTargetRef = useRef<AlbumCard | null>(null);
  hydrationTargetRef.current = hydrationTargetCard;

  useEffect(() => {
    const targetCard = hydrationTargetRef.current;
    if (!hydrationTargetId || !targetCard) return;
    if (hydratedAlbums[hydrationTargetId]?.hydrated) return;
    if (targetCard.kind === 'playlist') return;
    if (targetCard.platform !== 'netease' && targetCard.platform !== 'qq') return;

    let cancelled = false;
    setAlbumLoadingId(hydrationTargetId);
    void fetchFullAlbumDetails(targetCard, useAccountStore.getState().accounts)
      .then((info) => {
        if (!cancelled && info.hydrated) {
          setHydratedAlbums((prev) => ({ ...prev, [hydrationTargetId]: info }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAlbumLoadingId((prev) => (prev === hydrationTargetId ? null : prev));
        }
      });
    return () => {
      cancelled = true;
      setAlbumLoadingId((prev) => (prev === hydrationTargetId ? null : prev));
    };
  }, [hydratedAlbums, hydrationTargetId]);

  const sourceInfo = useMemo(() => {
    const platformLabelMap: Record<CloudPlatformId, string> = {
      netease: '网易云',
      qq: 'QQ音乐',
      kugou: '酷狗',
    };
    if (sourceScope === 'local') {
      return { label: '本地曲库', sublabel: '离线音频', avatarUrl: undefined as string | undefined };
    }
    if (sourceScope === 'netease' || sourceScope === 'qq' || sourceScope === 'kugou') {
      const acc = accounts[sourceScope];
      return {
        label: platformLabelMap[sourceScope],
        sublabel: acc?.nickname || '未连接账号',
        avatarUrl: acc?.avatarUrl,
      };
    }
    if (sourceScope !== 'all') {
      const matched = plugins.find(
        (p) => p.id === sourceScope || p.platform === sourceScope,
      );
      return {
        label: matched?.name || sourceScope,
        sublabel: matched?.platform || '自定义音源',
        avatarUrl: undefined as string | undefined,
      };
    }
    const primaryAcc = accounts.netease ?? accounts.qq ?? accounts.kugou;
    if (primaryAcc) {
      return {
        label: platformLabelMap[primaryAcc.platform],
        sublabel: primaryAcc.nickname,
        avatarUrl: primaryAcc.avatarUrl,
      };
    }
    const enabledCount = plugins.filter((p) => p.enabled).length;
    return {
      label: '聚合音源',
      sublabel: enabledCount > 0 ? `已启用 ${enabledCount} 源` : '点击登录平台',
      avatarUrl: undefined as string | undefined,
    };
  }, [accounts, plugins, sourceScope]);

  const enabledPluginKey = useMemo(
    () => plugins.filter((p) => p.enabled).map((p) => p.id).sort().join(','),
    [plugins],
  );

  // Keep shared plugin manager synchronized with persisted plugin list.
  useEffect(() => {
    sharedPluginManager.loadAll(plugins);
    // A source reload invalidates every pre-resolved temporary URL produced by
    // the previous source set (source-isolated invalidation).
    resolvedMediaRef.current.clear();
    resolvingPluginIdsRef.current.clear();
    preResolveEpochRef.current += 1;
    preResolveAbortRef.current?.abort();
    preResolveAbortRef.current = null;
  }, [plugins]);

  const cancelPendingPlaybackResolution = useCallback(() => {
    const pending = resolveAbortRef.current;
    if (!pending || pending.signal.aborted) return;
    pending.abort();
    resolveAbortRef.current = null;
    playIntentRef.current = false;
    const store = usePlayerStore.getState();
    store.setIsPlaying(false);
    store.setStatusMessage('播放设置已更新，请点击播放重试。');
  }, []);

  useEffect(() => {
    cancelPendingPlaybackResolution();
  }, [accounts, quality, plugins, cancelPendingPlaybackResolution]);

  // Permanently enforce sensorLandscape orientation & default mechanical wheel feedback.
  useEffect(() => {
    void audioEngine.setOrientationLock(true);
    audioEngine.setWheelSoundEnabled(true);
  }, []);

  useEffect(() => {
    void audioEngine.applyAudioEffects(audioEffects);
  }, [audioEffects]);

  // Cancel any in-flight random glide or lazy explore hydration on view/filter changes.
  useEffect(() => {
    hydrateRequestIdRef.current += 1;
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
      spinTimerRef.current = null;
    }
  }, [activeTab, sourceScope, colorFilter]);

  const syncNativeQueueContext = useCallback((allowEmpty = false) => {
    const playerState = usePlayerStore.getState();
    if (playerState.queue.length === 0) {
      if (!allowEmpty || !syncQueueActiveRef.current) {
        return;
      }
      syncQueueActiveRef.current = false;
    } else {
      syncQueueActiveRef.current = true;
    }
    const accs = useAccountStore.getState().accounts;
    const cookies: Record<string, string> = {};
    if (accs.netease?.cookie) cookies.netease = accs.netease.cookie;
    if (accs.qq?.cookie) cookies.qq = accs.qq.cookie;
    if (accs.kugou?.cookie) cookies.kugou = accs.kugou.cookie;
    const resolvedMedia = resolvedMediaRef.current.toSnapshot({
      accountKey: accountFingerprint(accs),
      quality: playerState.quality,
    });
    void audioEngine.syncPlaybackContext({
      queue: playerState.queue,
      queueIndex: playerState.queueIndex,
      playMode: playerState.playMode,
      quality: playerState.quality,
      cookies,
      resolvedMedia,
      isSourceEnabled: sourceEnabled,
    });
  }, []);

  const cancelPreResolve = useCallback(() => {
    preResolveAbortRef.current?.abort();
    preResolveAbortRef.current = null;
    preResolveEpochRef.current += 1;
    resolvingPluginIdsRef.current.clear();
  }, []);

  useEffect(() => {
    const onSourceRoutesChanged = () => {
      cancelPendingPlaybackResolution();
      cancelPreResolve();
      resolvedMediaRef.current.clear();
      syncNativeQueueContext();
    };
    window.addEventListener(sourceRoutesChangedEvent, onSourceRoutesChanged);
    return () => window.removeEventListener(sourceRoutesChangedEvent, onSourceRoutesChanged);
  }, [cancelPendingPlaybackResolution, cancelPreResolve, syncNativeQueueContext]);

  const preResolveUpcomingPluginTrack = useCallback(
    (activeId: string, q: AudioQuality) => {
      // A queue/context change cancels the previous batch before we re-decide.
      cancelPreResolve();

      const playerState = usePlayerStore.getState();
      const total = playerState.queue.length;
      if (total <= 1) return;
      const curIdx =
        playerState.queueIndex >= 0
          ? playerState.queueIndex
          : playerState.queue.findIndex((t) => t.id === activeId);
      if (curIdx < 0) return;

      const isPluginTrackNeedingPreResolve = (item: Track | undefined): item is Track =>
        Boolean(
          item &&
            !item.url &&
            !item.localUri &&
            item.platform !== 'netease' &&
            item.platform !== 'qq' &&
            item.platform !== 'kugou' &&
            item.platform !== 'local' &&
            item.platform !== 'demo' &&
            !resolvedMediaRef.current.get(item.id, { quality: q }) &&
            !resolvingPluginIdsRef.current.has(item.id),
        );

      const candidates: Track[] = [];
      const maxCandidates = Math.min(5, total - 1);
      if (playerState.playMode === 'shuffle') {
        const stride = Math.max(1, Math.floor((total - 1) / maxCandidates));
        for (let step = 1; step < total && candidates.length < maxCandidates; step += 1) {
          const idx = (curIdx + step * stride) % total;
          if (idx === curIdx) continue;
          const candidate = playerState.queue[idx];
          if (isPluginTrackNeedingPreResolve(candidate) && !candidates.includes(candidate)) {
            candidates.push(candidate);
          }
        }
      }
      for (let offset = 1; offset < total && candidates.length < maxCandidates; offset += 1) {
        const candidate = playerState.queue[(curIdx + offset) % total];
        if (isPluginTrackNeedingPreResolve(candidate) && !candidates.includes(candidate)) {
          candidates.push(candidate);
        }
      }

      if (candidates.length === 0) return;

      const controller = new AbortController();
      preResolveAbortRef.current = controller;
      const epoch = preResolveEpochRef.current + 1;
      preResolveEpochRef.current = epoch;
      const deadline = Date.now() + PRE_RESOLVE_BUDGET_MS;

      candidates.forEach((c) => resolvingPluginIdsRef.current.set(c.id, epoch));

      const tasks = candidates.map((item) => async () => {
        try {
          const res = await sharedPluginManager.resolveMediaSourceWithFallback(item, q, {
            signal: controller.signal,
            timeoutMs: Math.max(1, deadline - Date.now()),
          });
          if (controller.signal.aborted || preResolveEpochRef.current !== epoch) {
            return false; // discard stale/expired result
          }
          if (res?.url) {
            const now = Date.now();
            resolvedMediaRef.current.set(item.id, {
              url: res.url,
              headers: stripCredentialHeaders(res.headers),
              quality: q,
              resolvedQuality: res.quality,
              source: res.source ?? item.platform,
              accountKey: undefined,
              acquiredAt: now,
              expiresAt: now + RESOLVED_MEDIA_TTL_MS,
            });
            return true;
          }
          return false;
        } finally {
          // Only clear the marker this batch owns; a newer batch may have re-added it.
          if (resolvingPluginIdsRef.current.get(item.id) === epoch) {
            resolvingPluginIdsRef.current.delete(item.id);
          }
        }
      });

      void runWithConcurrencyLimit(tasks, PRE_RESOLVE_CONCURRENCY)
        .then((results) => {
          if (preResolveEpochRef.current !== epoch || controller.signal.aborted) {
            return;
          }
          if (results.some(Boolean)) {
            syncNativeQueueContext();
          }
        })
        .catch(() => {});
    },
    [cancelPreResolve, syncNativeQueueContext],
  );

  const storeResolvedMedia = useCallback(
    (
      trackId: string,
      opts: {
        url: string;
        headers?: Record<string, string>;
        quality: AudioQuality;
        resolvedQuality?: AudioQuality;
        source: string;
        accountKey?: string;
        expiresAt?: number;
      },
    ) => {
      const now = Date.now();
      resolvedMediaRef.current.set(trackId, {
        url: opts.url,
        headers: stripCredentialHeaders(opts.headers),
        quality: opts.quality,
        resolvedQuality: opts.resolvedQuality ?? opts.quality,
        source: opts.source,
        accountKey: opts.accountKey,
        acquiredAt: now,
        expiresAt: streamExpiry(opts) ?? now + RESOLVED_MEDIA_TTL_MS,
      });
    },
    [],
  );

  const clearPlaybackRetry = useCallback(() => {
    recoverRetryGuardRef.current.clear();
  }, []);

  const isNonPlaybackPolicyError = useCallback((msg: string): boolean => {
    const lower = msg.toLowerCase();
    return (
      lower.includes('notallowederror') ||
      lower.includes('not allowed') ||
      lower.includes('user gesture') ||
      lower.includes('interact') ||
      lower.includes('autoplay') ||
      lower.includes('自动播放') ||
      lower.includes('轻点屏幕') ||
      lower.includes('orientation') ||
      lower.includes('屏幕方向')
    );
  }, []);

  const reportUnavailableTrack = useCallback((track: Track, issue?: PlaybackIssue) => {
    const store = usePlayerStore.getState();
    if (store.currentTrack?.id !== track.id) return;
    audioEngine.stopForSwitch();
    loadedTrackIdRef.current = null;
    playIntentRef.current = false;
    store.setIsPlaying(false);
    store.setStatusMessage(playbackNotice(issue, useAccountStore.getState().accounts.netease));
  }, []);

  const resolveAndPlayTrack = useCallback(
    async (track: Track, resumeAtSec?: number, failedSource?: string, refreshFailedSource = false) => {
      const requestId = playRequestIdRef.current + 1;
      playRequestIdRef.current = requestId;
      loadedTrackIdRef.current = null;

      // Immediately silence previous audio & drop stale native events before async resolution.
      audioEngine.stopForSwitch();

      // This invocation becomes the current playback intent; a newer invocation
      // (user switch / next / pause) aborts this one via the request id + signal.
      resolveAbortRef.current?.abort();
      const controller = new AbortController();
      resolveAbortRef.current = controller;
      const signal = controller.signal;
      playIntentRef.current = true;
      const deadline = Date.now() + RESOLVE_PLAY_BUDGET_MS;
      const remainingMs = () => Math.max(1, deadline - Date.now());

      const resumeIfNeeded = () => {
        if (resumeAtSec && resumeAtSec > 0 && stillCurrent() && playIntentRef.current) {
          void audioEngine.seek(resumeAtSec);
        }
      };

      const quality = usePlayerStore.getState().quality;
      // Re-verify the live context before acting on any in-flight resolve result:
      // a newer switch/pause (request id + signal), a track change, a quality
      // change, or an account change must discard the stale result.
      const stillCurrent = (accountKey?: string) => {
        if (playRequestIdRef.current !== requestId || signal.aborted) return false;
        const st = usePlayerStore.getState();
        if (st.currentTrack?.id !== track.id) return false;
        if (st.quality !== quality) return false;
        if (
          accountKey !== undefined &&
          accountFingerprint(useAccountStore.getState().accounts) !== accountKey
        ) {
          return false;
        }
        return true;
      };

      const rawAvailability = track.rawPluginItem as
        | { isTrial?: boolean; isPreview?: boolean; expiresAt?: number }
        | undefined;
      if (!failedSource && (track.localUri || (track.url && (
        track.platform === 'local' || track.platform === 'demo' ||
        (sourceEnabled(track.platform) && isFullStream({ ...rawAvailability, url: track.url }))
      )))) {
        resolveAbortRef.current = null;
        loadedSourceRef.current = track.localUri ? 'local' : track.platform;
        loadedTrackIdRef.current = track.id;
        setTopPlayed(recordTrackPlay(track));
        syncNativeQueueContext();
        preResolveUpcomingPluginTrack(track.id, quality);
        await audioEngine.loadAndPlay(track);
        resumeIfNeeded();
        return;
      }

      const rawItem = track.rawPluginItem as
        | { songmid?: string; mid?: string; hash?: string }
        | undefined;
      const canResolveDirect =
        (track.platform === 'netease' && /^\d+$/.test(track.id.replace(/^netease:/, ''))) ||
        (track.platform === 'qq' &&
          (Boolean(rawItem?.songmid || rawItem?.mid) ||
            /^qq:[A-Za-z0-9]{10,}$/.test(track.id))) ||
        (track.platform === 'kugou' &&
          (Boolean(rawItem?.hash) || /^kugou:[A-Fa-f0-9]{16,}$/.test(track.id)));

      const accounts = useAccountStore.getState().accounts;
      const accountKey = accountFingerprint(accounts);
      usePlayerStore.getState().setStatusMessage('正在加载…');
      const playResolved = async (stream: ResolvedMediaSource, accountBound = false) => {
        if (!stillCurrent(accountKey)) return;
        resolveAbortRef.current = null;
        loadedTrackIdRef.current = track.id;
        loadedSourceRef.current = stream.source ?? track.platform;
        storeResolvedMedia(track.id, {
          ...stream, quality, resolvedQuality: stream.quality, source: loadedSourceRef.current,
          accountKey: accountBound ? accountKey : undefined,
        });
        setTopPlayed(recordTrackPlay(track));
        const player = usePlayerStore.getState();
        if (player.statusMessage === '正在加载…') player.setStatusMessage(null);
        syncNativeQueueContext();
        preResolveUpcomingPluginTrack(track.id, quality);
        await audioEngine.loadAndPlay(track, stream);
        resumeIfNeeded();
      };

      const feedback: { issue?: PlaybackIssue } = {
        issue: sourceEnabled(track.platform) ? undefined : 'disabled',
      };
      const directLookup = async (timeoutMs: number) => {
        const attempt = new AbortController();
        try {
          return await withResolveBudget(
            () => resolveDirectPlatformTrack(track, accounts, quality, undefined, {
              signal: attempt.signal,
              onIssue: reason => { feedback.issue = reason; },
            }),
            { timeoutMs, signal },
          );
        } catch (err) {
          if (err instanceof ResolveCancelledError && !signal.aborted) feedback.issue ??= 'timeout';
          return null;
        } finally {
          attempt.abort();
        }
      };
      if (canResolveDirect && sourceEnabled(track.platform) && failedSource !== track.platform) {
        const direct = await directLookup(Math.min(6000, remainingMs()));
        if (!stillCurrent(accountKey)) return;
        if (sourceEnabled(track.platform) && isFullStream(direct)) {
          await playResolved({ ...direct, quality, source: track.platform }, true);
          return;
        }
      }

      // Give every eligible lane a chance within the switch budget; cancel the others when one wins.
      const fallback = new AbortController();
      const cancelFallback = () => fallback.abort();
      signal.addEventListener('abort', cancelFallback, { once: true });
      const options = { timeoutMs: remainingMs(), signal: fallback.signal, excludeSource: failedSource };
      const requireStream = async <T,>(pending: Promise<T | null>): Promise<T> => {
        const stream = await pending;
        if (!stream) throw new Error('No playable fallback');
        return stream;
      };
      let resolved: (ResolvedMediaSource & { accountBound?: boolean }) | null;
      try {
        resolved = await withResolveBudget(() => Promise.any([
          requireStream(sharedPluginManager.resolveMediaSourceWithFallback(track, quality, options)),
          requireStream(sharedPluginManager.rescueTrack(track, quality, options)),
          requireStream(rescueTrackAcrossPlatforms(track, accounts, quality, undefined, options)).then(stream => ({
            ...stream, quality, accountBound: true,
          })),
        ]), { timeoutMs: remainingMs(), signal }).catch(() => null);
      } finally {
        fallback.abort();
        signal.removeEventListener('abort', cancelFallback);
      }
      if (!stillCurrent(accountKey)) return;
      if (resolved) {
        await playResolved(resolved, resolved.accountBound);
        return;
      }

      const library = useLibraryStore.getState();
      const local = failedSource === localLxRoute.id ? null : await resolveLocalLx(
        track, library.albums.concat(library.playlists).flatMap(card => card.tracks), quality,
      );
      if (!stillCurrent(accountKey)) return;
      if (local) {
        await playResolved(local);
        return;
      }
      if (refreshFailedSource && remainingMs() > 1 && failedSource !== localLxRoute.id) {
        const retry = await withResolveBudget(
          () => canResolveDirect && failedSource === track.platform && sourceEnabled(track.platform)
            ? directLookup(remainingMs()).then(stream =>
                stream ? { ...stream, quality, source: track.platform } : null)
            : sharedPluginManager.resolveMediaSourceWithFallback(track, quality, {
                signal, timeoutMs: remainingMs(), onlySource: failedSource,
              }),
          { timeoutMs: remainingMs(), signal },
        ).catch(() => null);
        if (!stillCurrent(accountKey)) return;
        if (isFullStream(retry) && retry.source === failedSource) {
          await playResolved(retry, failedSource === track.platform);
          return;
        }
      }
      if (track.platform === 'netease' && sourceEnabled(track.platform) &&
          (!feedback.issue || feedback.issue === 'preview') && remainingMs() > 1) {
        const catalog = await withResolveBudget(() => neteaseCatalogIssue(track.id), {
          timeoutMs: Math.min(1500, remainingMs()), signal,
        }).catch(() => undefined);
        if (!stillCurrent(accountKey)) return;
        feedback.issue = catalog ?? feedback.issue;
      }
      resolveAbortRef.current = null;
      reportUnavailableTrack(track, feedback.issue);
    },
    [
      reportUnavailableTrack,
      preResolveUpcomingPluginTrack,
      storeResolvedMedia,
      syncNativeQueueContext,
    ],
  );

  const hydrateAndReplaceAlbumQueue = useCallback(
    (card: AlbumCard) => {
      if (card.kind === 'playlist') return;
      if (card.platform !== 'netease' && card.platform !== 'qq') return;
      if (hydratedAlbumsRef.current[card.id]?.hydrated) return;
      if (hydratingAlbumIdsRef.current.has(card.id)) return;
      hydratingAlbumIdsRef.current.add(card.id);
      void fetchFullAlbumDetails(card, useAccountStore.getState().accounts)
        .then((info) => {
          if (!info.hydrated || info.tracks.length === 0) return;
          setHydratedAlbums((prev) => ({ ...prev, [card.id]: info }));
          const st = usePlayerStore.getState();
          if (st.playbackSource === 'album' && st.currentCardId === card.id) {
            replaceQueuePreservingCurrent(info.tracks, 'album', card.id);
          }
        })
        .catch(() => {})
        .finally(() => {
          hydratingAlbumIdsRef.current.delete(card.id);
        });
    },
    [replaceQueuePreservingCurrent],
  );

  const startAlbumCardPlayback = useCallback(
    (card: AlbumCard, opts?: { openStage?: boolean; trackIndex?: number }) => {
      if (!card.tracks || card.tracks.length === 0) {
        playCardInPlace(card, 0, { openStage: false });
        return;
      }
      clearPlaybackRetry();
      const source: PlaybackSource = card.kind === 'playlist' ? 'playlist' : 'album';
      const hydrated = source === 'album' ? hydratedAlbumsRef.current[card.id] : undefined;
      const effectiveCard =
        hydrated?.hydrated && hydrated.tracks.length > 0
          ? { ...card, tracks: hydrated.tracks }
          : card;
      setStageInitialTracklistOpen(false);
      playCardInPlace(effectiveCard, opts?.trackIndex ?? 0, {
        openStage: Boolean(opts?.openStage),
        source,
      });
      const nextState = usePlayerStore.getState();
      if (nextState.currentCardId === card.id && nextState.currentTrack) {
        void resolveAndPlayTrack(nextState.currentTrack);
      }
      if (source === 'album') {
        hydrateAndReplaceAlbumQueue(card);
      }
    },
    [clearPlaybackRetry, hydrateAndReplaceAlbumQueue, playCardInPlace, resolveAndPlayTrack],
  );

  // Automatic playback on CoverFlow swipe/gravity settle MUST keep user in CoverFlow (openStage: false)
  const handleAutoPlayCard = useCallback(
    (card: AlbumCard) => {
      if (!card.tracks || card.tracks.length === 0) {
        return;
      }
      const player = usePlayerStore.getState();
      if (player.currentCardId === card.id && player.isPlaying) {
        return;
      }
      startAlbumCardPlayback(card, { openStage: false });
    },
    [startAlbumCardPlayback],
  );

  const handlePlayAllColorCards = useCallback(
    (cardsToPlay: AlbumCard[]) => {
      const combined = uniquePaletteTracks(cardsToPlay);
      if (combined.length === 0) {
        setStatusMessage('当前色调下暂无可播放曲目');
        return;
      }
      clearPlaybackRetry();
      setStageInitialTracklistOpen(false);
      playTrack(combined[0], combined, cardsToPlay[0]?.id ?? null, 'playlist');
      setLyricsOpen(true);
      void resolveAndPlayTrack(combined[0]);
      setStatusMessage(`正在连播同色系电台（共 ${combined.length} 首）`);
    },
    [clearPlaybackRetry, playTrack, resolveAndPlayTrack, setLyricsOpen, setStatusMessage],
  );

  const handlePlayCard = useCallback(
    (card: AlbumCard, opts?: { openStage?: boolean }) => {
      const shouldOpenStage = Boolean(opts?.openStage);
      if (!card.tracks || card.tracks.length === 0) {
        if (card.rawPluginItem) {
          const requestId = hydrateRequestIdRef.current + 1;
          hydrateRequestIdRef.current = requestId;
          setStatusMessage('正在加载歌单曲目...');
          void sharedPluginManager.hydrateExploreCard(card).then((hydrated) => {
            if (hydrated.tracks.length === 0) {
              if (hydrateRequestIdRef.current === requestId) {
                setStatusMessage('当前歌单暂无可播放曲目');
              }
              return;
            }
            const latestExplore = useLibraryStore.getState().exploreCards;
            setExploreCards(
              latestExplore.map((item) => (item.id === card.id ? hydrated : item)),
            );
            if (hydrateRequestIdRef.current !== requestId) {
              return;
            }
            startAlbumCardPlayback(hydrated, { openStage: shouldOpenStage });
          });
          return;
        }
        playCardInPlace(card, 0, { openStage: false });
        return;
      }

      hydrateRequestIdRef.current += 1;
      const player = usePlayerStore.getState();
      if (player.currentCardId === card.id && player.currentTrack) {
        const willPlay = !player.isPlaying;
        togglePlay();
        if (willPlay) {
          clearPlaybackRetry();
          if (shouldOpenStage) {
            setStageInitialTracklistOpen(false);
            setLyricsOpen(true);
          }
          if (loadedTrackIdRef.current === player.currentTrack.id) {
            void audioEngine.play();
          } else {
            void resolveAndPlayTrack(player.currentTrack);
          }
        } else {
          playRequestIdRef.current += 1;
          resolveAbortRef.current?.abort();
          playIntentRef.current = false;
          clearPlaybackRetry();
          void audioEngine.pause();
        }
        return;
      }

      startAlbumCardPlayback(card, { openStage: shouldOpenStage });
    },
    [
      clearPlaybackRetry,
      playCardInPlace,
      resolveAndPlayTrack,
      setExploreCards,
      setLyricsOpen,
      setStatusMessage,
      startAlbumCardPlayback,
      togglePlay,
    ],
  );

  const handleDockTogglePlay = useCallback(() => {
    const player = usePlayerStore.getState();
    if (!player.currentTrack) {
      if (activeCard) {
        handlePlayCard(activeCard);
      }
      return;
    }
    const willPlay = !player.isPlaying;
    togglePlay();
    if (willPlay) {
      clearPlaybackRetry();
      if (loadedTrackIdRef.current === player.currentTrack.id) {
        void audioEngine.play();
      } else {
        void resolveAndPlayTrack(player.currentTrack);
      }
    } else {
      playRequestIdRef.current += 1;
      resolveAbortRef.current?.abort();
      playIntentRef.current = false;
      clearPlaybackRetry();
      void audioEngine.pause();
    }
  }, [activeCard, clearPlaybackRetry, handlePlayCard, resolveAndPlayTrack, togglePlay]);

  const handleNext = useCallback(() => {
    clearPlaybackRetry();
    nextTrack();
    const track = usePlayerStore.getState().currentTrack;
    if (track) {
      void resolveAndPlayTrack(track);
    }
  }, [clearPlaybackRetry, nextTrack, resolveAndPlayTrack]);

  const handlePrev = useCallback(() => {
    clearPlaybackRetry();
    prevTrack();
    const track = usePlayerStore.getState().currentTrack;
    if (track) {
      void resolveAndPlayTrack(track);
    }
  }, [clearPlaybackRetry, prevTrack, resolveAndPlayTrack]);

  const handleRandomPick = useCallback(() => {
    if (visibleCards.length === 0) {
      return;
    }
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
      spinTimerRef.current = null;
    }

    const targetIndex = useLibraryStore.getState().pickRandomCard();
    const chosenCard = visibleCards[targetIndex];
    if (!chosenCard) {
      return;
    }

    if (visibleCards.length <= 2) {
      handlePlayCard(chosenCard);
      return;
    }

    // Brief inertial multi-step glide before settling and playing in place.
    const hopIndices = [
      (safeIndex + 1) % visibleCards.length,
      (safeIndex + 2) % visibleCards.length,
      targetIndex,
    ];
    let step = 0;
    const tick = () => {
      setActiveIndex(hopIndices[step]);
      step += 1;
      if (step < hopIndices.length) {
        spinTimerRef.current = window.setTimeout(tick, 95);
      } else {
        spinTimerRef.current = null;
        if (!chosenCard.tracks || chosenCard.tracks.length === 0) {
          playCardInPlace(chosenCard, 0, { openStage: false });
          return;
        }
        startAlbumCardPlayback(chosenCard, { openStage: false });
      }
    };
    tick();
  }, [handlePlayCard, playCardInPlace, safeIndex, setActiveIndex, startAlbumCardPlayback, visibleCards]);

  const loadExplore = useCallback((manual: boolean) => {
    const request = ++exploreRequestRef.current;
    const showChart = sourceScope === 'all' || sourceScope === 'netease';
    const chartId = 'explore:netease:hot';
    let pending = Number(showChart) + Number(Boolean(enabledPluginKey));
    let refreshed = 0;
    const publish = (cards: AlbumCard[], chart: boolean) => {
      if (request !== exploreRequestRef.current) return;
      const previous = useLibraryStore.getState().exploreCards;
      const other = previous.filter(card => (card.id === chartId) !== chart);
      const next = chart ? [...cards, ...other] : [...other, ...cards];
      refreshed += cards.length;
      if (cards.length || !manual) setExploreCards(next);
      if (--pending === 0 && manual) {
        const count = useLibraryStore.getState().exploreCards.length;
        setStatusMessage(refreshed ? '探索歌单已加载 · ' + count : '未获取到新歌单，请检查网络或音源');
      }
    };
    if (!manual) setExploreCards([]);
    if (showChart) {
      void fetchPublicChart().then(card => publish([card], true), () => publish([], true));
    }
    if (enabledPluginKey) {
      void sharedPluginManager.getExploreSheets(sourceScope)
        .then(cards => publish(cards, false), () => publish([], false));
    }
    if (!pending && manual) setStatusMessage('当前来源暂无探索歌单');
  }, [enabledPluginKey, sourceScope, setExploreCards, setStatusMessage]);

  const handleRefresh = useCallback(() => {
    if (activeTab === 'explore') loadExplore(true);
    else setStatusMessage('已同步当前曲库视图');
  }, [activeTab, loadExplore, setStatusMessage]);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const store = usePlayerStore.getState();
      const targetDuration = store.duration > 0 ? store.duration : currentTrack?.duration ?? 0;
      const clamped = targetDuration > 0 ? Math.min(Math.max(0, timeSec), targetDuration) : Math.max(0, timeSec);
      store.setProgress(clamped, targetDuration);
      void audioEngine.seek(clamped);
    },
    [currentTrack],
  );

  const handleSelectQueueTrack = useCallback(
    (
      track: Track,
      list: Track[],
      _index: number,
      cardId?: string | null,
      openStage = true,
    ) => {
      clearPlaybackRetry();
      setStageInitialTracklistOpen(false);
      const lib = useLibraryStore.getState();
      const matchedCard = cardId
        ? lib.playlists.find((c) => c.id === cardId) ??
          lib.albums.find((c) => c.id === cardId) ??
          lib.exploreCards.find((c) => c.id === cardId)
        : undefined;
      const source: PlaybackSource =
        matchedCard?.kind === 'playlist' ? 'playlist' : cardId ? 'album' : 'playlist';
      playTrack(track, list, cardId, source);
      if (openStage) {
        setLyricsOpen(true);
      }
      void resolveAndPlayTrack(track);
    },
    [clearPlaybackRetry, playTrack, resolveAndPlayTrack, setLyricsOpen],
  );

  const handleAddToQueue = useCallback(
    (track: Track) => {
      const store = usePlayerStore.getState();
      if (store.queue.some((item) => item.id === track.id)) {
        setStatusMessage(`「${track.title}」已在播放队列中`);
        return;
      }
      usePlayerStore.setState({ queue: [...store.queue, track] });
      setStatusMessage(`已将「${track.title}」加入播放队列`);
    },
    [setStatusMessage],
  );

  const handleAddAllToQueue = useCallback(
    (tracksToAdd: Track[]) => {
      if (tracksToAdd.length === 0) return;
      const store = usePlayerStore.getState();
      const existing = new Set(store.queue.map((t) => t.id));
      const fresh = tracksToAdd.filter((t) => !existing.has(t.id));
      if (fresh.length === 0) {
        setStatusMessage('专辑曲目均已在播放队列中');
        return;
      }
      usePlayerStore.setState({ queue: [...store.queue, ...fresh] });
      setStatusMessage(`已将 ${fresh.length} 首曲目加入播放队列`);
    },
    [setStatusMessage],
  );

  const handlePlayAlbumTrackAndOpenStage = useCallback(
    (track: Track, list: Track[], cardId?: string | null) => {
      clearPlaybackRetry();
      setStageInitialTracklistOpen(false);
      const targetId = cardId ?? detailAlbumRef.current?.id ?? null;
      const source: PlaybackSource =
        detailAlbumRef.current?.kind === 'playlist' ? 'playlist' : 'album';
      playTrack(track, list, targetId, source);
      void resolveAndPlayTrack(track);
      setLyricsOpen(true);
    },
    [clearPlaybackRetry, playTrack, resolveAndPlayTrack, setLyricsOpen],
  );

  const handleShuffleAlbumAndOpenStage = useCallback(
    (list: Track[], cardId?: string | null) => {
      if (list.length === 0) return;
      clearPlaybackRetry();
      setStageInitialTracklistOpen(false);
      const shuffled = [...list];
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const targetId = cardId ?? detailAlbumRef.current?.id ?? null;
      const source: PlaybackSource =
        detailAlbumRef.current?.kind === 'playlist' ? 'playlist' : 'album';
      playTrack(shuffled[0], shuffled, targetId, source);
      void resolveAndPlayTrack(shuffled[0]);
      setLyricsOpen(true);
    },
    [clearPlaybackRetry, playTrack, resolveAndPlayTrack, setLyricsOpen],
  );

  const handleBookmarkTrack = useCallback(
    (track: Track) => {
      const nowLiked = toggleFavoriteTrack(track);
      const isCloudTrack =
        track.platform === 'netease' || track.platform === 'qq' || track.platform === 'kugou';
      if (!isCloudTrack) {
        setStatusMessage(
          nowLiked ? `已收藏「${track.title}」到本地我喜欢` : `已取消收藏「${track.title}」`,
        );
        return;
      }

      setStatusMessage(
        nowLiked
          ? `已收藏「${track.title}」，正在同步到平台歌单...`
          : `已取消收藏「${track.title}」，正在同步...`,
      );
      void syncPlatformTrackFavorite(track, nowLiked, useAccountStore.getState().accounts)
        .then((res) => {
          const label = res.platformLabel || '对应平台';
          const plName = res.playlistName || '我喜欢的音乐';
          if (res.synced) {
            setStatusMessage(
              nowLiked
                ? `已同步收藏「${track.title}」到${label}「${plName}」`
                : `已从${label}「${plName}」移除「${track.title}」`,
            );
          } else if (res.reason === 'auth-required') {
            const hint = res.error || `登录${label}后可同步云端`;
            setStatusMessage(
              nowLiked
                ? `已收藏到本地「我喜欢的音乐」（${hint}）`
                : `已取消本地收藏（${hint}）`,
            );
          } else {
            const detail = res.error ? `：${res.error}` : '';
            setStatusMessage(
              nowLiked
                ? `已收藏到本地「我喜欢的音乐」（${label}云端同步未完成${detail}）`
                : `已取消本地收藏（${label}云端同步未完成${detail}）`,
            );
          }
        })
        .catch(() => {
          setStatusMessage(
            nowLiked
              ? `已收藏到本地「我喜欢的音乐」（云端同步失败）`
              : `已取消本地收藏（云端同步失败）`,
          );
        });
    },
    [setStatusMessage, toggleFavoriteTrack],
  );

  const handleSyncedPlaylist = useCallback(
    (card: AlbumCard) => {
      addOrUpdatePlaylist(card);
      setActiveTab('playlists');
      const visible = useLibraryStore.getState().getVisibleCards();
      const idx = visible.findIndex((item) => item.id === card.id);
      setActiveIndex(idx >= 0 ? idx : 0);
    },
    [addOrUpdatePlaylist, setActiveIndex, setActiveTab],
  );

  const handleResyncedPlaylist = useCallback(
    (card: AlbumCard) => {
      addOrUpdatePlaylist(card);
      const player = usePlayerStore.getState();
      const playbackPatch = reconcilePlaylistResyncPlayback(card.id, card.tracks, {
        currentCardId: player.currentCardId,
        currentTrack: player.currentTrack,
        queue: player.queue,
        queueIndex: player.queueIndex,
      });
      if (playbackPatch) {
        usePlayerStore.setState(playbackPatch);
      }
    },
    [addOrUpdatePlaylist],
  );

  const handleHapticTick = useCallback((speedCardsPerSec?: number) => {
    audioEngine.hapticTick(speedCardsPerSec);
  }, []);

  const handleUserTouchInterrupt = useCallback(() => {
    audioEngine.warmMechanicalAudio();
    gravityVelocityRef.current = 0;
    gravityCalibratorRef.current.reset();
  }, []);

  const handleOpenSources = useCallback(() => setPluginModalOpen(true), [setPluginModalOpen]);
  const handleExpandLyrics = useCallback(() => setLyricsOpen(true), [setLyricsOpen]);
  const handleOpenQueue = useCallback(() => setQueueOpen(true), [setQueueOpen]);
  const handleScrubIndex = useCallback(
    (idx: number) => {
      if (idx !== useLibraryStore.getState().activeIndex) {
        setActiveIndex(idx);
      }
    },
    [setActiveIndex],
  );

  const handleAccountConnected = useCallback(
    (account: PlatformAccount, syncResult?: PlatformSyncResult) => {
      const acceptedAccount = syncResult?.account ?? account;
      const liveAccount = useAccountStore.getState().accounts[acceptedAccount.platform];
      if (liveAccount && !isSamePlatformAccount(liveAccount, acceptedAccount)) {
        return;
      }
      accountSyncGuardRef.current?.noteConnection(acceptedAccount);
      setAccount(acceptedAccount);
      if (syncResult) {
        if (usePlayerStore.getState().currentTrack?.platform === 'demo') {
          playRequestIdRef.current += 1;
          resolveAbortRef.current?.abort();
          loadedTrackIdRef.current = null;
          void audioEngine.stopForSwitch();
          usePlayerStore.setState({
            currentTrack: null,
            currentCardId: null,
            queue: [],
            queueIndex: -1,
            isPlaying: false,
            currentTime: 0,
            duration: 0,
          });
          syncNativeQueueContext(true);
        }
        syncPlatformLibrary(acceptedAccount.platform, syncResult.playlists, syncResult.albums, Boolean(liveAccount && syncResult.account.syncWarning));
        setActiveTab('albums');
        setStatusMessage(
          syncResult.account.syncWarning?.startsWith(KUGOU_VERIFICATION_REQUIRED) ? null :
          syncResult.account.syncWarning || `已同步 ${acceptedAccount.nickname}：${syncResult.playlists.length} 个歌单 · ${syncResult.trackCount} 首曲目`,
        );
      } else {
        setStatusMessage(`已连接 ${acceptedAccount.nickname}`);
      }
    },
    [setAccount, setActiveTab, setStatusMessage, syncNativeQueueContext, syncPlatformLibrary],
  );

  const handleAccountSynced = useCallback(
    (syncResult: PlatformSyncResult) => {
      const platform = syncResult.account.platform;
      const liveAccount = useAccountStore.getState().accounts[platform];
      if (!liveAccount || !isSameAccountSession(liveAccount, syncResult.account)) {
        return;
      }
      const previousSyncedAt = liveAccount.lastSyncedAt ?? 0;
      const nextSyncedAt = syncResult.account.lastSyncedAt ?? 0;
      if (previousSyncedAt > 0 && nextSyncedAt > 0 && nextSyncedAt < previousSyncedAt) {
        return;
      }
      accountSyncGuardRef.current?.noteExternalSyncApplied(syncResult.account);
      setAccount(syncResult.account);
      if (usePlayerStore.getState().currentTrack?.platform === 'demo') {
        playRequestIdRef.current += 1;
        resolveAbortRef.current?.abort();
        loadedTrackIdRef.current = null;
        void audioEngine.stopForSwitch();
        usePlayerStore.setState({
          currentTrack: null,
          currentCardId: null,
          queue: [],
          queueIndex: -1,
          isPlaying: false,
          currentTime: 0,
          duration: 0,
        });
        syncNativeQueueContext(true);
      }
      syncPlatformLibrary(
        syncResult.account.platform,
        syncResult.playlists,
        syncResult.albums,
        Boolean(syncResult.account.syncWarning),
      );
      setStatusMessage(
        syncResult.account.syncWarning?.startsWith(KUGOU_VERIFICATION_REQUIRED) ? null :
        syncResult.account.syncWarning || `已同步 ${syncResult.account.nickname}：${syncResult.playlists.length} 个歌单 · ${syncResult.trackCount} 首曲目`,
      );
    },
    [setAccount, setStatusMessage, syncNativeQueueContext, syncPlatformLibrary],
  );

  const handleAccountLogout = useCallback(
    (platform: CloudPlatformId) => {
      if (platform === 'kugou') clearKuGouVerification();
      accountSyncGuardRef.current?.noteLogout(platform);
      void audioEngine.clearPlatformWebSession(platform);
      removeAccount(platform);
      removePlatformLibrary(platform);
      setDetailAlbum((prev) => (prev?.platform === platform ? null : prev));
      if (useLibraryStore.getState().sourceScope === platform) {
        setSourceScope('all');
      }
      setStatusMessage('已退出该平台账号并清理同步数据');
    },
    [removeAccount, removePlatformLibrary, setSourceScope, setStatusMessage],
  );

  const handleChangeQuality = useCallback(
    (nextQuality: AudioQuality) => {
      setQuality(nextQuality);
      setStatusMessage(`已切换至${getQualityLabel(nextQuality)}（下一首或重新播放生效）`);
    },
    [setQuality, setStatusMessage],
  );

  const handleSetVinylMode = useCallback(
    (vinyl: boolean) => {
      if (vinyl !== usePlayerStore.getState().vinylMode) {
        toggleVinylMode();
      }
    },
    [toggleVinylMode],
  );

  // Defer until the plugin list is loaded, skipping StrictMode's discarded mount.
  useEffect(() => {
    const timer = window.setTimeout(() => loadExplore(false), 0);
    return () => {
      window.clearTimeout(timer);
      exploreRequestRef.current++;
    };
  }, [loadExplore]);

  // Hydrate remote track lyrics when full-screen lyrics, Album Wall, or StandBy mode opens on a track lacking rawLrc.
  useEffect(() => {
    if ((!lyricsOpen && !wallView && !standbyOpen) || !currentTrack || currentTrack.rawLrc) {
      return;
    }
    if (hydratedLyrics[currentTrack.id]) {
      return;
    }
    const targetTrack = currentTrack;
    let cancelled = false;
    setLyricsLoadingId(targetTrack.id);
    void (async () => {
      const directLrc = await fetchDirectPlatformLyric(
        targetTrack,
        useAccountStore.getState().accounts,
      ).catch(() => null);
      if (directLrc && directLrc.trim()) {
        return directLrc;
      }
      return sharedPluginManager.getLyric(targetTrack).catch(() => null);
    })()
      .then((lrc) => {
        if (!cancelled && lrc && lrc.trim()) {
          setHydratedLyrics((prev) => ({ ...prev, [targetTrack.id]: lrc }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLyricsLoadingId((prev) => (prev === targetTrack.id ? null : prev));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentTrack, hydratedLyrics, lyricsOpen, standbyOpen, wallView]);

  // Keep native ExoPlayer MediaSession queue, playMode, quality & cookies synced for background playback
  useEffect(() => {
    // Queue, account, or quality change invalidates any in-flight pre-resolve batch
    // so old results can never be handed to native as a fresh direct URL.
    cancelPreResolve();
    syncNativeQueueContext();
  }, [accounts, cancelPreResolve, playMode, quality, queue, queueIndex, plugins, syncNativeQueueContext]);

  // Sync audioEngine events into Zustand player store + recover state when returning or recreating from background.
  useEffect(() => {
    const buildLibraryTrackIndex = (): {
      tracksById: Map<string, Track>;
      cardIdByTrackId: Map<string, string>;
    } => {
      const lib = useLibraryStore.getState();
      const tracksById = new Map<string, Track>();
      const cardIdByTrackId = new Map<string, string>();
      const indexCards = (cards: AlbumCard[]) => {
        for (const card of cards) {
          for (const t of card.tracks) {
            if (!tracksById.has(t.id)) {
              tracksById.set(t.id, t);
            }
            if (!cardIdByTrackId.has(t.id)) {
              cardIdByTrackId.set(t.id, card.id);
            }
          }
        }
      };
      indexCards(lib.albums);
      indexCards(lib.playlists);
      indexCards(lib.exploreCards);
      return { tracksById, cardIdByTrackId };
    };

    const hydrateTrackFromNativePayload = (
      payload: NativeQueueTrackPayload,
      tracksById: Map<string, Track>,
    ): Track => {
      if (payload.directUrl) {
        const st = usePlayerStore.getState();
        const platform = payload.platform || 'local';
        const cloud = platform === 'netease' || platform === 'qq' || platform === 'kugou';
        const nativeQuality = payload.directUrlQuality;
        const quality: AudioQuality =
          nativeQuality === 'super' ||
          nativeQuality === 'high' ||
          nativeQuality === 'standard' ||
          nativeQuality === 'low'
            ? nativeQuality
            : st.quality;
        const expiresAt =
          typeof payload.directUrlExpiresAt === 'number' &&
          Number.isFinite(payload.directUrlExpiresAt) &&
          payload.directUrlExpiresAt > 0
            ? payload.directUrlExpiresAt
            : Number.POSITIVE_INFINITY;
        storeResolvedMedia(payload.id, {
          url: payload.directUrl,
          headers: payload.headers,
          quality,
          resolvedQuality: quality,
          source: payload.directUrlSource || platform,
          accountKey: cloud ? accountFingerprint(useAccountStore.getState().accounts) : undefined,
          expiresAt,
        });
      }
      const existing = tracksById.get(payload.id);
      if (existing) {
        return existing;
      }
      return {
        id: payload.id,
        title: payload.title || '未知曲目',
        artist: payload.artist || '未知歌手',
        album: payload.album || '',
        artwork: payload.artwork || '',
        duration:
          typeof payload.duration === 'number' && Number.isFinite(payload.duration)
            ? payload.duration
            : 0,
        platform: (payload.platform || 'local') as Track['platform'],
        url: payload.directUrl || undefined,
        headers: payload.headers,
        rawPluginItem:
          payload.songmid || payload.hash
            ? {
                ...(payload.songmid ? { songmid: payload.songmid } : {}),
                ...(payload.hash ? { hash: payload.hash } : {}),
              }
            : undefined,
      };
    };

    const parseNativePlayMode = (raw?: string): PlayMode | undefined =>
      raw === 'sequence' || raw === 'loop-one' || raw === 'shuffle' ? raw : undefined;

    const applyNativeTrackSync = (
      trackId: string,
      nativeIdx: number,
      playingOverride?: boolean,
    ) => {
      const store = usePlayerStore.getState();
      const idx =
        nativeIdx >= 0 && nativeIdx < store.queue.length
          ? nativeIdx
          : store.queue.findIndex((item) => item.id === trackId);
      const nextItem = idx >= 0 ? store.queue[idx] : store.queue.find((item) => item.id === trackId);
      if (!nextItem) return;
      if (loadedTrackIdRef.current !== nextItem.id) loadedSourceRef.current = nextItem.platform;
      loadedTrackIdRef.current = nextItem.id;
      const resolvedPlaying =
        typeof playingOverride === 'boolean' ? playingOverride : true;
      if (store.currentTrack?.id !== nextItem.id || store.queueIndex !== idx) {
        usePlayerStore.setState({
          queueIndex: idx,
          currentTrack: nextItem,
          currentTime: 0,
          duration: Number.isFinite(nextItem.duration) && nextItem.duration > 0 ? nextItem.duration : 0,
          isPlaying: resolvedPlaying,
          statusMessage: null,
        });
        setTopPlayed(recordTrackPlay(nextItem));
      } else if (typeof playingOverride === 'boolean' && store.isPlaying !== playingOverride) {
        usePlayerStore.setState({ isPlaying: playingOverride });
      }
      preResolveUpcomingPluginTrack(nextItem.id, store.quality);
    };

    const applyNativeSnapshot = (st: VinylAudioNativeState | null) => {
      if (!st) return;
      const store = usePlayerStore.getState();
      const modePatch = parseNativePlayMode(st.playMode);
      const rawPayloads =
        Array.isArray(st.queue) && st.queue.length > 0
          ? st.queue
          : st.activeTrack
            ? [st.activeTrack]
            : [];

      if (store.queue.length === 0 && rawPayloads.length > 0) {
        const { tracksById, cardIdByTrackId } = buildLibraryTrackIndex();
        const hydratedQueue = rawPayloads.map((p) =>
          hydrateTrackFromNativePayload(p, tracksById),
        );
        let idx =
          typeof st.queueIndex === 'number' &&
          st.queueIndex >= 0 &&
          st.queueIndex < hydratedQueue.length
            ? st.queueIndex
            : st.trackId
              ? hydratedQueue.findIndex((t) => t.id === st.trackId)
              : 0;
        if (idx < 0) idx = 0;
        const activeItem = hydratedQueue[idx];
        if (!activeItem) return;
        syncQueueActiveRef.current = true;
        loadedTrackIdRef.current = activeItem.id;
        usePlayerStore.setState({
          queue: hydratedQueue,
          queueIndex: idx,
          currentTrack: activeItem,
          currentCardId: cardIdByTrackId.get(activeItem.id) ?? store.currentCardId,
          isPlaying: Boolean(st.isPlaying),
          currentTime: Number.isFinite(st.currentTime) && st.currentTime >= 0 ? st.currentTime : 0,
          duration:
            Number.isFinite(st.duration) && st.duration > 0
              ? st.duration
              : Number.isFinite(activeItem.duration)
                ? activeItem.duration
                : 0,
          ...(modePatch ? { playMode: modePatch } : {}),
          statusMessage: null,
        });
        preResolveUpcomingPluginTrack(activeItem.id, usePlayerStore.getState().quality);
        return;
      }

      if (st.trackId) {
        applyNativeTrackSync(
          st.trackId,
          typeof st.queueIndex === 'number' ? st.queueIndex : -1,
          Boolean(st.isPlaying),
        );
      } else {
        store.setIsPlaying(Boolean(st.isPlaying));
      }
      if (modePatch && usePlayerStore.getState().playMode !== modePatch) {
        usePlayerStore.setState({ playMode: modePatch });
      }
      if (Number.isFinite(st.currentTime)) {
        const currentStore = usePlayerStore.getState();
        currentStore.setProgress(st.currentTime, st.duration || currentStore.duration);
      }
    };

    let mounted = true;
    void audioEngine.getNativeState().then((st) => {
      if (!mounted) return;
      applyNativeSnapshot(st);
    });

    const offTime = audioEngine.onTimeUpdate(({ currentTime: t, duration: d }) => {
      usePlayerStore.getState().setProgress(t, d);
    });
    const offState = audioEngine.onStateChange((playing) => {
      usePlayerStore.getState().setIsPlaying(playing);
    });
    const offTrackChanged = audioEngine.onTrackChanged(({ trackId, queueIndex: nativeIdx }) => {
      if (usePlayerStore.getState().queue.length === 0) {
        void audioEngine.getNativeState().then((st) => {
          if (mounted) applyNativeSnapshot(st);
        });
        return;
      }
      applyNativeTrackSync(trackId, nativeIdx);
    });
    const offEnded = audioEngine.onEnded(() => {
      const store = usePlayerStore.getState();
      if (store.sleepTimerMode === 'end-of-album' && store.queueIndex >= store.queue.length - 1) {
        store.clearSleepTimer();
        playIntentRef.current = false;
        store.setIsPlaying(false);
        void audioEngine.pause();
        void audioEngine.setPlaybackVolume(1);
        store.setStatusMessage('本张专辑已播完，已自动暂停');
        return;
      }
      if (store.playMode === 'loop-one' && store.currentTrack) {
        store.setProgress(0, store.duration);
        void audioEngine.seek(0);
        void audioEngine.play();
        return;
      }
      store.nextTrack();
      const nextItem = usePlayerStore.getState().currentTrack;
      if (nextItem) {
        void resolveAndPlayTrack(nextItem);
      }
    });
    const offError = audioEngine.onError((msg) => {
      const store = usePlayerStore.getState();
      if (isNonPlaybackPolicyError(msg)) {
        store.setStatusMessage(msg);
        return;
      }

      const native = isNativeAndroid();
      if (native && !isNativeStallMessage(msg)) return;

      const activeTrack = store.currentTrack;
      const isLoaded = activeTrack != null && loadedTrackIdRef.current === activeTrack.id;
      if (isLoaded && playIntentRef.current) {
        if ((!native || (document.visibilityState === 'visible' && isNativeRecoveryMessage(msg))) &&
          !activeTrack.localUri && activeTrack.platform !== 'local' && activeTrack.platform !== 'demo' &&
          recoverRetryGuardRef.current.canRetry(activeTrack.id)) {
          recoverRetryGuardRef.current.markRetried(activeTrack.id);
          void resolveAndPlayTrack(activeTrack, store.currentTime, loadedSourceRef.current,
            isRecoverablePlaybackError(msg));
          return;
        }
        reportUnavailableTrack(activeTrack);
        return;
      }
      store.setStatusMessage(msg);
    });

    const onVisibilitySync = () => {
      if (document.visibilityState !== 'visible') return;
      void audioEngine.getNativeState().then((st) => {
        if (!mounted) return;
        applyNativeSnapshot(st);
      });
    };
    document.addEventListener('visibilitychange', onVisibilitySync);

    return () => {
      mounted = false;
      offTime();
      offState();
      offTrackChanged();
      offEnded();
      offError();
      document.removeEventListener('visibilitychange', onVisibilitySync);
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, [
    reportUnavailableTrack,
    isNonPlaybackPolicyError,
    preResolveUpcomingPluginTrack,
    resolveAndPlayTrack,
    storeResolvedMedia,
  ]);

  // Auto-enter minimalist immersive mode after 5s of inactivity during CoverFlow playback
  // (hides top HUD & side pills while keeping the bottom-center Apple Liquid Glass dock visible).
  useEffect(() => {
    const canAutoHide =
      isPlaying &&
      !splashOpen &&
      !wallView &&
      !detailAlbum &&
      activeTab !== 'palette' &&
      activeTab !== 'explore' &&
      !lyricsOpen &&
      !audioSettingsOpen &&
      !pluginModalOpen &&
      !searchOpen &&
      !queueOpen;

    if (!canAutoHide) {
      setImmersiveHud(false);
      return;
    }

    let timer: number | null = null;
    const scheduleHide = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        setImmersiveHud(true);
      }, 5000);
    };

    const wakeHud = (ev: Event) => {
      // Let Dynamic Island click handlers complete before expanding the dock (prevents pointerdown unmount race)
      const target = ev.target as HTMLElement | null;
      if (target?.closest?.('[data-testid="bottom-liquid-dock"]')) {
        scheduleHide();
        return;
      }
      setImmersiveHud(false);
      scheduleHide();
    };

    scheduleHide();
    window.addEventListener('pointerdown', wakeHud, { passive: true });
    window.addEventListener('wheel', wakeHud, { passive: true });
    window.addEventListener('keydown', wakeHud);

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      window.removeEventListener('pointerdown', wakeHud);
      window.removeEventListener('wheel', wakeHud);
      window.removeEventListener('keydown', wakeHud);
    };
  }, [activeTab, audioSettingsOpen, detailAlbum, isPlaying, lyricsOpen, pluginModalOpen, queueOpen, searchOpen, splashOpen, wallView]);

  const gravitySensorActive =
    gravitySwitchEnabled &&
    !splashOpen &&
    !wallView &&
    !detailAlbum &&
    activeTab !== 'palette' &&
    activeTab !== 'explore' &&
    !pluginModalOpen &&
    !searchOpen &&
    !queueOpen &&
    !lyricsOpen;

  // Continuous zero-calibrated gravity tilt mode: maps tilt angle smoothly to CoverFlow glide speed (cards/sec).
  useEffect(() => {
    gravityCalibratorRef.current.reset();
    gravityVelocityRef.current = 0;

    if (!gravitySensorActive) {
      void audioEngine.setGravitySensor(false);
      return;
    }

    const handleTiltDegrees = (tiltDeg: number, resetBaseline?: boolean) => {
      if (resetBaseline) {
        gravityVelocityRef.current = 0;
        gravityCalibratorRef.current.reset();
        return;
      }
      if (!Number.isFinite(tiltDeg)) {
        gravityVelocityRef.current = 0;
        return;
      }
      const lib = useLibraryStore.getState();
      const player = usePlayerStore.getState();
      if (
        splashOpenRef.current ||
        lib.wallView ||
        detailAlbumRef.current !== null ||
        lib.activeTab === 'palette' ||
        lib.activeTab === 'explore' ||
        lib.pluginModalOpen ||
        lib.searchOpen ||
        lib.queueOpen ||
        player.lyricsOpen
      ) {
        gravityVelocityRef.current = 0;
        gravityCalibratorRef.current.reset();
        return;
      }

      gravityVelocityRef.current = gravityCalibratorRef.current.update(tiltDeg);
    };

    const onVisibilityChange = () => {
      gravityVelocityRef.current = 0;
      gravityCalibratorRef.current.reset();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    void audioEngine.setGravitySensor(true);
    const offNative = audioEngine.onGravityTilt(handleTiltDegrees);

    // Avoid dual-sensor collision on Android WebView: only listen to DOM deviceorientation on non-native web
    const useDomFallback = !isNativeAndroid();
    const onDeviceOrientation = (ev: DeviceOrientationEvent) => {
      const isLandscape = window.innerWidth >= window.innerHeight;
      const angle = isLandscape
        ? (typeof ev.beta === 'number' ? ev.beta : 0)
        : (typeof ev.gamma === 'number' ? ev.gamma : 0);
      if (Number.isFinite(angle)) {
        handleTiltDegrees(angle);
      }
    };
    if (useDomFallback) {
      window.addEventListener('deviceorientation', onDeviceOrientation);
    }

    return () => {
      offNative();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (useDomFallback) {
        window.removeEventListener('deviceorientation', onDeviceOrientation);
      }
      gravityVelocityRef.current = 0;
      gravityCalibratorRef.current.reset();
      void audioEngine.setGravitySensor(false);
    };
  }, [gravitySensorActive]);

  // Keep screen awake whenever staying on the FullScreen playback stage, StandBy mode, or actively playing
  const shouldKeepScreenOn = !splashOpen && (lyricsOpen || standbyOpen || isPlaying);
  useEffect(() => {
    void audioEngine.setKeepScreenOn(shouldKeepScreenOn);
  }, [shouldKeepScreenOn]);

  // Read runtime app version & auto-restore from native SharedPreferences mirror if WebView storage is empty
  useEffect(() => {
    let pending: number | undefined;
    const unsubscribe = onStorageError(({ operation, reason, message }) => {
      if (operation !== 'write') return;
      // Store callbacks can still emit a success toast in this tick.
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        setStatusMessage(reason === 'quota' ? '本地空间不足，改动未保存，请清理空间后重试' : message);
      }, 0);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(pending);
    };
  }, [setStatusMessage]);

  const scheduleMirrorBackup = useCallback(() => {
    if (mirrorBackupTimerRef.current !== null) {
      window.clearTimeout(mirrorBackupTimerRef.current);
    }
    mirrorBackupTimerRef.current = window.setTimeout(() => {
      mirrorBackupTimerRef.current = null;
      void syncBackupToNativeMirror();
    }, 1500);
  }, []);

  useEffect(() => {
    return () => {
      if (mirrorBackupTimerRef.current !== null) {
        window.clearTimeout(mirrorBackupTimerRef.current);
        mirrorBackupTimerRef.current = null;
      }
    };
  }, []);

  const applyStoredAppSettings = useCallback(() => {
    const settings = readRestoredAppSettings();
    // Invalidate any in-flight cache stats response so it cannot restore stale limits/usage.
    cacheStatsRequestIdRef.current += 1;
    setAutoCheckUpdate(settings.autoCheckUpdate);
    setCacheLimitMb(settings.cacheLimitMb);
    usePlayerStore.setState({
      showLyricTranslation: settings.showLyricTranslation,
      lyricOffsetSec: settings.lyricOffsetSec,
    });
    void audioEngine.setAudioCacheLimit(settings.cacheLimitMb);
    return settings;
  }, []);

  // External backup imports refresh App-owned cached settings immediately.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBackupApplied = () => {
      backupAppliedEventSeqRef.current += 1;
      applyStoredAppSettings();
    };
    window.addEventListener(BACKUP_APPLIED_EVENT, handleBackupApplied);
    return () => {
      window.removeEventListener(BACKUP_APPLIED_EVENT, handleBackupApplied);
    };
  }, [applyStoredAppSettings]);

  useEffect(() => {
    void getRuntimeAppVersion().then((info) => {
      if (info.versionName) setAppVersion(info.versionName);
    });
    let cancelled = false;
    let restorePromise = mirrorRestorePromiseRef.current;
    if (!restorePromise) {
      mirrorRestoreStartSeqRef.current = backupAppliedEventSeqRef.current;
      restorePromise = restoreFromNativeMirrorIfEmpty().catch(() => false);
      mirrorRestorePromiseRef.current = restorePromise;
    }
    void restorePromise.then((restored) => {
      if (cancelled) return;
      if (restored) {
        if (backupAppliedEventSeqRef.current === mirrorRestoreStartSeqRef.current) {
          applyStoredAppSettings();
        }
        setStatusMessage('已自动恢复本地账号与同步曲库');
      }
      mirrorReadyRef.current = true;
      if (mirrorPendingBackupRef.current) {
        mirrorPendingBackupRef.current = false;
        scheduleMirrorBackup();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [applyStoredAppSettings, scheduleMirrorBackup, setStatusMessage]);

  // Debounced native mirror backup whenever accounts/playlists/albums/settings change
  useEffect(() => {
    if (!mirrorReadyRef.current) {
      mirrorPendingBackupRef.current = true;
      return;
    }
    scheduleMirrorBackup();
    return () => {
      if (mirrorBackupTimerRef.current !== null) {
        window.clearTimeout(mirrorBackupTimerRef.current);
        mirrorBackupTimerRef.current = null;
      }
    };
  }, [
    accounts,
    albums,
    audioEffects,
    autoCheckUpdate,
    cacheLimitMb,
    gravitySwitchEnabled,
    lyricOffsetSec,
    orientationLocked,
    playlists,
    plugins,
    quality,
    scheduleMirrorBackup,
    showLyricTranslation,
    stageBackdropStyle,
    stagePlayerTheme,
    wheelSoundEnabled,
  ]);

  // Refresh audio cache stats when opening audio settings or brand menu
  useEffect(() => {
    cacheStatsRequestIdRef.current += 1;
    const requestId = cacheStatsRequestIdRef.current;
    if (!audioSettingsOpen && !brandMenuOpen) return;
    let active = true;
    void audioEngine
      .getAudioCacheStats()
      .then((stats) => {
        if (!active || cacheStatsRequestIdRef.current !== requestId) return;
        setCacheUsedMb(stats.usedBytes / (1024 * 1024));
        if (stats.limitBytes > 0) {
          setCacheLimitMb(Math.round(stats.limitBytes / (1024 * 1024)));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [audioSettingsOpen, brandMenuOpen]);

  const showNotice = Boolean(noticePending && autoCheckUpdate && releaseInfo?.hasUpdate &&
    !splashOpen && !brandMenuOpen && !standbyOpen && !pluginModalOpen && !audioSettingsOpen &&
    !searchOpen && !queueOpen && !downloadState);

  // Update checker & installer handlers
  const handleCheckUpdate = useCallback(
    async (silent = false) => {
      const id = ++updateCheckId.current;
      if (!silent) {
        setNoticePending(false);
        setCheckingUpdate(true);
        setUpdateError(null);
      }
      try {
        const res = await checkLatestRelease(appVersion);
        if (id !== updateCheckId.current) return;
        setReleaseInfo(res);
        setUpdateError(null);
        setNoticePending(silent && res.hasUpdate);
        if (!silent) {
          setStatusMessage(
            res.hasUpdate ? `发现新版本 v${res.latestVersion}` : `当前已是最新版本 v${appVersion}`,
          );
        }
      } catch (err) {
        if (!silent) {
          setUpdateError(err instanceof Error ? err.message : '检查更新失败');
        }
      } finally {
        if (!silent) {
          setCheckingUpdate(false);
        }
      }
    },
    [appVersion, setStatusMessage],
  );

  const handleStartUpdate = useCallback(() => {
    if (!releaseInfo) return;
    updateListenerCleanupRef.current?.();
    setDownloadState({ percent: 0, downloadedBytes: 0, totalBytes: releaseInfo.apkAsset?.size ?? 0, stage: 'downloading' });
    void startAutoUpdate(releaseInfo, (ev) => {
      setDownloadState(ev);
      if (ev.stage === 'error' && ev.message) {
        setStatusMessage(ev.message);
      } else if (ev.stage === 'permission-required') {
        setStatusMessage('请在系统设置中允许安装未知应用，返回后点击继续安装');
      }
    })
      .then((cleanup) => {
        updateListenerCleanupRef.current = cleanup;
      })
      .catch((err: unknown) => {
        setDownloadState(null);
        setStatusMessage(err instanceof Error ? err.message : '启动更新失败');
      });
  }, [releaseInfo, setStatusMessage]);

  const handleCancelDownload = useCallback(() => {
    updateListenerCleanupRef.current?.();
    updateListenerCleanupRef.current = null;
    void cancelAutoUpdate();
    setDownloadState(null);
  }, []);

  const handleResumeInstall = useCallback(() => {
    void resumePendingAutoUpdateInstall().then((res) => {
      if (res.needsPermission) {
        setStatusMessage('请先开启「允许安装未知应用」权限');
      } else if (res.launched) {
        setDownloadState(null);
      }
    });
  }, [setStatusMessage]);

  useEffect(() => {
    return () => {
      updateListenerCleanupRef.current?.();
      updateListenerCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (brandMenuOpen && noticePending) setNoticePending(false);
  }, [brandMenuOpen, noticePending]);

  // Check after startup and when the app is reopened. A background check never installs an APK.
  useEffect(() => {
    if (import.meta.env.MODE === 'test' || splashOpen || !autoCheckUpdate) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      timer = window.setTimeout(() => void handleCheckUpdate(true), 1200);
    };
    schedule();
    window.addEventListener('sharkwave:resume', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('sharkwave:resume', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [autoCheckUpdate, handleCheckUpdate, splashOpen]);

  // Startup session restoration & silent incremental sync of connected platforms
  useEffect(() => {
    if (import.meta.env.MODE === 'test' || splashOpen || autoSyncStartedRef.current) return;
    const timer = window.setTimeout(() => {
      if (autoSyncStartedRef.current) return;
      autoSyncStartedRef.current = true;
      const guard = accountSyncGuardRef.current;
      const currentAccounts = useAccountStore.getState().accounts;
      const restoreMarkers = guard?.captureSessionMarkers(currentAccounts) ?? {};
      void restoreAllPlatformSessions(currentAccounts)
        .then((restoredMap) => {
          const expiredNames: string[] = [];
          const nameMap: Record<CloudPlatformId, string> = {
            netease: '网易云',
            qq: 'QQ音乐',
            kugou: '酷狗',
          };
          for (const [pid, updated] of Object.entries(restoredMap) as Array<
            [CloudPlatformId, PlatformAccount | undefined]
          >) {
            if (!updated) continue;
            if (
              !guard?.isRestoredSessionCurrent(
                pid,
                restoreMarkers[pid],
                useAccountStore.getState().accounts,
              )
            ) {
              continue;
            }
            useAccountStore.getState().setAccount(updated);
            if (updated.authStatus === 'expired') {
              expiredNames.push(nameMap[pid]);
            }
          }
          if (expiredNames.length > 0) {
            setStatusMessage(`${expiredNames.join(' / ')} 授权已过期，请在音源设置中重新登录`);
          }

          const latestAccounts = useAccountStore.getState().accounts;
          const targets = selectAutoSyncTargets(
            Object.values(latestAccounts) as Array<PlatformAccount | undefined>,
            Date.now(),
          );
          if (targets.length === 0) return;
          void Promise.allSettled(
            targets.map(async (acc) => {
              if (!guard) return;
              const token = guard.beginRequest(acc.platform, acc);
              try {
                const result = await syncPlatformAccount(acc);
                const liveAccount = useAccountStore.getState().accounts[acc.platform];
                if (!guard.isRequestCurrent(token)) return;
                if (!liveAccount || !isSameAccountSession(liveAccount, result.account)) {
                  return;
                }
                if (result.playlists.length > 0 || result.albums.length > 0) {
                  useLibraryStore
                    .getState()
                    .syncPlatformLibrary(acc.platform, result.playlists, result.albums, Boolean(result.account.syncWarning));
                  useAccountStore.getState().setAccount(result.account);
                }
                if (!result.account.syncWarning) recordAutoSyncSuccess(result.account);
              } catch {
                // Auto-sync failures must not start the per-account cooldown.
              }
            }),
          );
        })
        .catch(() => {
          // Session restoration failures must not start auto-sync cooldown either.
        });
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [setStatusMessage, splashOpen]);

  // Keep Android native sleep timer in sync so timed pause still fires in background.
  useEffect(() => {
    if (!isNativeAndroid()) {
      setNativeSleepTimerReady(true);
      return;
    }
    let cancelled = false;
    const unsubscribe = subscribeNativeSleepTimerEnded((event) => {
      const store = usePlayerStore.getState();
      if (event.mode === 'end-of-album') {
        if (store.sleepTimerMode !== 'end-of-album') return;
        playRequestIdRef.current += 1;
        resolveAbortRef.current?.abort();
        playIntentRef.current = false;
        store.clearSleepTimer();
        store.setIsPlaying(false);
        void audioEngine.setPlaybackVolume(1);
        store.setStatusMessage('本张专辑已播完，已自动暂停');
        return;
      }
      if (store.sleepTimerMode !== 'duration') return;
      if (
        typeof event.endAt === 'number' &&
        event.endAt > 0 &&
        typeof store.sleepTimerEndAt === 'number' &&
        Math.abs(store.sleepTimerEndAt - event.endAt) > 1000
      ) {
        return;
      }
      playRequestIdRef.current += 1;
      resolveAbortRef.current?.abort();
      playIntentRef.current = false;
      store.clearSleepTimer();
      store.setIsPlaying(false);
      void audioEngine.setPlaybackVolume(1);
      store.setStatusMessage('睡眠定时已到，已暂停播放');
    });
    void audioEngine
      .getNativeState()
      .then((st) => {
        if (cancelled || !st) return;
        const store = usePlayerStore.getState();
        if (store.sleepTimerMode !== 'off') return;
        if (st.sleepTimerMode === 'duration') {
          const nativeEndAt =
            typeof st.sleepTimerEndAt === 'number' && st.sleepTimerEndAt > 0
              ? st.sleepTimerEndAt
              : null;
          if (nativeEndAt) {
            usePlayerStore.setState({
              sleepTimerMode: 'duration',
              sleepTimerEndAt: nativeEndAt,
            });
          }
        } else if (st.sleepTimerMode === 'end-of-album') {
          usePlayerStore.setState({ sleepTimerMode: 'end-of-album', sleepTimerEndAt: null });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setNativeSleepTimerReady(true);
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!nativeSleepTimerReady) return;
    syncNativeSleepTimer({ mode: sleepTimerMode, endAt: sleepTimerEndAt });
  }, [nativeSleepTimerReady, sleepTimerEndAt, sleepTimerMode]);

  // Sleep timer 1s tick with smooth 15s final fade-out; restore volume when canceled/reset.
  useEffect(() => {
    if (sleepTimerMode !== 'duration' || !sleepTimerEndAt) {
      setSleepTimerRemainLabel(null);
      return;
    }
    let fadeApplied = false;
    const updateTick = () => {
      const remainMs = sleepTimerEndAt - Date.now();
      if (remainMs <= 0) {
        playRequestIdRef.current += 1;
        resolveAbortRef.current?.abort();
        playIntentRef.current = false;
        clearSleepTimer();
        setSleepTimerRemainLabel(null);
        usePlayerStore.getState().setIsPlaying(false);
        void audioEngine.pause();
        void audioEngine.setPlaybackVolume(1);
        setStatusMessage('睡眠定时已到，已暂停播放');
        fadeApplied = false;
        return;
      }
      const totalSec = Math.ceil(remainMs / 1000);
      const mm = Math.floor(totalSec / 60);
      const ss = totalSec % 60;
      setSleepTimerRemainLabel(`${mm}:${String(ss).padStart(2, '0')}`);
      if (remainMs <= 15_000) {
        fadeApplied = true;
        const vol = Math.max(0.05, remainMs / 15_000);
        void audioEngine.setPlaybackVolume(vol);
      }
    };
    updateTick();
    const id = window.setInterval(updateTick, 1000);
    return () => {
      window.clearInterval(id);
      if (fadeApplied) {
        void audioEngine.setPlaybackVolume(1);
      }
    };
  }, [clearSleepTimer, setStatusMessage, sleepTimerEndAt, sleepTimerMode]);

  // Auto-dismiss transient status toast after 2.4s.
  useEffect(() => {
    if (!statusMessage) {
      return;
    }
    const timer = window.setTimeout(() => setStatusMessage(null), 2400);
    return () => window.clearTimeout(timer);
  }, [setStatusMessage, statusMessage]);

  // Keyboard Left/Right browsing & stacked Escape dismissal across overlays.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (splashOpen) {
          return;
        }
        if (showNotice) {
          e.preventDefault();
          setNoticePending(false);
          return;
        }
        if (standbyOpen) {
          e.preventDefault();
          setStandbyOpen(false);
          return;
        }
        if (brandMenuOpen) {
          e.preventDefault();
          setBrandMenuOpen(false);
          return;
        }
        if (audioSettingsOpen) {
          e.preventDefault();
          setAudioSettingsOpen(false);
          return;
        }
        if (pluginModalOpen) {
          e.preventDefault();
          setPluginModalOpen(false);
          return;
        }
        if (searchOpen) {
          e.preventDefault();
          setSearchOpen(false);
          return;
        }
        if (queueOpen) {
          e.preventDefault();
          setQueueOpen(false);
          return;
        }
        if (lyricsOpen) {
          if (document.querySelector('[data-testid="stage-appearance-menu"][data-state="open"]')) {
            return;
          }
          e.preventDefault();
          closePlayer();
          return;
        }
        if (detailAlbum) {
          e.preventDefault();
          closeDetail();
          return;
        }
        if (wallView) {
          if (document.querySelector('[data-testid="album-wall-center-tracklist"]')) {
            return;
          }
          e.preventDefault();
          setWallView(false);
          return;
        }
      }

      if (
        splashOpen ||
        showNotice ||
        standbyOpen ||
        brandMenuOpen ||
        audioSettingsOpen ||
        lyricsOpen ||
        detailAlbum ||
        pluginModalOpen ||
        searchOpen ||
        queueOpen
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveIndex(safeIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveIndex(safeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    audioSettingsOpen,
    brandMenuOpen,
    detailAlbum,
    lyricsOpen,
    pluginModalOpen,
    queueOpen,
    safeIndex,
    searchOpen,
    setActiveIndex,
    closePlayer,
    closeDetail,
    showNotice,
    setPluginModalOpen,
    setQueueOpen,
    setSearchOpen,
    setWallView,
    splashOpen,
    standbyOpen,
    wallView,
  ]);

  return (
    <main
      hidden={standbyOpen}
      onClickCapture={(event) => {
        if (!detailAlbum && !lyricsOpen) captureDetail(event);
        capture(event);
      }}
      onPointerDownCapture={(event) => {
        const button = (event.target as Element).closest<HTMLElement>('button.apple-glass-pill, button.apple-glass-chip');
        if (!button) return;
        const rect = button.getBoundingClientRect();
        button.style.setProperty('--press-x', (event.clientX - rect.left) + 'px');
      }}
      data-palette-open={activeTab === 'palette' ? 'true' : 'false'}
      className="relative h-full w-full overflow-hidden bg-[#050507] text-[#f5f5f7]"
    >
      <AmbientBackdrop
        dominantColor={dominantColor}
        isPlaying={isPlaying && !splashOpen && !lyricsOpen && !detailAlbum && !standbyOpen}
      />

      {!wallView && !detailAlbum && (
        <TopHudBar
          activeTab={activeTab}
          wallView={wallView}
          gravityEnabled={gravitySwitchEnabled}
          immersiveHidden={immersiveHud}
          colorFilter={colorFilter}
          totalTrackCount={totalTrackCount}
          cardCount={visibleCards.length}
          isPlaying={isPlaying}
          hasUpdateAvailable={Boolean(releaseInfo?.hasUpdate)}
          onTabChange={setActiveTab}
          onToggleWallView={() => setWallView(!wallView)}
          onToggleGravity={() => {
            const next = !gravitySwitchEnabled;
            setGravitySwitchEnabled(next);
            setStatusMessage(
              next ? '已开启重力无级切歌：已校准当前姿势，倾角越大滑行越快' : '已关闭重力倾斜切歌',
            );
          }}
          onRandomPick={handleRandomPick}
          onColorChange={setColorFilter}
          onOpenSearch={() => setSearchOpen(true)}
          onRefresh={handleRefresh}
          onOpenBrandMenu={() => { setShowUpdates(false); setBrandMenuOpen(true); }}
        />
      )}

      {wallView ? (
        <AlbumWallView
          cards={visibleCards}
          activeCardId={activeCard?.id ?? null}
          currentCardId={currentCardId}
          currentTrack={currentTrack}
          albumTitle={stageAlbumCard?.title}
          albumTracks={stageAlbumTracks}
          publishYear={stageAlbumInfo?.publishYear}
          albumLoading={Boolean(stageAlbumCard && albumLoadingId === stageAlbumCard.id)}
          rawLrc={activeRawLrc}
          isPlaying={isPlaying}
          isBookmarked={Boolean(currentTrack && likedTrackIds.has(currentTrack.id))}
          onSelectCard={(card, idx) => {
            setActiveIndex(idx);
            setDetailAlbum(card);
          }}
          onSelectTrack={(track, list) =>
            handleSelectQueueTrack(track, list, list.indexOf(track), stageAlbumCard?.id ?? null, false)
          }
          onCloseWall={() => setWallView(false)}
          onOpenSearch={() => setSearchOpen(true)}
          onTogglePlay={handleDockTogglePlay}
          onPrev={handlePrev}
          onNext={handleNext}
          onRandomPick={handleRandomPick}
          onBookmarkTrack={handleBookmarkTrack}
          onExpandLyrics={() => {
            setStageInitialTracklistOpen(false);
            setLyricsOpen(true);
          }}
        />
      ) : activeTab === 'palette' ? (
        <PaletteRadioView
          cards={visibleCards}
          allCards={paletteCards}
          activeColor={colorFilter}
          currentCardId={currentCardId}
          isPlaying={isPlaying}
          onSelectColor={setColorFilter}
          onPlayCard={(card) => setDetailAlbum(card)}
          onPlayAllColorCards={handlePlayAllColorCards}
          onHapticTick={handleHapticTick}
        />
      ) : activeTab === 'explore' ? (
        <ExploreTasteView
          albums={albums}
          playlists={playlists}
          exploreCards={exploreCards}
          topPlayed={topPlayed}
          currentTrackId={currentTrack?.id ?? null}
          likedTrackIds={likedTrackIds}
          onPlayTrack={(track, list) =>
            handleSelectQueueTrack(track, list, list.indexOf(track), null)
          }
          onPlayExploreCard={(card) => handlePlayCard(card, { openStage: true })}
          onBookmarkTrack={handleBookmarkTrack}
        />
      ) : (
        <CoverFlowStage
          cards={stageCards}
          activeIndex={safeIndex}
          currentCardId={currentCardId}
          isPlaying={isPlaying}
          hidePlayDisc={splashOpen}
          gravityEnabled={
            gravitySwitchEnabled &&
            !splashOpen &&
            !detailAlbum &&
            !lyricsOpen &&
            !pluginModalOpen &&
            !searchOpen &&
            !queueOpen
          }
          gravityVelocityRef={gravityVelocityRef}
          onIndexChange={setActiveIndex}
          onPlayCard={handlePlayCard}
          onAutoPlayCard={handleAutoPlayCard}
          onHapticTick={handleHapticTick}
          onUserTouchInterrupt={handleUserTouchInterrupt}
          onOpenSources={() => setPluginModalOpen(true)}
        />
      )}

      {!wallView && !detailAlbum && (
        <BottomLiquidDock
          sourceLabel={sourceInfo.label}
          sourceSublabel={sourceInfo.sublabel}
          sourceAvatarUrl={sourceInfo.avatarUrl}
          activeCard={currentTrack ? currentCard : activeCard}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          playMode={playMode}
          activeIndex={safeIndex}
          cardCount={visibleCards.length}
          immersiveHidden={immersiveHud}
          spectrum={activeTab === 'palette' || activeTab === 'explore' ? {
            color: stageDominantColor,
            visible: !audioSettingsOpen && !queueOpen && !lyricsOpen && !standbyOpen &&
              !brandMenuOpen && !splashOpen && !pluginModalOpen && !searchOpen,
          } : undefined}
          onOpenSources={handleOpenSources}
          onExpandLyrics={handleExpandLyrics}
          onCyclePlayMode={cyclePlayMode}
          onPrev={handlePrev}
          onTogglePlay={handleDockTogglePlay}
          onNext={handleNext}
          onOpenQueue={handleOpenQueue}
          onScrubIndex={handleScrubIndex}
        />
      )}

      {detailAlbum && (
        <AlbumDetailView
          detailRef={detailRef}
          album={detailAlbum}
          tracks={detailAlbumTracks}
          publishYear={detailAlbumInfo?.publishYear}
          loadingFullAlbum={albumLoadingId === detailAlbum.id}
          obscuredByStage={lyricsOpen || standbyOpen}
          dominantColor={detailCoverColor ?? detailAlbum.dominantColor}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          playMode={playMode}
          likedTrackIds={likedTrackIds}
          onBack={closeDetail}
          onPlayTrackAndOpenStage={(track, list) =>
            handlePlayAlbumTrackAndOpenStage(track, list, detailAlbum.id)
          }
          onShufflePlayAndOpenStage={(list) =>
            handleShuffleAlbumAndOpenStage(list, detailAlbum.id)
          }
          onAddAllToQueue={handleAddAllToQueue}
          onBookmarkTrack={handleBookmarkTrack}
          onOpenStage={() => setLyricsOpen(true)}
          onTogglePlay={handleDockTogglePlay}
          onPrev={handlePrev}
          onNext={handleNext}
          onCyclePlayMode={cyclePlayMode}
          onOpenQueue={() => setQueueOpen(true)}
        />
      )}

      <FullScreenStage
        stageRef={stageRef}
        sleeveArtwork={
          detailAlbum?.artwork ||
          detailAlbumTracks[0]?.artwork ||
          stageAlbumCard?.artwork ||
          currentTrack?.artwork
        }
        open={lyricsOpen && !standbyOpen}
        track={currentTrack}
        albumTitle={stageAlbumCard?.title}
        albumTracks={stageAlbumTracks}
        publishYear={stageAlbumInfo?.publishYear}
        albumLoading={Boolean(stageAlbumCard && albumLoadingId === stageAlbumCard.id)}
        dominantColor={stageDominantColor}
        rawLrc={activeRawLrc}
        lyricsLoading={Boolean(currentTrack && lyricsLoadingId === currentTrack.id)}
        isPlaying={isPlaying}
        playMode={playMode}
        quality={quality}
        vinylMode={vinylMode}
        isBookmarked={Boolean(currentTrack && likedTrackIds.has(currentTrack.id))}
        initialTracklistOpen={stageInitialTracklistOpen}
        backdropStyle={stageBackdropStyle}
        playerTheme={stagePlayerTheme}
        audioFxActive={Boolean(
          audioEffects.eqEnabled ||
            audioEffects.spatialAudio ||
            audioEffects.concertHall ||
            audioEffects.stereoReverb ||
            audioEffects.compressor ||
            audioEffects.volumeNormalize ||
            audioEffects.replayGain ||
            audioEffects.crossfadeSec > 0,
        )}
        showLyricTranslation={showLyricTranslation}
        lyricOffsetSec={lyricOffsetSec}
        sleepTimerMode={sleepTimerMode}
        sleepTimerRemainLabel={sleepTimerRemainLabel}
        onToggleLyricTranslation={toggleLyricTranslation}
        onAdjustLyricOffset={adjustLyricOffset}
        onResetLyricOffset={resetLyricOffset}
        onOpenStandby={() => setStandbyOpen(true)}
        onChangeBackdropStyle={setStageBackdropStyle}
        onChangePlayerTheme={setStagePlayerTheme}
        onOpenAudioSettings={() => setAudioSettingsOpen(true)}
        onClose={closePlayer}
        onGoAlbumWall={() => {
          setStageInitialTracklistOpen(false);
          setLyricsOpen(false);
          setDetailAlbum(null);
          setWallView(true);
        }}
        onGoHome={() => {
          setStageInitialTracklistOpen(false);
          setLyricsOpen(false);
          setDetailAlbum(null);
          setWallView(false);
          setActiveTab('albums');
        }}
        onTogglePlay={handleDockTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSelectTrack={(track, list) =>
          handleSelectQueueTrack(track, list, list.indexOf(track), stageAlbumCard?.id ?? null)
        }
        onCyclePlayMode={cyclePlayMode}
        onSeek={handleSeek}
        onSetVinylMode={handleSetVinylMode}
        onBookmarkTrack={handleBookmarkTrack}
        onOpenQueue={() => setQueueOpen(true)}
      />

      <QueueDrawer
        open={queueOpen}
        card={currentCard}
        queue={queue}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        onClose={() => setQueueOpen(false)}
        onSelectTrack={handleSelectQueueTrack}
        onResyncedPlaylist={handleResyncedPlaylist}
        onStatusMessage={setStatusMessage}
      />

      <SearchOverlay
        open={searchOpen}
        albums={albums}
        playlists={playlists}
        exploreCards={exploreCards}
        sourceScope="all"
        accounts={accounts}
        likedTrackIds={likedTrackIds}
        onClose={() => setSearchOpen(false)}
        onPlayTrack={(track, list) =>
          handleSelectQueueTrack(track, list, list.indexOf(track), null)
        }
        onAddToQueue={handleAddToQueue}
        onBookmarkTrack={handleBookmarkTrack}
      />

      <PluginSyncModal
        open={pluginModalOpen}
        accounts={accounts}
        playlists={playlists}
        plugins={plugins}
        sourceScope={sourceScope}
        localTracks={localTracks}
        gravitySwitchEnabled={gravitySwitchEnabled}
        onClose={() => setPluginModalOpen(false)}
        onAccountConnected={handleAccountConnected}
        onAccountSynced={handleAccountSynced}
        onAccountLogout={handleAccountLogout}
        onSyncedPlaylist={handleSyncedPlaylist}
        onResyncedPlaylist={handleResyncedPlaylist}
        onSetSourceScope={setSourceScope}
        onSetPlugins={setPlugins}
        onSetLocalTracks={setLocalTracks}
        onSetGravitySwitchEnabled={setGravitySwitchEnabled}
        onStatusMessage={setStatusMessage}
      />

      <StartupSplashOverlay open={splashOpen} onEnter={() => setSplashOpen(false)} />

      <AudioSettingsModal
        open={audioSettingsOpen}
        quality={quality}
        audioEffects={audioEffects}
        sleepTimerMode={sleepTimerMode}
        sleepTimerRemainLabel={sleepTimerRemainLabel}
        cacheUsedMb={cacheUsedMb}
        cacheLimitMb={cacheLimitMb}
        onClose={() => setAudioSettingsOpen(false)}
        onChangeQuality={handleChangeQuality}
        onUpdateEffects={updateAudioEffects}
        onSelectEqPreset={setEqPreset}
        onSetEqBand={setEqBand}
        onSetSleepTimer={(mode, mins) => {
          void audioEngine.setPlaybackVolume(1);
          setSleepTimer(mode, mins);
          if (mode === 'off') {
            setStatusMessage('已关闭睡眠定时');
          } else if (mode === 'end-of-album') {
            setStatusMessage('将在播完当前专辑后自动暂停');
          } else {
            setStatusMessage(`已开启 ${mins ?? 30} 分钟睡眠定时`);
          }
        }}
        onSetCacheLimitMb={(mb) => {
          cacheStatsRequestIdRef.current += 1;
          saveJson('sharkwave:audioCacheLimitMb', mb);
          setCacheLimitMb(mb);
          void audioEngine.setAudioCacheLimit(mb);
          setStatusMessage(`音频缓存上限已设为 ${mb === 1024 ? '1 GB' : mb === 2048 ? '2 GB' : '512 MB'}`);
        }}
        onClearCache={() => {
          cacheStatsRequestIdRef.current += 1;
          void audioEngine.clearAudioCache().then((ok) => {
            if (ok) {
              setCacheUsedMb(0);
              setStatusMessage('已清理离线音频缓存');
            } else {
              setStatusMessage('清理缓存失败，请稍后重试');
            }
          });
        }}
      />

      {showNotice && releaseInfo && (
        <UpdateNotice
          version={releaseInfo.latestVersion}
          onDismiss={() => setNoticePending(false)}
          onOpen={() => {
            setNoticePending(false);
            setShowUpdates(true);
            setBrandMenuOpen(true);
          }}
        />
      )}
      <BrandMenuModal
        showUpdates={showUpdates}
        open={brandMenuOpen}
        currentVersion={appVersion}
        accountCount={Object.keys(accounts).length}
        syncedAlbumCount={albums.filter((a) => a.platform !== 'demo').length}
        playlistCount={playlists.length}
        cacheSummary={`缓存 ${cacheUsedMb.toFixed(1)} MB`}
        releaseInfo={releaseInfo}
        checkingUpdate={checkingUpdate}
        updateError={updateError}
        downloadState={downloadState}
        autoCheckUpdate={autoCheckUpdate}
        onClose={() => setBrandMenuOpen(false)}
        onCheckUpdate={() => void handleCheckUpdate(false)}
        onStartUpdate={handleStartUpdate}
        onCancelDownload={handleCancelDownload}
        onResumeInstall={handleResumeInstall}
        onToggleAutoCheck={(enabled) => {
          if (!enabled) setNoticePending(false);
          setAutoCheckUpdate(enabled);
          setAutoCheckUpdateEnabled(enabled);
        }}
        onOpenStandby={() => setStandbyOpen(true)}
        onStatusMessage={setStatusMessage}
      />

      <StandbyClockOverlay
        open={standbyOpen}
        track={currentTrack ?? activeCard?.tracks?.[0] ?? null}
        dominantColor={stageDominantColor}
        rawLrc={activeRawLrc}
        isPlaying={isPlaying}
        showTranslation={showLyricTranslation}
        lyricOffsetSec={lyricOffsetSec}
        onExit={() => setStandbyOpen(false)}
        onTogglePlay={handleDockTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
      />

      {statusMessage && (
        <div className="pointer-events-none fixed inset-x-0 bottom-16 z-[95] flex justify-center px-4">
          <div
            role="status"
            className="apple-glass-pill max-w-[85vw] truncate rounded-full px-4 py-1.5 text-[12px] text-white/90"
          >
            {statusMessage}
          </div>
        </div>
      )}
    </main>
  );
}
