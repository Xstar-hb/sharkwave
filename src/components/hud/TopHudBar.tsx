import {
  memo,
  useCallback,
  useMemo,
  useState,
  type CSSProperties,
} from 'react';
import { Compass, LayoutGrid, RefreshCw, Search, Shuffle } from 'lucide-react';
import type { ColorBucketId, StageTab } from '../../types/music';
import { getCachedArtworkDominantColor } from '../../lib/artworkColor';
import { buildTopHudTabTint } from '../../lib/topHudAccent';
import {
  TAB_INDICATOR_SPRING_CONFIG,
  TAB_SPRING_CONFIG,
  getTabScaleTarget,
} from '../../lib/springPhysics';
import { useSpringValue } from '../../lib/useSpringValue';
import { usePrefersReducedMotion } from '../../lib/motionPreference';
import { useMotionDegraded } from '../../lib/motionDegrade';
import { useLibraryStore } from '../../store/useLibraryStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { ColorPaletteBar } from '../stage/ColorPaletteBar';
import '../../styles/glassPolish.css';

interface TopHudBarProps {
  activeTab: StageTab;
  wallView: boolean;
  gravityEnabled?: boolean;
  immersiveHidden?: boolean;
  colorFilter: ColorBucketId;
  totalTrackCount: number;
  cardCount: number;
  isPlaying: boolean;
  hasUpdateAvailable?: boolean;
  onTabChange: (tab: StageTab) => void;
  onToggleWallView: () => void;
  onToggleGravity?: () => void;
  onRandomPick: () => void;
  onColorChange: (color: ColorBucketId) => void;
  onOpenSearch: () => void;
  onRefresh: () => void;
  onOpenBrandMenu?: () => void;
  /** Optional override; otherwise derives from the active cover without touching the stage. */
  coverColor?: string;
}

const STAGE_TABS: Array<{ id: StageTab; label: string }> = [
  { id: 'albums', label: '专辑' },
  { id: 'playlists', label: '歌单' },
  { id: 'palette', label: '色盘' },
  { id: 'explore', label: '探索' },
];

interface TopHudTabButtonProps {
  tab: { id: StageTab; label: string };
  selected: boolean;
  pressed: boolean;
  reducedMotion: boolean;
  onPressStart: (id: StageTab) => void;
  onPressEnd: (id: StageTab) => void;
  onSelect: (id: StageTab) => void;
}

const TopHudTabButton = memo(function TopHudTabButton({
  tab,
  selected,
  pressed,
  reducedMotion,
  onPressStart,
  onPressEnd,
  onSelect,
}: TopHudTabButtonProps) {
  const targetScale = getTabScaleTarget(selected, pressed);
  const scale = useSpringValue(targetScale, TAB_SPRING_CONFIG, reducedMotion);

  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      data-testid={`top-hud-tab-${tab.id}`}
      data-selected={selected ? 'true' : 'false'}
      data-pressed={pressed ? 'true' : 'false'}
      onPointerDown={() => onPressStart(tab.id)}
      onPointerUp={() => onPressEnd(tab.id)}
      onPointerCancel={() => onPressEnd(tab.id)}
      onPointerLeave={() => onPressEnd(tab.id)}
      onLostPointerCapture={() => onPressEnd(tab.id)}
      onKeyDown={(event) => {
        if (event.key === ' ' || event.key === 'Enter') {
          onPressStart(tab.id);
        }
      }}
      onKeyUp={(event) => {
        if (event.key === ' ' || event.key === 'Enter') {
          onPressEnd(tab.id);
        }
      }}
      onBlur={() => onPressEnd(tab.id)}
      onClick={() => onSelect(tab.id)}
      style={{ transform: `scale(${scale.toFixed(4)})` }}
      className={[
        'top-hud-tab-btn rounded-full px-3.5 py-1 text-[12px] font-medium tracking-wide whitespace-nowrap',
        selected ? 'text-white' : 'text-white/68 hover:text-white/95',
      ].join(' ')}
    >
      {tab.label}
    </button>
  );
});

