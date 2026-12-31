import { useListEntrance } from '../../lib/useListEntrance';
import { useMemo, useState } from 'react';
import { CheckCircle2, Disc3, Loader2, RefreshCw } from 'lucide-react';
import { formatSyncedAt, getPlatformMeta } from '../../lib/platformMeta';
import {
  parsePlaylistInput,
  resyncPlaylist,
  syncExternalPlaylist,
} from '../../plugins/playlistSync';
import { sharedPluginManager } from '../../plugins/runtime';
import type { AlbumCard } from '../../types/music';

interface PlaylistSyncTabProps {
  playlists: AlbumCard[];
  onSyncedPlaylist: (card: AlbumCard) => void;
  onResyncedPlaylist: (card: AlbumCard) => void;
  onStatusMessage: (msg: string) => void;
}

export function PlaylistSyncTab({
  playlists,
  onSyncedPlaylist,
  onResyncedPlaylist,
  onStatusMessage,
}: PlaylistSyncTabProps) {
  const syncedEntrance = useListEntrance('PlaylistSyncTab-synced');
  const [input, setInput] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [resyncingId, setResyncingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const detectedRef = useMemo(() => parsePlaylistInput(input), [input]);
  const detectedMeta = useMemo(() => {
    if (!detectedRef) {
      return null;
    }
    if (detectedRef.platform === 'unknown') {
      return {
        label: '数字歌单 ID',
        className: 'border-amber-300/25 bg-amber-500/16 text-amber-100',
      };
    }
    return getPlatformMeta(detectedRef.platform);
  }, [detectedRef]);

  const syncedPlaylists = useMemo(
    () => playlists.filter((card) => Boolean(card.sourceUrl)),
    [playlists],
  );

  const handleSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) {
      setErrorMsg('请先粘贴网易云、QQ音乐或酷狗歌单分享文本 / 链接');
      return;
    }
    setSyncing(true);
    setErrorMsg(null);
    try {
      const card = await syncExternalPlaylist(trimmed, sharedPluginManager);
      onSyncedPlaylist(card);
      setInput('');
      onStatusMessage(`已同步「${card.title}」(${card.tracks.length} 首)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '歌单同步失败，请稍后重试';
      setErrorMsg(msg);
    } finally {
      setSyncing(false);
    }
  };

  const handleResync = async (card: AlbumCard) => {
    setResyncingId(card.id);
    setErrorMsg(null);
    try {
      const updated = await resyncPlaylist(card, sharedPluginManager);
      onResyncedPlaylist(updated);
      onStatusMessage(`已更新「${updated.title}」(${updated.tracks.length} 首)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '重新同步失败';
      setErrorMsg(msg);
    } finally {
      setResyncingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={handleSync} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="playlist-sync-input"
            className="text-[12px] font-medium text-white/86"
          >
            粘贴歌单分享口令、链接或平台前缀 ID
          </label>
          {detectedMeta && detectedRef && (
            <span
              data-testid="detected-platform-badge"
              className={[
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium',
                detectedMeta.className,
              ].join(' ')}
            >
              <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
              <span>{detectedMeta.label}</span>
              <span className="opacity-70 tabular-nums">#{detectedRef.id}</span>
            </span>
          )}
        </div>

        <textarea
          id="playlist-sync-input"
          rows={2}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (errorMsg) {
              setErrorMsg(null);
            }
          }}
          placeholder="例如：网易云 https://music.163.com/playlist?id=...、QQ音乐、酷狗分享链接或 netease:123456"
          className="w-full resize-none rounded-2xl border border-white/14 bg-white/[0.06] px-3.5 py-2 text-[12.5px] leading-relaxed text-white placeholder:text-white/38 focus:border-white/35 focus:outline-none"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[10.5px] text-white/46">
            <span>支持：</span>
            <span className="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-rose-100/85">网易云</span>
            <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-emerald-100/85">QQ音乐</span>
            <span className="rounded-full bg-sky-500/15 px-1.5 py-0.5 text-sky-100/85">酷狗</span>
          </div>

          <button
            type="submit"
            disabled={syncing}
            className="apple-glass-pill flex h-8 items-center gap-1.5 rounded-full bg-white/16 px-4 text-[12px] font-medium text-white hover:bg-white/24 disabled:opacity-50"
          >
            {syncing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>同步到 3D 歌单架</span>
          </button>
        </div>

        {errorMsg && (
          <p role="alert" className="rounded-xl border border-rose-400/25 bg-rose-500/12 px-3 py-1.5 text-[11.5px] text-rose-100">
            {errorMsg}
          </p>
        )}
      </form>

      <div className="flex flex-col gap-1.5 pt-1">
        <div className="flex items-center justify-between text-[11.5px] text-white/56">
          <span>已同步的外部歌单 ({syncedPlaylists.length})</span>
        </div>

        {syncedPlaylists.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/12 bg-white/[0.03] px-4 py-4 text-center text-[11.5px] text-white/46">
            暂无外部同步歌单，粘贴上方分享链接即可一键导入
          </div>
        ) : (
          <ul ref={syncedEntrance} className="flex flex-col gap-1.5">
            {syncedPlaylists.map((card) => {
              const meta = getPlatformMeta(card.platform);
              const isBusy = resyncingId === card.id;
              return (
                <li
                  key={card.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="h-9 w-9 shrink-0 overflow-hidden rounded-[8px] border border-white/14 bg-white/5">
                      {card.artwork ? (
                        <img src={card.artwork} alt={card.title} className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-white/42">
                          <Disc3 className="h-4 w-4" strokeWidth={1.5} />
                        </span>
                      )}
                    </span>
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate text-[12.5px] font-medium text-white/92">
                        {card.title}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10.5px] text-white/48">
                        <span className={['rounded-full border px-1.5 py-0 text-[9.5px]', meta.className].join(' ')}>
                          {meta.shortLabel}
                        </span>
                        <span>{card.tracks.length} 首</span>
                        <span>· {formatSyncedAt(card.syncedAt)}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleResync(card)}
                    className="apple-glass-chip flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] text-white/84 disabled:opacity-45"
                  >
                    <RefreshCw className={['h-3 w-3', isBusy ? 'animate-spin' : ''].join(' ')} />
                    <span>重新同步</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
