import { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Disc3, Loader2, Play, Plus, Search, X } from 'lucide-react';
import {
  formatTime,
  getPlatformMeta,
  getQualityBadge,
} from '../../lib/platformMeta';
import { sharedPluginManager } from '../../plugins/runtime';
import {
  searchDirectPlatforms,
  type CloudPlatformId,
  type PlatformAccount,
} from '../../services/platforms';
import type { AlbumCard, SourceScope, Track } from '../../types/music';
import { useSpatialTransition } from '../../lib/useSpatialTransition';

interface SearchOverlayProps {
  open: boolean;
  albums: AlbumCard[];
  playlists: AlbumCard[];
  exploreCards: AlbumCard[];
  sourceScope: SourceScope;
  accounts?: Partial<Record<CloudPlatformId, PlatformAccount>>;
  likedTrackIds: Set<string>;
  onClose: () => void;
  onPlayTrack: (track: Track, queue: Track[]) => void;
  onAddToQueue: (track: Track) => void;
  onBookmarkTrack: (track: Track) => void;
}

type SearchFilterTab = 'all' | 'netease' | 'qq' | 'kugou' | 'plugin';

const SEARCH_FILTER_TABS: ReadonlyArray<{ id: SearchFilterTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'netease', label: '网易云' },
  { id: 'qq', label: 'QQ' },
  { id: 'kugou', label: '酷狗' },
  { id: 'plugin', label: '插件' },
];

function collectLocalTracks(
  albums: AlbumCard[],
  playlists: AlbumCard[],
  exploreCards: AlbumCard[],
): Track[] {
  const seen = new Set<string>();
  const output: Track[] = [];
  for (const card of [...albums, ...playlists, ...exploreCards]) {
    for (const track of card.tracks) {
      if (!seen.has(track.id)) {
        seen.add(track.id);
        output.push(track);
      }
    }
  }
  return output;
}