export function TopHudBar({
  activeTab,
  wallView,
  gravityEnabled = false,
  immersiveHidden = false,
  colorFilter,
  totalTrackCount,
  cardCount,
  isPlaying: _isPlaying,
  hasUpdateAvailable = false,
  onTabChange,
  onToggleWallView,
  onToggleGravity,
  onRandomPick,
  onColorChange,
  onOpenSearch,
  onRefresh,
  onOpenBrandMenu,
  coverColor,
}: TopHudBarProps) {
  const reducedMotion = usePrefersReducedMotion();
  const motionDegraded = useMotionDegraded();
  const motionReduced = reducedMotion || motionDegraded;
  const selectedIndex = Math.max(
    0,
    STAGE_TABS.findIndex((tab) => tab.id === activeTab),
  );
  const selectedTab = STAGE_TABS[selectedIndex] ?? STAGE_TABS[0];
  const indicatorX = useSpringValue(
    selectedIndex,
    TAB_INDICATOR_SPRING_CONFIG,
    motionReduced,
  );

  // Subscribe only to stable slices; recomputing the visible-card list is memoized
  // so spring animation re-renders never walk a large library every frame.
  const storeAlbums = useLibraryStore((state) => state.albums);
  const storePlaylists = useLibraryStore((state) => state.playlists);
  const storeExploreCards = useLibraryStore((state) => state.exploreCards);
  const storePlugins = useLibraryStore((state) => state.plugins);
  const storeActiveTab = useLibraryStore((state) => state.activeTab);
  const storeSourceScope = useLibraryStore((state) => state.sourceScope);
  const storeColorFilter = useLibraryStore((state) => state.colorFilter);
  const storeActiveIndex = useLibraryStore((state) => state.activeIndex);
  const getVisibleCards = useLibraryStore((state) => state.getVisibleCards);

  const libraryCoverColor = useMemo(() => {
    const cards = getVisibleCards();
    if (cards.length === 0) return '';
    const index = Math.min(Math.max(0, storeActiveIndex), cards.length - 1);
    const card = cards[index];
    if (!card) return '';
    // Reuse the shared artwork color cache populated by the stage before falling back.
    return getCachedArtworkDominantColor(card.artwork) || card.dominantColor || '';
  }, [
    getVisibleCards,
    storeAlbums,
    storePlaylists,
    storeExploreCards,
    storePlugins,
    storeActiveTab,
    storeSourceScope,
    storeColorFilter,
    storeActiveIndex,
  ]);

  const trackArtwork = usePlayerStore((state) => state.currentTrack?.artwork ?? '');
  const trackDominantColor = usePlayerStore((state) => state.currentTrack?.dominantColor ?? '');
  const trackCoverColor = useMemo(
    () => getCachedArtworkDominantColor(trackArtwork) || trackDominantColor,
    [trackArtwork, trackDominantColor],
  );

  const rawCoverColor = coverColor?.trim() || libraryCoverColor || trackCoverColor;
  const tint = useMemo(
    () => buildTopHudTabTint(rawCoverColor, selectedTab.id),
    [rawCoverColor, selectedTab.id],
  );

  const [pressedTabId, setPressedTabId] = useState<StageTab | null>(null);
  const handlePressStart = useCallback((id: StageTab) => setPressedTabId(id), []);
  const handlePressEnd = useCallback(
    (id: StageTab) => setPressedTabId((current) => (current === id ? null : current)),
    [],
  );

  return (
    <header
      data-immersive-hidden={immersiveHidden ? 'true' : 'false'}
      style={{ transform: 'translateZ(0)' }}
      className={[
        'hud-top-pad pointer-events-none fixed inset-x-0 top-0 z-50 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        immersiveHidden ? '-translate-y-4 opacity-0' : 'translate-y-0 opacity-100',
      ].join(' ')}
    >
      <div className="top-hud-grid flex items-start justify-between gap-4">
        {/* Top-left clickable SharkWave brand trigger (consistent minimalist wordmark across main stage & StandBy) */}
        <button
          type="button"
          data-testid="brand-menu-trigger"
          aria-label="SharkWave 应用菜单与更新"
          aria-haspopup="dialog"
          onClick={() => onOpenBrandMenu?.()}
          className={[
            'top-hud-brand group flex h-8 cursor-pointer items-center gap-2 rounded-full pr-2 text-left transition-transform duration-200 hover:opacity-100 active:scale-[0.95]',
            immersiveHidden ? 'pointer-events-none' : 'pointer-events-auto',
          ].join(' ')}
        >
          <span className="text-[12px] font-semibold tracking-[0.22em] text-white/88 transition-colors group-hover:text-white">
            SharkWave
          </span>
          {hasUpdateAvailable && (
            <span
              aria-hidden="true"
              data-testid="brand-update-dot"
              className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300 shadow-[0_0_10px_rgba(252,211,77,0.95)]"
            />
          )}
        </button>

        {/* Top-center segmented pill + micro sub-pills + optional color palette */}
        <nav
          aria-label="主视图切换"
          className="top-hud-nav pointer-events-none flex flex-col items-center"
        >
          <div
            role="tablist"
            aria-label="内容分类"
            data-testid="top-hud-tabs"
            data-active-index={selectedIndex}
            data-tint-rgb={tint.rgb}
            data-motion-degraded={motionDegraded ? 'true' : 'false'}
            data-motion-reduced={motionReduced ? 'true' : 'false'}
            style={
              {
                '--tab-tint-rgb': tint.rgb,
                '--tab-spring-x': indicatorX.toFixed(4),
              } as CSSProperties
            }
            className={[
              'apple-glass-pill top-hud-tabs rounded-full',
              immersiveHidden ? 'pointer-events-none' : 'pointer-events-auto',
            ].join(' ')}
          >
            <span
              aria-hidden="true"
              data-testid="top-hud-tab-indicator"
              data-spring-x={indicatorX.toFixed(4)}
              className="top-hud-tab-indicator"
            />
            {STAGE_TABS.map((tab) => (
              <TopHudTabButton
                key={tab.id}
                tab={tab}
                selected={activeTab === tab.id}
                pressed={pressedTabId === tab.id}
                reducedMotion={motionReduced}
                onPressStart={handlePressStart}
                onPressEnd={handlePressEnd}
                onSelect={onTabChange}
              />
            ))}
          </div>

          <div
            className={[
              'flex items-center gap-2',
              immersiveHidden ? 'pointer-events-none' : 'pointer-events-auto',
            ].join(' ')}
          >
            <button
              type="button"
              aria-pressed={wallView}
              onClick={onToggleWallView}
              className={[
                'apple-glass-chip top-hud-subpill flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium whitespace-nowrap',
                wallView
                  ? 'border-white/30 bg-white/18 text-white'
                  : 'text-white/68 hover:text-white/95',
              ].join(' ')}
            >
              <LayoutGrid className="h-3 w-3 opacity-80" strokeWidth={1.7} />
              <span>专辑墙</span>
            </button>

            <button
              type="button"
              onClick={onRandomPick}
              disabled={cardCount === 0}
              className="apple-glass-chip top-hud-subpill flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium whitespace-nowrap text-white/68 hover:text-white/95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Shuffle className="h-3 w-3 opacity-80" strokeWidth={1.7} />
              <span>随机选</span>
            </button>

            {onToggleGravity && (
              <button
                type="button"
                aria-pressed={gravityEnabled}
                onClick={onToggleGravity}
                className={[
                  'apple-glass-chip top-hud-subpill flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium whitespace-nowrap',
                  gravityEnabled
                    ? 'border-emerald-300/40 bg-emerald-500/24 text-emerald-100'
                    : 'text-white/68 hover:text-white/95',
                ].join(' ')}
              >
                <Compass className="h-3 w-3 opacity-85" strokeWidth={1.7} />
                <span>重力</span>
              </button>
            )}
          </div>

          {activeTab === 'palette' && wallView && (
            <ColorPaletteBar
              activeColor={colorFilter}
              onSelectColor={onColorChange}
            />
          )}
        </nav>

        {/* Top-right search pill, refresh button, and subtle count readout */}
        <div className="top-hud-actions pointer-events-none flex flex-col items-end gap-2">
          <div
            className={[
              'flex items-center gap-2',
              immersiveHidden ? 'pointer-events-none' : 'pointer-events-auto',
            ].join(' ')}
          >
            <button
              type="button"
              data-testid="top-search-trigger"
              aria-label="搜索音乐"
              onClick={onOpenSearch}
              className="apple-glass-pill flex h-8 w-32 items-center gap-2 rounded-full px-3 text-[12px] text-white/56 hover:text-white/86 sm:w-40"
            >
              <Search className="h-3.5 w-3.5 shrink-0 opacity-75" strokeWidth={1.7} />
              <span className="truncate">搜索...</span>
            </button>

            <button
              type="button"
              aria-label="刷新列表"
              onClick={onRefresh}
              className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/66 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
          </div>

          <div
            data-testid="library-count-pill"
            className={[
              'apple-glass-chip flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium tracking-wide text-white/66 tabular-nums',
              immersiveHidden ? 'pointer-events-none' : 'pointer-events-auto',
            ].join(' ')}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-indigo-300/80"
            />
            <span>{totalTrackCount > 0 ? `${totalTrackCount} 首` : `${cardCount} 张`}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
