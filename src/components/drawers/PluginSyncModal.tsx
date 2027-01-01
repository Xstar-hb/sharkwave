import { availableRoutes, sourceEnabled } from '../../plugins/sourceRoutes';
import { useState } from 'react';
import { HardDrive, Link2, Puzzle, X } from 'lucide-react';
import type { CloudPlatformId, PlatformAccount, PlatformSyncResult } from '../../services/platforms';
import type { AlbumCard, PluginMeta, SourceScope, Track } from '../../types/music';
import { LocalLibraryTab } from './LocalLibraryTab';
import { CLOUD_PLATFORMS, PlatformConnectPane } from './PlatformConnectPane';
import { PlaylistSyncTab } from './PlaylistSyncTab';
import { PluginsTab } from './PluginsTab';
import { useSpatialTransition } from '../../lib/useSpatialTransition';

type SourceSection = CloudPlatformId | 'local' | 'sync' | 'plugins';

interface PluginSyncModalProps {
  open: boolean;
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>;
  playlists: AlbumCard[];
  plugins: PluginMeta[];
  sourceScope: SourceScope;
  localTracks: Track[];
  gravitySwitchEnabled?: boolean;
  onClose: () => void;
  onAccountConnected: (account: PlatformAccount, syncResult?: PlatformSyncResult) => void;
  onAccountSynced: (result: PlatformSyncResult) => void;
  onAccountLogout: (platform: CloudPlatformId) => void;
  onSyncedPlaylist: (card: AlbumCard) => void;
  onResyncedPlaylist: (card: AlbumCard) => void;
  onSetSourceScope: (scope: SourceScope) => void;
  onSetPlugins: (plugins: PluginMeta[]) => void;
  onSetLocalTracks: (tracks: Track[]) => void;
  onSetGravitySwitchEnabled?: (enabled: boolean) => void;
  onStatusMessage: (msg: string) => void;
}

const CLOUD_LIST: CloudPlatformId[] = ['qq', 'netease', 'kugou'];

