import { useState } from 'react';
import { X } from 'lucide-react';
import type { AlbumCard, PluginMeta, SourceScope, Track } from '../../types/music';
import { LocalLibraryTab } from './LocalLibraryTab';
import { PlaylistSyncTab } from './PlaylistSyncTab';
import { PluginsTab } from './PluginsTab';

type ModalTab = 'sync' | 'plugins' | 'local';

interface PluginSyncModalProps {
  open: boolean;
  playlists: AlbumCard[];
  plugins: PluginMeta[];
  sourceScope: SourceScope;
  localTracks: Track[];
  orientationLocked: boolean;
  onClose: () => void;
  onSyncedPlaylist: (card: AlbumCard) => void;
  onResyncedPlaylist: (card: AlbumCard) => void;
  onSetSourceScope: (scope: SourceScope) => void;
  onSetPlugins: (plugins: PluginMeta[]) => void;
  onSetLocalTracks: (tracks: Track[]) => void;
  onSetOrientationLocked: (locked: boolean) => void;
  onStatusMessage: (msg: string) => void;
}

const MODAL_TABS: Array<{ id: ModalTab; label: string }> = [
  { id: 'sync', label: '歌单同步' },
  { id: 'plugins', label: '音源插件' },
  { id: 'local', label: '本地曲库' },
];

export function PluginSyncModal({
  open,
  playlists,
  plugins,
  sourceScope,
  localTracks,
  orientationLocked,
  onClose,
  onSyncedPlaylist,
  onResyncedPlaylist,
  onSetSourceScope,
  onSetPlugins,
  onSetLocalTracks,
  onSetOrientationLocked,
  onStatusMessage,
}: PluginSyncModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('sync');

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/58 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="音源与歌单同步"
        onClick={(e) => e.stopPropagation()}
        className="apple-glass-panel modal-pop-in flex max-h-[calc(100dvh-1.5rem)] w-[min(94vw,680px)] flex-col overflow-hidden rounded-[26px] text-[#f5f5f7]"
      >
        {/* Sticky modal header & Apple segmented tabs */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-3">
            <h2 className="text-[14px] font-semibold tracking-tight text-white/94">
              音源与歌单同步
            </h2>
            <div
              role="tablist"
              aria-label="同步设置分页"
              className="apple-glass-pill flex items-center gap-0.5 rounded-full p-0.5"
            >
              {MODAL_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={[
                      'rounded-full px-3 py-1 text-[11.5px] font-medium whitespace-nowrap transition-all',
                      active
                        ? 'apple-glass-segment-active text-white'
                        : 'text-white/60 hover:text-white/90',
                    ].join(' ')}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            aria-label="关闭同步窗口"
            onClick={onClose}
            className="apple-dock-btn h-8 w-8 text-white/65 hover:text-white"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>

        {/* Bounded scrollable body so 844x390 landscape viewports never clip */}
        <div className="glass-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5 sm:py-4">
          {activeTab === 'sync' && (
            <PlaylistSyncTab
              playlists={playlists}
              onSyncedPlaylist={onSyncedPlaylist}
              onResyncedPlaylist={onResyncedPlaylist}
              onStatusMessage={onStatusMessage}
            />
          )}
          {activeTab === 'plugins' && (
            <PluginsTab
              plugins={plugins}
              sourceScope={sourceScope}
              onSetSourceScope={onSetSourceScope}
              onSetPlugins={onSetPlugins}
              onStatusMessage={onStatusMessage}
            />
          )}
          {activeTab === 'local' && (
            <LocalLibraryTab
              existingLocalTracks={localTracks}
              orientationLocked={orientationLocked}
              onSetLocalTracks={onSetLocalTracks}
              onSetOrientationLocked={onSetOrientationLocked}
              onStatusMessage={onStatusMessage}
            />
          )}
        </div>
      </div>
    </div>
  );
}
