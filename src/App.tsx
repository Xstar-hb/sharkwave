import { useCallback, useEffect, useMemo, useRef } from 'react';
import { audioEngine } from './audio/audioEngine';
import { BottomLiquidDock } from './components/hud/BottomLiquidDock';
import { TopHudBar } from './components/hud/TopHudBar';
import { AlbumWallView } from './components/stage/AlbumWallView';
import { AmbientBackdrop } from './components/stage/AmbientBackdrop';
import { CoverFlowStage } from './components/stage/CoverFlowStage';
import { PluginManager } from './plugins/pluginManager';
import { useLibraryStore } from './store/useLibraryStore';
import { usePlayerStore } from './store/usePlayerStore';
import type { AlbumCard, Track } from './types/music';

const sharedPluginManager = new PluginManager();

export default function App() {
  const albums = useLibraryStore((s) => s.albums);
  const playlists = useLibraryStore((s) => s.playlists);
  const exploreCards = useLibraryStore((s) => s.exploreCards);
  const plugins = useLibraryStore((s) => s.plugins);
  const activeTab = useLibraryStore((s) => s.activeTab);
  const wallView = useLibraryStore((s) => s.wallView);
  const sourceScope = useLibraryStore((s) => s.sourceScope);
  const colorFilter = useLibraryStore((s) => s.colorFilter);
  const activeIndex = useLibraryStore((s) => s.activeIndex);
  const getVisibleCards = useLibraryStore((s) => s.getVisibleCards);
  const setActiveTab = useLibraryStore((s) => s.setActiveTab);
  const setWallView = useLibraryStore((s) => s.setWallView);
  const setColorFilter = useLibraryStore((s) => s.setColorFilter);
  const setActiveIndex = useLibraryStore((s) => s.setActiveIndex);
  const setExploreCards = useLibraryStore((s) => s.setExploreCards);
  const setSearchOpen = useLibraryStore((s) => s.setSearchOpen);
  const setPluginModalOpen = useLibraryStore((s) => s.setPluginModalOpen);
  const setQueueOpen = useLibraryStore((s) => s.setQueueOpen);

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCardId = usePlayerStore((s) => s.currentCardId);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const playMode = usePlayerStore((s) => s.playMode);
  const lyricsOpen = usePlayerStore((s) => s.lyricsOpen);
  const statusMessage = usePlayerStore((s) => s.statusMessage);
  const playCardInPlace = usePlayerStore((s) => s.playCardInPlace);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);
  const cyclePlayMode = usePlayerStore((s) => s.cyclePlayMode);
  const setLyricsOpen = usePlayerStore((s) => s.setLyricsOpen);
  const setStatusMessage = usePlayerStore((s) => s.setStatusMessage);

  const playRequestIdRef = useRef(0);
  const loadedTrackIdRef = useRef<string | null>(null);
  const spinTimerRef = useRef<number | null>(null);

  const visibleCards = useMemo(
    () => getVisibleCards(),
    // Recompute whenever library slices or active filters change.
    [albums, playlists, exploreCards, plugins, activeTab, sourceScope, colorFilter, getVisibleCards],
  );

  const safeIndex =
    visibleCards.length > 0
      ? Math.min(Math.max(0, activeIndex), visibleCards.length - 1)
      : 0;
  const activeCard = visibleCards[safeIndex] ?? null;

  const totalTrackCount = useMemo(
    () => visibleCards.reduce((sum, card) => sum + card.tracks.length, 0),
    [visibleCards],
  );

  const dominantColor = activeCard?.dominantColor ?? '#4a3d34';

  const sourceInfo = useMemo(() => {
    if (sourceScope === 'local') {
      return { label: '本地曲库', sublabel: '离线音频' };
    }
    if (sourceScope !== 'all') {
      const matched = plugins.find(
        (p) => p.id === sourceScope || p.platform === sourceScope,
      );
      return {
        label: matched?.name || sourceScope,
        sublabel: matched?.platform || '自定义音源',
      };
    }
    const enabledCount = plugins.filter((p) => p.enabled).length;
    return {
      label: '聚合音源',
      sublabel: enabledCount > 0 ? `已启用 ${enabledCount} 源` : '演示与本地',
    };
  }, [plugins, sourceScope]);

  // Keep shared plugin manager synchronized with persisted plugin list.
  useEffect(() => {
    sharedPluginManager.loadAll(plugins);
  }, [plugins]);

  const resolveAndPlayTrack = useCallback(async (track: Track) => {
    const requestId = playRequestIdRef.current + 1;
    playRequestIdRef.current = requestId;
    loadedTrackIdRef.current = null;

    if (track.url || track.localUri) {
      loadedTrackIdRef.current = track.id;
      await audioEngine.loadAndPlay(track);
      return;
    }

    const quality = usePlayerStore.getState().quality;
    const resolved = await sharedPluginManager.resolveMediaSourceWithFallback(
      track,
      quality,
    );
    if (playRequestIdRef.current !== requestId) {
      return;
    }

    if (!resolved) {
      usePlayerStore.getState().setIsPlaying(false);
      usePlayerStore.getState().setStatusMessage('当前曲目暂无可用音源，请检查插件配置');
      return;
    }

    loadedTrackIdRef.current = track.id;
    await audioEngine.loadAndPlay(track, resolved);
  }, []);

  const handlePlayCard = useCallback(
    (card: AlbumCard) => {
      if (!card.tracks || card.tracks.length === 0) {
        playCardInPlace(card);
        return;
      }

      const player = usePlayerStore.getState();
      if (player.currentCardId === card.id && player.currentTrack) {
        const willPlay = !player.isPlaying;
        togglePlay();
        if (willPlay) {
          if (loadedTrackIdRef.current === player.currentTrack.id) {
            void audioEngine.play();
          } else {
            void resolveAndPlayTrack(player.currentTrack);
          }
        } else {
          playRequestIdRef.current += 1;
          void audioEngine.pause();
        }
        return;
      }

      playCardInPlace(card);
      const nextState = usePlayerStore.getState();
      if (nextState.currentCardId === card.id && nextState.currentTrack) {
        void resolveAndPlayTrack(nextState.currentTrack);
      }
    },
    [playCardInPlace, resolveAndPlayTrack, togglePlay],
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
      if (loadedTrackIdRef.current === player.currentTrack.id) {
        void audioEngine.play();
      } else {
        void resolveAndPlayTrack(player.currentTrack);
      }
    } else {
      playRequestIdRef.current += 1;
      void audioEngine.pause();
    }
  }, [activeCard, handlePlayCard, resolveAndPlayTrack, togglePlay]);

  const handleNext = useCallback(() => {
    nextTrack();
    const track = usePlayerStore.getState().currentTrack;
    if (track) {
      void resolveAndPlayTrack(track);
    }
  }, [nextTrack, resolveAndPlayTrack]);

  const handlePrev = useCallback(() => {
    prevTrack();
    const track = usePlayerStore.getState().currentTrack;
    if (track) {
      void resolveAndPlayTrack(track);
    }
  }, [prevTrack, resolveAndPlayTrack]);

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
          playCardInPlace(chosenCard);
          return;
        }
        playCardInPlace(chosenCard);
        const nextState = usePlayerStore.getState();
        if (nextState.currentCardId === chosenCard.id && nextState.currentTrack) {
          void resolveAndPlayTrack(nextState.currentTrack);
        }
      }
    };
    tick();
  }, [handlePlayCard, playCardInPlace, resolveAndPlayTrack, safeIndex, setActiveIndex, visibleCards]);

  const handleRefresh = useCallback(() => {
    if (activeTab === 'explore') {
      void sharedPluginManager.getExploreSheets(sourceScope).then((cards) => {
        if (cards.length > 0) {
          setExploreCards(cards);
        }
      });
    } else {
      setStatusMessage('已同步当前曲库视图');
    }
  }, [activeTab, setExploreCards, setStatusMessage, sourceScope]);

  // Sync audioEngine events into Zustand player store.
  useEffect(() => {
    const offTime = audioEngine.onTimeUpdate(({ currentTime: t, duration: d }) => {
      usePlayerStore.getState().setProgress(t, d);
    });
    const offState = audioEngine.onStateChange((playing) => {
      usePlayerStore.getState().setIsPlaying(playing);
    });
    const offEnded = audioEngine.onEnded(() => {
      const store = usePlayerStore.getState();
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
      usePlayerStore.getState().setStatusMessage(msg);
    });

    return () => {
      offTime();
      offState();
      offEnded();
      offError();
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, [resolveAndPlayTrack]);

  // Auto-dismiss transient status toast after 3.2s.
  useEffect(() => {
    if (!statusMessage) {
      return;
    }
    const timer = window.setTimeout(() => setStatusMessage(null), 3200);
    return () => window.clearTimeout(timer);
  }, [setStatusMessage, statusMessage]);

  // Keyboard Left/Right card browsing (ignored when focus is inside inputs).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (lyricsOpen) {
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
  }, [lyricsOpen, safeIndex, setActiveIndex]);

  return (
    <main
      data-palette-open={activeTab === 'palette' ? 'true' : 'false'}
      className="relative h-full w-full overflow-hidden bg-[#050507] text-[#f5f5f7]"
    >
      <AmbientBackdrop dominantColor={dominantColor} />

      <TopHudBar
        activeTab={activeTab}
        wallView={wallView}
        colorFilter={colorFilter}
        totalTrackCount={totalTrackCount}
        cardCount={visibleCards.length}
        isPlaying={isPlaying}
        onTabChange={setActiveTab}
        onToggleWallView={() => setWallView(!wallView)}
        onRandomPick={handleRandomPick}
        onColorChange={setColorFilter}
        onOpenSearch={() => setSearchOpen(true)}
        onRefresh={handleRefresh}
      />

      {wallView ? (
        <AlbumWallView
          cards={visibleCards}
          activeCardId={activeCard?.id ?? null}
          currentCardId={currentCardId}
          isPlaying={isPlaying}
          onSelectCard={(card, idx) => {
            setActiveIndex(idx);
            handlePlayCard(card);
          }}
        />
      ) : (
        <CoverFlowStage
          cards={visibleCards}
          activeIndex={safeIndex}
          currentCardId={currentCardId}
          isPlaying={isPlaying}
          onIndexChange={setActiveIndex}
          onPlayCard={handlePlayCard}
          onOpenSources={() => setPluginModalOpen(true)}
        />
      )}

      <BottomLiquidDock
        sourceLabel={sourceInfo.label}
        sourceSublabel={sourceInfo.sublabel}
        activeCard={activeCard}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        playMode={playMode}
        activeIndex={safeIndex}
        cardCount={visibleCards.length}
        onOpenSources={() => setPluginModalOpen(true)}
        onExpandLyrics={() => setLyricsOpen(true)}
        onCyclePlayMode={cyclePlayMode}
        onPrev={handlePrev}
        onTogglePlay={handleDockTogglePlay}
        onNext={handleNext}
        onOpenQueue={() => setQueueOpen(true)}
        onScrubIndex={setActiveIndex}
      />

      {statusMessage && (
        <div
          role="status"
          className="apple-glass-pill pointer-events-none fixed left-1/2 bottom-20 z-50 -translate-x-1/2 rounded-full px-4 py-1.5 text-[12px] text-white/88"
        >
          {statusMessage}
        </div>
      )}

      {/* Task 6 mount slots: FullScreenStage, SearchDrawer, QueueDrawer, PluginModal */}
      <div data-slot="task-6-overlays" className="contents" />
    </main>
  );
}