export function SearchOverlay({
  open,
  albums,
  playlists,
  exploreCards,
  sourceScope,
  accounts = {},
  likedTrackIds,
  onClose,
  onPlayTrack,
  onAddToQueue,
  onBookmarkTrack,
}: SearchOverlayProps) {
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [directTracks, setDirectTracks] = useState<Track[]>([]);
  const [pluginTracks, setPluginTracks] = useState<Track[]>([]);
  const [filterTab, setFilterTab] = useState<SearchFilterTab>('all');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const spatial = useSpatialTransition(open, '[data-testid="top-search-trigger"]', 'tr');

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  const allLocalTracks = useMemo(
    () => collectLocalTracks(albums, playlists, exploreCards),
    [albums, playlists, exploreCards],
  );

  const localResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [];
    }
    return allLocalTracks.filter(
      (track) =>
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.album.toLowerCase().includes(q),
    );
  }, [allLocalTracks, query]);

  const filteredOnlineTracks = useMemo(() => {
    if (filterTab === 'plugin') return pluginTracks;
    if (filterTab === 'netease' || filterTab === 'qq' || filterTab === 'kugou') {
      return directTracks.filter((t) => t.platform === filterTab);
    }
    const seen = new Set<string>();
    return [...directTracks, ...pluginTracks].filter((t) => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
  }, [directTracks, filterTab, pluginTracks]);

  if (!spatial.shouldRender) {
    return null;
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    setSubmittedQuery(trimmed);
    if (!trimmed) {
      requestSeqRef.current += 1;
      setSearching(false);
      setDirectTracks([]);
      setPluginTracks([]);
      setSearchError(null);
      return;
    }

    const reqId = requestSeqRef.current + 1;
    requestSeqRef.current = reqId;
    setSearching(true);
    setSearchError(null);
    try {
      const [directRes, pluginRes] = await Promise.allSettled([
        searchDirectPlatforms(trimmed, accounts, 'all'),
        sharedPluginManager.searchAll(trimmed, 'music', sourceScope),
      ]);
      if (requestSeqRef.current !== reqId) {
        return;
      }
      const nextDirect = directRes.status === 'fulfilled' ? directRes.value : [];
      const nextPlugin =
        pluginRes.status === 'fulfilled'
          ? pluginRes.value.filter(
              (item): item is Track =>
                Boolean(item) && typeof item === 'object' && 'artist' in item,
            )
          : [];
      setDirectTracks(nextDirect);
      setPluginTracks(nextPlugin);
      if (directRes.status === 'rejected' && pluginRes.status === 'rejected') {
        setSearchError('在线音源搜索失败，请检查网络连接');
      }
    } catch (err) {
      if (requestSeqRef.current !== reqId) {
        return;
      }
      setSearchError(err instanceof Error ? err.message : '在线音源搜索失败');
      setDirectTracks([]);
      setPluginTracks([]);
    } finally {
      if (requestSeqRef.current === reqId) {
        setSearching(false);
      }
    }
  };

  const renderTrackRow = (track: Track, groupQueue: Track[]) => {
    const platformMeta = getPlatformMeta(track.platform);
    const liked = likedTrackIds.has(track.id);
    return (
      <li
        key={track.id}
        className="group flex items-center justify-between gap-2.5 rounded-2xl border border-white/8 bg-white/[0.04] px-3 py-2 transition-colors hover:border-white/20 hover:bg-white/[0.08]"
      >
        <button
          type="button"
          onClick={() => {
            onPlayTrack(track, groupQueue);
            onClose();
          }}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-[8px] border border-white/12 bg-black/30">
            {track.artwork ? (
              <img src={track.artwork} alt={track.title} className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-white/40">
                <Disc3 className="h-4 w-4" strokeWidth={1.5} />
              </span>
            )}
            <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
              <Play className="h-3.5 w-3.5 fill-current text-white" />
            </span>
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[12.5px] font-medium text-white/92">
                {track.title}
              </span>
              <span
                className={[
                  'shrink-0 rounded-full border px-1.5 py-0 text-[9.5px] font-medium',
                  platformMeta.className,
                ].join(' ')}
              >
                {platformMeta.shortLabel}
              </span>
              {track.quality && (
                <span className="shrink-0 rounded-full border border-white/16 bg-white/10 px-1.5 py-0 text-[9px] text-white/75">
                  {getQualityBadge(track.quality)}
                </span>
              )}
            </div>
            <div className="truncate text-[10.5px] text-white/50">
              {track.artist}
              {track.album ? ` · ${track.album}` : ''}
              {track.duration > 0 ? ` · ${formatTime(track.duration)}` : ''}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={`加入队列 ${track.title}`}
            title="加入队列"
            onClick={() => onAddToQueue(track)}
            className="apple-dock-btn h-7 w-7 text-white/62 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            aria-label={`收藏 ${track.title} 到书架`}
            title="收藏到书架"
            onClick={() => onBookmarkTrack(track)}
            className={[
              'apple-dock-btn h-7 w-7',
              liked ? 'text-rose-300' : 'text-white/62 hover:text-rose-200',
            ].join(' ')}
          >
            <Bookmark
              className={['h-3.5 w-3.5', liked ? 'fill-current' : ''].join(' ')}
              strokeWidth={1.8}
            />
          </button>
        </div>
      </li>
    );
  };

  const hasKeyword = Boolean((submittedQuery || query).trim());

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/48 px-3 pt-[max(1rem,var(--safe-top))] pb-3 sm:pt-12"
      style={spatial.backdropStyle}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局音乐搜索"
        ref={spatial.panelRef as React.RefObject<HTMLDivElement>}
        style={spatial.panelStyle}
        onClick={(e) => e.stopPropagation()}
        className="apple-glass-panel flex max-h-[calc(100dvh-2rem)] w-[min(90vw,560px)] flex-col overflow-hidden rounded-[26px] text-[#f5f5f7] sm:max-h-[78dvh]"
      >
        <form
          onSubmit={(e) => void handleSearch(e)}
          className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-2.5"
        >
          <Search className="h-4 w-4 shrink-0 text-white/52" strokeWidth={1.8} />
          <input
            ref={inputRef}
            type="search"
            role="searchbox"
            aria-label="搜索歌曲、歌手或专辑"
            value={query}
            onChange={(e) => {
              const nextVal = e.target.value;
              setQuery(nextVal);
              if (!nextVal.trim()) {
                requestSeqRef.current += 1;
                setSearching(false);
                setSubmittedQuery('');
                setDirectTracks([]);
                setPluginTracks([]);
                setSearchError(null);
              }
            }}
            placeholder="搜索本地曲库与已启用插件音源…"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-white/40 focus:outline-none"
          />
          <button
            type="submit"
            disabled={searching}
            className="apple-glass-chip flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-[11.5px] text-white/88 disabled:opacity-45"
          >
            {searching && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>搜索</span>
          </button>
          <button
            type="button"
            aria-label="关闭搜索"
            onClick={onClose}
            className="apple-dock-btn h-7 w-7 text-white/62 hover:text-white"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </form>

        <div className="glass-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
          {!hasKeyword && (
            <p className="py-6 text-center text-[12px] text-white/45">
              输入关键词后按 Enter，可同时检索本地曲库与在线音源插件
            </p>
          )}

          {searchError && (
            <p role="alert" className="rounded-xl border border-rose-400/25 bg-rose-500/12 px-3 py-1.5 text-[11.5px] text-rose-100">
              {searchError}
            </p>
          )}

          {localResults.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <h3 className="px-1 text-[11px] font-medium tracking-wide text-white/52">
                本地与已同步曲库 ({localResults.length})
              </h3>
              <ul className="flex flex-col gap-1.5">
                {localResults.map((track) => renderTrackRow(track, localResults))}
              </ul>
            </section>
          )}

          {(directTracks.length > 0 || pluginTracks.length > 0) && (
            <section className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h3 className="text-[11px] font-medium tracking-wide text-white/52">
                  全网三平台聚合结果 ({filteredOnlineTracks.length})
                </h3>
                <div role="tablist" aria-label="搜索平台筛选" className="flex items-center gap-1">
                  {SEARCH_FILTER_TABS.map((tab) => {
                    const active = filterTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilterTab(tab.id)}
                        className={[
                          'rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                          active
                            ? 'border-white/35 bg-white/20 text-white'
                            : 'border-white/10 bg-white/[0.04] text-white/60 hover:text-white',
                        ].join(' ')}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {filteredOnlineTracks.length > 0 ? (
                <ul className="flex flex-col gap-1.5">
                  {filteredOnlineTracks.map((track) => renderTrackRow(track, filteredOnlineTracks))}
                </ul>
              ) : (
                <p className="py-3 text-center text-[11px] text-white/44">
                  当前平台暂无结果，可切换上方标签查看其他平台
                </p>
              )}
            </section>
          )}

          {hasKeyword && !searching && localResults.length === 0 && directTracks.length === 0 && pluginTracks.length === 0 && (
            <p className="py-6 text-center text-[12px] text-white/46">
              未找到匹配曲目，可尝试切换音源或导入 MusicFree 插件
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
