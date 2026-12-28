import { Compass, LayoutGrid, RefreshCw, Search, Shuffle } from 'lucide-react';
import type { ColorBucketId, StageTab } from '../../types/music';
import { ColorPaletteBar } from '../stage/ColorPaletteBar';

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
}

const STAGE_TABS: Array<{ id: StageTab; label: string }> = [
  { id: 'albums', label: '专辑' },
  { id: 'playlists', label: '歌单' },
  { id: 'palette', label: '色盘' },
  { id: 'explore', label: '探索' },
];

export function TopHudBar({
  activeTab,
  wallView,
  gravityEnabled = false,
  immersiveHidden = false,
  colorFilter,
  totalTrackCount,
  cardCount,
  isPlaying,
  hasUpdateAvailable = false,
  onTabChange,
  onToggleWallView,
  onToggleGravity,
  onRandomPick,
  onColorChange,
  onOpenSearch,
  onRefresh,
  onOpenBrandMenu,
}: TopHudBarProps) {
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
        {/* Top-left clickable SHARKWAVE brand trigger (opens app menu & updater) */}
        <button
          type="button"
          data-testid="brand-menu-trigger"
          aria-label="SharkWave 应用菜单与更新"
          aria-haspopup="dialog"
          onClick={() => onOpenBrandMenu?.()}
          className={[
            'top-hud-brand group flex h-9 cursor-pointer items-center gap-2 rounded-full pr-2.5 text-left transition-transform duration-200 hover:opacity-100 active:scale-[0.95]',
            immersiveHidden ? 'pointer-events-none' : 'pointer-events-auto',
          ].join(' ')}
        >
          <span className="text-[12px] font-semibold tracking-[0.26em] text-white/94 transition-colors group-hover:text-white">
            SHARKWAVE
          </span>
          <span
            aria-hidden="true"
            data-testid={hasUpdateAvailable ? 'brand-update-dot' : undefined}
            className={[
              'h-1.5 w-1.5 rounded-full transition-all duration-500',
              hasUpdateAvailable
                ? 'animate-pulse bg-amber-300 shadow-[0_0_10px_rgba(252,211,77,0.95)]'
                : isPlaying
                  ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]'
                  : 'bg-white/70',
            ].join(' ')}
          />
        </button>

        {/* Top-center segmented pill + micro sub-pills + optional color palette */}
        <nav
          aria-label="主视图切换"
          className="top-hud-nav pointer-events-none flex flex-col items-center"
        >
          <div
            role="tablist"
            aria-label="内容分类"
            className={[
              'apple-glass-pill top-hud-tabs flex items-center gap-0.5 rounded-full p-1',
              immersiveHidden ? 'pointer-events-none' : 'pointer-events-auto',
            ].join(' ')}
          >
            {STAGE_TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onTabChange(tab.id)}
                  className={[
                    'top-hud-tab-btn rounded-full px-3.5 py-1 text-[12px] font-medium tracking-wide whitespace-nowrap transition-all duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]',
                    selected
                      ? 'apple-glass-segment-active text-white'
                      : 'text-white/62 hover:text-white/92',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              );
            })}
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