export function PluginSyncModal({
  open,
  accounts,
  playlists,
  plugins,
  sourceScope,
  localTracks,
  gravitySwitchEnabled,
  onClose,
  onAccountConnected,
  onAccountSynced,
  onAccountLogout,
  onSyncedPlaylist,
  onResyncedPlaylist,
  onSetSourceScope,
  onSetPlugins,
  onSetLocalTracks,
  onSetGravitySwitchEnabled,
  onStatusMessage,
}: PluginSyncModalProps) {
  const [section, setSection] = useState<SourceSection>('netease');
  const spatial = useSpatialTransition(open, '[data-testid="bottom-source-trigger"]', 'bl');

  if (!spatial.shouldRender) {
    return null;
  }

  const isCloud = section === 'netease' || section === 'qq' || section === 'kugou';
  const activeCloudMeta = isCloud ? CLOUD_PLATFORMS[section] : null;
  const headerGlow = activeCloudMeta
    ? activeCloudMeta.glowRgba
    : section === 'local'
      ? 'rgba(197, 155, 95, 0.22)'
      : 'rgba(120, 140, 210, 0.18)';

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-2.5"
      style={spatial.backdropStyle}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="音源与歌单同步"
        ref={spatial.panelRef as React.RefObject<HTMLDivElement>}
        style={spatial.panelStyle}
        onClick={(e) => e.stopPropagation()}
        className="apple-glass-panel flex max-h-[calc(100dvh-1.25rem)] w-[min(92vw,648px)] overflow-hidden rounded-[22px] text-[#f5f5f7]"
      >
        {/* Left VinylAUDIO-style AUDIO SOURCES rail */}
        <aside className="flex w-[150px] shrink-0 flex-col justify-between border-r border-white/10 bg-black/28 p-2 sm:w-[180px] sm:p-2.5">
          <div className="space-y-1.5">
            <p className="px-2 pt-0.5 pb-1 text-[10px] font-semibold tracking-[0.2em] text-white/38 uppercase">
              AUDIO SOURCES
            </p>

            {CLOUD_LIST.map((pid) => {
              const meta = CLOUD_PLATFORMS[pid];
              const acc = accounts[pid];
              const active = section === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setSection(pid)}
                  className={[
                    'flex w-full items-center justify-between gap-2 rounded-2xl border px-2.5 py-2 text-left transition-all',
                    active
                      ? 'border-white/22 bg-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                      : 'border-transparent hover:bg-white/[0.05]',
                  ].join(' ')}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${meta.badgeBg}`}
                    >
                      {meta.emblem}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-medium text-white/92">{meta.name}</p>
                      <p className="flex items-center gap-1 truncate text-[10px] text-white/48">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            acc ? 'bg-emerald-400' : 'bg-white/25'
                          }`}
                        />
                        <span className="truncate">{acc ? acc.nickname : '未连接'}</span>
                      </p>
                    </div>
                  </div>
                  {acc?.avatarUrl && (
                    <img
                      src={acc.avatarUrl}
                      alt=""
                      className="hidden h-6 w-6 shrink-0 rounded-full border border-white/15 object-cover sm:block"
                    />
                  )}
                </button>
              );
            })}

            <button
              type="button"
              role="tab"
              aria-selected={section === 'local'}
              onClick={() => setSection('local')}
              className={[
                'flex w-full items-center gap-2.5 rounded-2xl border px-2.5 py-2 text-left transition-all',
                section === 'local'
                  ? 'border-white/22 bg-white/10'
                  : 'border-transparent hover:bg-white/[0.05]',
              ].join(' ')}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-600/85 text-[11px] font-bold text-white">
                <HardDrive className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[12px] font-medium text-white/92">本地曲库</p>
                <p className="truncate text-[10px] text-white/48">
                  {localTracks.length > 0 ? `${localTracks.length} 首本地` : '未关联'}
                </p>
              </div>
            </button>
          </div>

          {/* Bottom secondary tabs preserving MusicFree plugins & single-link sync */}
          <div
            role="tablist"
            aria-label="同步设置分页"
            className="mt-2 space-y-1 border-t border-white/10 pt-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={section === 'sync'}
              onClick={() => setSection('sync')}
              className={[
                'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                section === 'sync'
                  ? 'bg-white/12 text-white'
                  : 'text-white/55 hover:bg-white/[0.05] hover:text-white/85',
              ].join(' ')}
            >
              <Link2 className="h-3.5 w-3.5 shrink-0" />
              歌单同步
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === 'plugins'}
              onClick={() => setSection('plugins')}
              className={[
                'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                section === 'plugins'
                  ? 'bg-white/12 text-white'
                  : 'text-white/55 hover:bg-white/[0.05] hover:text-white/85',
              ].join(' ')}
            >
              <Puzzle className="h-3.5 w-3.5 shrink-0" />
              音源插件 ({availableRoutes(plugins).filter(item => sourceEnabled(item.id)).length + plugins.filter(p => p.enabled && !p.musicUrlSources).length})
            </button>
          </div>
        </aside>

        {/* Right platform-tinted detail panel */}
        <section
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
          style={{
            background: `radial-gradient(circle at 82% 8%, ${headerGlow}, transparent 58%)`,
          }}
        >
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/8 px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              {activeCloudMeta && (
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${activeCloudMeta.badgeBg}`}
                >
                  {activeCloudMeta.emblem}
                </span>
              )}
              <div className="min-w-0">
                <p className="text-[9.5px] font-semibold tracking-[0.18em] text-white/45 uppercase">
                  {activeCloudMeta
                    ? activeCloudMeta.enSubtitle
                    : section === 'local'
                      ? 'LOCAL LIBRARY'
                      : section === 'sync'
                        ? 'PLAYLIST LINK'
                        : 'PLAYBACK SOURCES'}
                </p>
                <h2 className="truncate text-[14px] font-semibold text-white/95">
                  {activeCloudMeta
                    ? `连接至 ${activeCloudMeta.name}`
                    : section === 'local'
                      ? '本地曲库与重力切歌'
                      : section === 'sync'
                        ? '歌单链接快速同步'
                        : '播放源'}
                </h2>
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
          </header>

          <div className="glass-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5 sm:py-4">
            {isCloud && (
              <PlatformConnectPane
                platform={section}
                account={accounts[section]}
                isActiveScope={sourceScope === section}
                onAccountConnected={onAccountConnected}
                onAccountSynced={onAccountSynced}
                onAccountLogout={onAccountLogout}
                onImportPlaylist={() => setSection('sync')}
                onSelectScope={onSetSourceScope}
                onStatusMessage={onStatusMessage}
              />
            )}
            {section === 'local' && (
              <LocalLibraryTab
                existingLocalTracks={localTracks}
                gravitySwitchEnabled={gravitySwitchEnabled}
                onSetLocalTracks={onSetLocalTracks}
                onSetGravitySwitchEnabled={onSetGravitySwitchEnabled}
                onStatusMessage={onStatusMessage}
              />
            )}
            {section === 'sync' && (
              <PlaylistSyncTab
                playlists={playlists}
                onSyncedPlaylist={onSyncedPlaylist}
                onResyncedPlaylist={onResyncedPlaylist}
                onStatusMessage={onStatusMessage}
              />
            )}
            {section === 'plugins' && (
              <PluginsTab
                plugins={plugins}
                sourceScope={sourceScope}
                onSetSourceScope={onSetSourceScope}
                onSetPlugins={onSetPlugins}
                onStatusMessage={onStatusMessage}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
