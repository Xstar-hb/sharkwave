import { useListEntrance } from '../../lib/useListEntrance';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Disc3,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  formatTime,
  getPlatformMeta,
  getQualityBadge,
} from '../../lib/platformMeta';
import { sharedPluginManager } from '../../plugins/runtime';
import {
  CommonsSearchError,
  isCommonsSearchCancelled,
  searchCommonsAudio,
  type CommonsSearchErrorKind,
} from '../../services/commonsAudioService';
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

type SearchFilterTab =
  | 'all'
  | 'commons'
  | 'local'
  | 'netease'
  | 'qq'
  | 'kugou'
  | 'plugin';

const SEARCH_FILTER_TABS: ReadonlyArray<{ id: SearchFilterTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'local', label: '本地' },
  { id: 'netease', label: '网易云' },
  { id: 'qq', label: 'QQ' },
  { id: 'kugou', label: '酷狗' },
  { id: 'plugin', label: '自定义' },
  { id: 'commons', label: '开放曲库' },
];

export const SEARCH_SOURCE_DEADLINE_MS = 6000;

type SourceStatus = 'idle' | 'loading' | 'success' | 'error';
type AsyncSourceKey = 'commons' | 'direct' | 'plugin';

type CommonsFailureKind = Exclude<CommonsSearchErrorKind, 'cancelled'>;

interface CommonsErrorState {
  kind: CommonsFailureKind;
  message: string;
}

interface CommonsSourceState {
  query: string;
  status: SourceStatus;
  tracks: Track[];
  filteredCount: number;
  error: CommonsErrorState | null;
}

interface DirectSourceState {
  query: string;
  status: SourceStatus;
  platform: CloudPlatformId | 'all';
  tracks: Track[];
  error: string | null;
}

interface PluginSourceState {
  query: string;
  status: SourceStatus;
  tracks: Track[];
  error: string | null;
}

interface SearchPlan {
  commons: boolean;
  direct: boolean;
  directPlatform: CloudPlatformId | 'all';
  plugin: boolean;
  pluginScope: SourceScope;
}

const IDLE_COMMONS_STATE: CommonsSourceState = {
  query: '',
  status: 'idle',
  tracks: [],
  filteredCount: 0,
  error: null,
};

const IDLE_DIRECT_STATE: DirectSourceState = {
  query: '',
  status: 'idle',
  platform: 'all',
  tracks: [],
  error: null,
};

const IDLE_PLUGIN_STATE: PluginSourceState = {
  query: '',
  status: 'idle',
  tracks: [],
  error: null,
};

function createCommonsIdle(): CommonsSourceState {
  return { ...IDLE_COMMONS_STATE, tracks: [] };
}

function createDirectIdle(): DirectSourceState {
  return { ...IDLE_DIRECT_STATE, tracks: [] };
}

function createPluginIdle(): PluginSourceState {
  return { ...IDLE_PLUGIN_STATE, tracks: [] };
}

class SourceTimeoutError extends Error {}
class SourceCancelledError extends Error {}

function isSourceCancelled(error: unknown): boolean {
  return error instanceof SourceCancelledError;
}

function withDeadline<T>(
  promise: Promise<T>,
  deadlineMs: number,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(new SourceCancelledError());
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new SourceCancelledError());
    };
    const onTimeout = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new SourceTimeoutError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(onTimeout, deadlineMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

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

function describeCommonsFailure(error: unknown): CommonsErrorState {
  if (error instanceof CommonsSearchError) {
    switch (error.kind) {
      case 'offline':
        return {
          kind: 'offline',
          message: '网络不可用：无法连接开放曲库，请检查网络后重试。',
        };
      case 'timeout':
        return {
          kind: 'timeout',
          message: '开放曲库请求超时：服务响应过慢，请稍后重试。',
        };
      case 'busy':
        return {
          kind: 'busy',
          message: '开放曲库服务繁忙：Wikimedia Commons 暂时无法处理请求，请稍后重试。',
        };
      case 'permission':
        return {
          kind: 'permission',
          message: '开放曲库访问受限：接口拒绝当前请求（无权限或访问受限）。',
        };
      case 'invalid':
        return {
          kind: 'invalid',
          message: '开放曲库返回异常：暂时无法解析搜索结果，请稍后重试。',
        };
      case 'service':
        return {
          kind: 'service',
          message: '开放曲库服务返回异常，请稍后重试。',
        };
      case 'cancelled':
        return {
          kind: 'service',
          message: '开放曲库搜索已取消。',
        };
    }
  }
  return {
    kind: 'service',
    message: '开放曲库暂时不可用，请稍后重试。',
  };
}

/**
 * Only treats explicit HTTP 401/403 or recognizable authentication/permission
 * codes/messages as real auth signals; generic network or timeout failures stay neutral.
 */
function extractAuthSignal(error: unknown): 'expired' | 'permission' | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const candidate = error as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    message?: unknown;
    response?: { status?: unknown };
    data?: { code?: unknown };
  };
  const status = Number(candidate.status ?? candidate.statusCode ?? candidate.response?.status);
  if (status === 401) {
    return 'expired';
  }
  if (status === 403) {
    return 'permission';
  }
  const rawCode = candidate.code ?? candidate.data?.code;
  const code = typeof rawCode === 'string' ? rawCode.toLowerCase() : '';
  if (
    [
      'notloggedin',
      'login-required',
      'auth-required',
      'unauthorized',
      'expired',
      'session-expired',
    ].includes(code)
  ) {
    return 'expired';
  }
  if (['badaccess', 'permissiondenied', 'forbidden'].includes(code)) {
    return 'permission';
  }
  const message = typeof candidate.message === 'string' ? candidate.message : '';
  if (
    /登录已失效|登录过期|未登录|重新登录|not\s*logged\s*in|session\s*expired|\b401\b/i.test(
      message,
    )
  ) {
    return 'expired';
  }
  if (/无权限|访问被拒绝|permission\s*denied|access\s*denied|\b403\b/i.test(message)) {
    return 'permission';
  }
  return null;
}

function getRestrictedTab(sourceScope: SourceScope): SearchFilterTab | null {
  const scope = (sourceScope ?? 'all').trim() || 'all';
  if (scope === 'all') {
    return null;
  }
  if (scope === 'local') {
    return 'local';
  }
  if (scope === 'netease' || scope === 'qq' || scope === 'kugou') {
    return scope;
  }
  return 'plugin';
}

function isFilterTabAllowed(tab: SearchFilterTab, sourceScope: SourceScope): boolean {
  const restricted = getRestrictedTab(sourceScope);
  return restricted === null || tab === restricted;
}

function buildSearchPlan(
  effectiveFilter: SearchFilterTab,
  sourceScope: SourceScope,
): SearchPlan {
  if (effectiveFilter === 'commons') {
    return {
      commons: true,
      direct: false,
      directPlatform: 'all',
      plugin: false,
      pluginScope: 'all',
    };
  }
  if (effectiveFilter === 'local') {
    return {
      commons: false,
      direct: false,
      directPlatform: 'all',
      plugin: false,
      pluginScope: 'all',
    };
  }
  if (effectiveFilter === 'netease' || effectiveFilter === 'qq' || effectiveFilter === 'kugou') {
    return {
      commons: false,
      direct: true,
      directPlatform: effectiveFilter,
      plugin: false,
      pluginScope: 'all',
    };
  }
  if (effectiveFilter === 'plugin') {
    return {
      commons: false,
      direct: false,
      directPlatform: 'all',
      plugin: true,
      pluginScope: sourceScope === 'all' ? 'all' : sourceScope,
    };
  }
  // Default 'all' keeps every available source parallel, while honoring a restricted scope.
  if (sourceScope === 'local') {
    return {
      commons: false,
      direct: false,
      directPlatform: 'all',
      plugin: false,
      pluginScope: 'all',
    };
  }
  if (sourceScope === 'netease' || sourceScope === 'qq' || sourceScope === 'kugou') {
    return {
      commons: false,
      direct: true,
      directPlatform: sourceScope,
      plugin: false,
      pluginScope: 'all',
    };
  }
  if (sourceScope !== 'all') {
    return {
      commons: false,
      direct: false,
      directPlatform: 'all',
      plugin: true,
      pluginScope: sourceScope,
    };
  }
  return {
    commons: true,
    direct: true,
    directPlatform: 'all',
    plugin: true,
    pluginScope: 'all',
  };
}

function buildAccountsFingerprint(
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
): string {
  const platforms: CloudPlatformId[] = ['netease', 'qq', 'kugou'];
  return platforms
    .map((platform) => {
      const account = accounts[platform];
      if (!account) {
        return `${platform}:`;
      }
      return [
        platform,
        account.platform,
        account.uid,
        account.nickname,
        account.loginMethod,
        account.authStatus ?? '',
        account.cookie ?? '',
        account.token ?? '',
        account.statusReason ?? '',
        account.visible ? '1' : '0',
        account.vip ? '1' : '0',
        account.playbackKeyReady ? '1' : '0',
        account.canReadPlaylists ? '1' : '0',
        account.canPlayFormalTracks ? '1' : '0',
      ].join('\u0001');
    })
    .join('\u0002');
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
  const openResultsEntrance = useListEntrance('SearchOverlay-openResults');
  const localResultsEntrance = useListEntrance('SearchOverlay-localResults');
  const onlineResultsEntrance = useListEntrance('SearchOverlay-onlineResults');
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const submittedQueryRef = useRef('');
  const [filterTab, setFilterTab] = useState<SearchFilterTab>('all');
  const [commonsState, setCommonsState] = useState<CommonsSourceState>(createCommonsIdle);
  const [directState, setDirectState] = useState<DirectSourceState>(createDirectIdle);
  const [pluginState, setPluginState] = useState<PluginSourceState>(createPluginIdle);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const requestIdsRef = useRef<Record<AsyncSourceKey, number>>({
    commons: 0,
    direct: 0,
    plugin: 0,
  });
  const controllersRef = useRef<Partial<Record<AsyncSourceKey, AbortController>>>({});
  const generationRef = useRef(0);
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const spatial = useSpatialTransition(open, '[data-testid="top-search-trigger"]', 'tr');

  const abortInFlight = useCallback(() => {
    generationRef.current += 1;
    const controllers = controllersRef.current;
    (Object.keys(controllers) as AsyncSourceKey[]).forEach((source) => {
      controllers[source]?.abort();
    });
    controllersRef.current = {};
  }, []);

  const resetAllSearch = useCallback(() => {
    abortInFlight();
    submittedQueryRef.current = '';
    setSubmittedQuery('');
    setCommonsState(createCommonsIdle());
    setDirectState(createDirectIdle());
    setPluginState(createPluginIdle());
    setAuthNotice(null);
  }, [abortInFlight]);

  const cancelOngoing = useCallback(() => {
    abortInFlight();
    setCommonsState((prev) => (prev.status === 'loading' ? createCommonsIdle() : prev));
    setDirectState((prev) => (prev.status === 'loading' ? createDirectIdle() : prev));
    setPluginState((prev) => (prev.status === 'loading' ? createPluginIdle() : prev));
  }, [abortInFlight]);

  const accountFingerprint = useMemo(() => buildAccountsFingerprint(accounts), [accounts]);
  const prevAccountFingerprintRef = useRef(accountFingerprint);
  const prevSourceScopeRef = useRef(sourceScope);

  useEffect(() => {
    const accountChanged = prevAccountFingerprintRef.current !== accountFingerprint;
    const scopeChanged = prevSourceScopeRef.current !== sourceScope;
    prevAccountFingerprintRef.current = accountFingerprint;
    prevSourceScopeRef.current = sourceScope;
    if (!accountChanged && !scopeChanged) {
      return;
    }
    // Account switch/logout or source-scope change invalidates every cached/loading result.
    abortInFlight();
    submittedQueryRef.current = '';
    setSubmittedQuery('');
    setCommonsState(createCommonsIdle());
    setDirectState(createDirectIdle());
    setPluginState(createPluginIdle());
    setAuthNotice(null);
    setQuery('');
    if (scopeChanged) {
      setFilterTab('all');
    }
  }, [abortInFlight, accountFingerprint, sourceScope]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      return;
    }
    abortInFlight();
    setCommonsState((prev) => (prev.status === 'loading' ? createCommonsIdle() : prev));
    setDirectState((prev) => (prev.status === 'loading' ? createDirectIdle() : prev));
    setPluginState((prev) => (prev.status === 'loading' ? createPluginIdle() : prev));
  }, [abortInFlight, open]);

  useEffect(
    () => () => {
      abortInFlight();
    },
    [abortInFlight],
  );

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

  const hasExpiredAccount = useMemo(
    () => Object.values(accounts).some((account) => account?.authStatus === 'expired'),
    [accounts],
  );

  if (!spatial.shouldRender) {
    return null;
  }

  const noteAuthSignal = (error: unknown) => {
    const signal = extractAuthSignal(error);
    if (signal === 'expired') {
      setAuthNotice('部分平台登录已失效，请在账号页重新登录后重试。');
    } else if (signal === 'permission') {
      setAuthNotice('当前账号无权限访问部分平台，请检查账号权限。');
    }
  };

  const clearController = (source: AsyncSourceKey, controller: AbortController) => {
    if (controllersRef.current[source] === controller) {
      delete controllersRef.current[source];
    }
  };

  const startCommons = (queryForSearch: string) => {
    const source: AsyncSourceKey = 'commons';
    controllersRef.current[source]?.abort();
    const controller = new AbortController();
    controllersRef.current[source] = controller;
    requestIdsRef.current[source] += 1;
    const reqId = requestIdsRef.current[source];
    const generation = generationRef.current;
    const isCurrent = () =>
      generationRef.current === generation &&
      requestIdsRef.current[source] === reqId &&
      !controller.signal.aborted;
    void (async () => {
      try {
        const result = await searchCommonsAudio(queryForSearch, {
          signal: controller.signal,
        });
        if (!isCurrent()) return;
        setCommonsState({
          query: queryForSearch,
          status: 'success',
          tracks: result.tracks,
          filteredCount: result.filteredCount,
          error: null,
        });
      } catch (error) {
        if (!isCurrent() || isCommonsSearchCancelled(error)) return;
        setCommonsState({
          query: queryForSearch,
          status: 'error',
          tracks: [],
          filteredCount: 0,
          error: describeCommonsFailure(error),
        });
      } finally {
        clearController(source, controller);
      }
    })();
  };

  const startDirect = (queryForSearch: string, platform: CloudPlatformId | 'all') => {
    const source: AsyncSourceKey = 'direct';
    controllersRef.current[source]?.abort();
    const controller = new AbortController();
    controllersRef.current[source] = controller;
    requestIdsRef.current[source] += 1;
    const reqId = requestIdsRef.current[source];
    const generation = generationRef.current;
    const isCurrent = () =>
      generationRef.current === generation &&
      requestIdsRef.current[source] === reqId &&
      !controller.signal.aborted;
    const received: Track[] = [];
    const onResult = (tracks: Track[]) => {
      if (!isCurrent() || controllersRef.current[source] !== controller) return;
      received.push(...tracks);
      setDirectState(previous => ({ ...previous, tracks: [...received] }));
    };
    void (async () => {
      try {
        const request = searchDirectPlatforms(queryForSearch, accountsRef.current, platform, undefined, onResult);
        const tracks = await withDeadline(
          request,
          SEARCH_SOURCE_DEADLINE_MS,
          controller.signal,
        );
        if (!isCurrent()) return;
        setDirectState({
          query: queryForSearch,
          status: 'success',
          platform,
          tracks,
          error: null,
        });
      } catch (error) {
        if (!isCurrent() || isSourceCancelled(error)) return;
        if (error instanceof SourceTimeoutError) {
          setDirectState({
            query: queryForSearch,
            status: 'error',
            platform,
            tracks: received,
            error: '平台音源搜索超时，请稍后重试',
          });
        } else {
          setDirectState({
            query: queryForSearch,
            status: 'error',
            platform,
            tracks: received,
            error: '平台音源搜索失败，请检查网络连接',
          });
          noteAuthSignal(error);
        }
      } finally {
        clearController(source, controller);
      }
    })();
  };

  const startPlugin = (queryForSearch: string, scope: SourceScope) => {
    const source: AsyncSourceKey = 'plugin';
    controllersRef.current[source]?.abort();
    const controller = new AbortController();
    controllersRef.current[source] = controller;
    requestIdsRef.current[source] += 1;
    const reqId = requestIdsRef.current[source];
    const generation = generationRef.current;
    const isCurrent = () =>
      generationRef.current === generation &&
      requestIdsRef.current[source] === reqId &&
      !controller.signal.aborted;
    const received: Track[] = [];
    const onResult = (tracks: Track[]) => {
      if (!isCurrent() || controllersRef.current[source] !== controller) return;
      received.push(...tracks);
      setPluginState(previous => ({ ...previous, tracks: [...received] }));
    };
    void (async () => {
      try {
        const request = sharedPluginManager.searchAll(queryForSearch, 'music', scope, 1, onResult);
        const pluginItems = await withDeadline(
          request,
          SEARCH_SOURCE_DEADLINE_MS,
          controller.signal,
        );
        if (!isCurrent()) return;
        const nextPlugin = pluginItems.filter(
          (item): item is Track =>
            Boolean(item) && typeof item === 'object' && 'artist' in item,
        );
        setPluginState({
          query: queryForSearch,
          status: 'success',
          tracks: nextPlugin,
          error: null,
        });
      } catch (error) {
        if (!isCurrent() || isSourceCancelled(error)) return;
        if (error instanceof SourceTimeoutError) {
          setPluginState({
            query: queryForSearch,
            status: 'error',
            tracks: received,
            error: '插件音源搜索超时，请稍后重试',
          });
        } else {
          setPluginState({
            query: queryForSearch,
            status: 'error',
            tracks: received,
            error: '插件音源搜索失败，请检查插件配置或网络连接',
          });
          noteAuthSignal(error);
        }
      } finally {
        clearController(source, controller);
      }
    })();
  };

  const runSources = (rawQuery: string, targets: AsyncSourceKey[], plan: SearchPlan) => {
    const q = rawQuery.trim();
    if (!q) return;
    const queryChanged = submittedQueryRef.current !== q;
    if (queryChanged) {
      abortInFlight();
      setAuthNotice(null);
    }
    submittedQueryRef.current = q;
    setSubmittedQuery(q);

    const wantsCommons = targets.includes('commons') && plan.commons;
    const wantsDirect = targets.includes('direct') && plan.direct;
    const wantsPlugin = targets.includes('plugin') && plan.plugin;

    if (queryChanged) {
      setCommonsState(
        wantsCommons
          ? { ...createCommonsIdle(), query: q, status: 'loading' }
          : createCommonsIdle(),
      );
      setDirectState(
        wantsDirect
          ? {
              ...createDirectIdle(),
              query: q,
              status: 'loading',
              platform: plan.directPlatform,
            }
          : createDirectIdle(),
      );
      setPluginState(
        wantsPlugin ? { ...createPluginIdle(), query: q, status: 'loading' } : createPluginIdle(),
      );
    } else {
      if (wantsCommons) {
        setCommonsState({ ...createCommonsIdle(), query: q, status: 'loading' });
      }
      if (wantsDirect) {
        setDirectState({
          ...createDirectIdle(),
          query: q,
          status: 'loading',
          platform: plan.directPlatform,
        });
      }
      if (wantsPlugin) {
        setPluginState({ ...createPluginIdle(), query: q, status: 'loading' });
      }
    }

    // Launch all selected sources in parallel; other sources keep their completed state.
    if (wantsCommons) startCommons(q);
    if (wantsDirect) startDirect(q, plan.directPlatform);
    if (wantsPlugin) startPlugin(q, plan.pluginScope);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      resetAllSearch();
      return;
    }
    const effective = getRestrictedTab(sourceScope) ?? filterTab;
    const plan = buildSearchPlan(effective, sourceScope);
    const targets: AsyncSourceKey[] = [];
    if (plan.commons) targets.push('commons');
    if (plan.direct) targets.push('direct');
    if (plan.plugin) targets.push('plugin');
    runSources(trimmed, targets, plan);
  };

  const handleSelectFilterTab = (nextTab: SearchFilterTab) => {
    if (!isFilterTabAllowed(nextTab, sourceScope)) {
      return;
    }
    setFilterTab(nextTab);
    const q = submittedQueryRef.current.trim();
    if (!q) {
      return;
    }
    const effective = getRestrictedTab(sourceScope) ?? nextTab;
    const plan = buildSearchPlan(effective, sourceScope);
    const targets: AsyncSourceKey[] = [];
    if (plan.commons && (commonsState.query !== q || commonsState.status === 'idle')) {
      targets.push('commons');
    }
    if (plan.direct) {
      const coversPlatform =
        directState.platform === 'all' || directState.platform === plan.directPlatform;
      if (directState.query !== q || directState.status === 'idle' || !coversPlatform) {
        targets.push('direct');
      }
    }
    if (plan.plugin && (pluginState.query !== q || pluginState.status === 'idle')) {
      targets.push('plugin');
    }
    if (targets.length > 0) {
      runSources(q, targets, plan);
    }
  };

  const handleRetryCommons = () => {
    const q = submittedQueryRef.current.trim();
    if (!q) {
      return;
    }
    const effective = getRestrictedTab(sourceScope) ?? filterTab;
    const plan = buildSearchPlan(effective, sourceScope);
    if (!plan.commons) {
      return;
    }
    // Retrying the open library never re-queries other sources; completed results stay.
    runSources(q, ['commons'], plan);
  };

  const restrictedTab = getRestrictedTab(sourceScope);
  const effectiveFilterTab = restrictedTab ?? filterTab;
  const activeSubmittedQuery = submittedQuery.trim();
  const displayCommons: CommonsSourceState =
    activeSubmittedQuery && commonsState.query === activeSubmittedQuery
      ? commonsState
      : IDLE_COMMONS_STATE;
  const displayDirect: DirectSourceState =
    activeSubmittedQuery && directState.query === activeSubmittedQuery
      ? directState
      : IDLE_DIRECT_STATE;
  const displayPlugin: PluginSourceState =
    activeSubmittedQuery && pluginState.query === activeSubmittedQuery
      ? pluginState
      : IDLE_PLUGIN_STATE;

  const filteredOnlineTracks: Track[] = (() => {
    if (effectiveFilterTab === 'plugin') return displayPlugin.tracks;
    if (
      effectiveFilterTab === 'netease' ||
      effectiveFilterTab === 'qq' ||
      effectiveFilterTab === 'kugou'
    ) {
      return displayDirect.tracks.filter((track) => track.platform === effectiveFilterTab);
    }
    if (effectiveFilterTab === 'all') {
      const seen = new Set<string>();
      const grouped = new Map<string, Track[]>();
      for (const track of [...displayDirect.tracks, ...displayPlugin.tracks]) {
        const group = grouped.get(track.platform) ?? [];
        group.push(track);
        grouped.set(track.platform, group);
      }
      // Alternate sources so custom results aren't buried after dozens of cloud tracks.
      const rows: Track[] = [];
      const buckets = [...grouped.values()];
      for (let i = 0; i < Math.max(0, ...buckets.map(bucket => bucket.length)); i++) {
        for (const bucket of buckets) if (bucket[i]) rows.push(bucket[i]);
      }
      return rows.filter((track) => {
        const key = track.platform + ':' + track.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    return [];
  })();

  const renderTrackRow = (track: Track, groupQueue: Track[]) => {
    const platformMeta = getPlatformMeta(track.platform);
    const liked = likedTrackIds.has(track.id);
    return (
      <li
        key={track.platform + ':' + track.id}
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
            <div className="flex min-w-0 items-start gap-1.5">
              <span
                title={track.title}
                className="line-clamp-2 min-w-0 break-words text-[12.5px] font-medium leading-snug text-white/92"
              >
                {track.title}
              </span>
              <span
                className={[
                  'mt-0.5 shrink-0 rounded-full border px-1.5 py-0 text-[9.5px] font-medium',
                  platformMeta.className,
                ].join(' ')}
              >
                {platformMeta.shortLabel}
              </span>
              {track.quality && (
                <span className="mt-0.5 shrink-0 rounded-full border border-white/16 bg-white/10 px-1.5 py-0 text-[9px] text-white/75">
                  {getQualityBadge(track.quality)}
                </span>
              )}
            </div>
            <div
              title={`${track.artist}${track.album ? ` · ${track.album}` : ''}`}
              className="truncate text-[10.5px] text-white/50"
            >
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
  const searching =
    commonsState.status === 'loading' ||
    directState.status === 'loading' ||
    pluginState.status === 'loading';

  const showOpenSection =
    (effectiveFilterTab === 'all' || effectiveFilterTab === 'commons') &&
    (effectiveFilterTab === 'commons' ||
      (Boolean(activeSubmittedQuery) &&
        displayCommons.query === activeSubmittedQuery &&
        displayCommons.status !== 'idle'));
  const showLocalSection =
    (effectiveFilterTab === 'all' && localResults.length > 0) ||
    effectiveFilterTab === 'local';
  const onlineFilterActive =
    effectiveFilterTab === 'all' ||
    effectiveFilterTab === 'netease' ||
    effectiveFilterTab === 'qq' ||
    effectiveFilterTab === 'kugou' ||
    effectiveFilterTab === 'plugin';
  const showOnlineSection =
    onlineFilterActive &&
    (effectiveFilterTab !== 'all' ||
      searching ||
      filteredOnlineTracks.length > 0 ||
      displayDirect.status === 'error' ||
      displayPlugin.status === 'error');

  const directLoading = displayDirect.status === 'loading';
  const pluginLoading = displayPlugin.status === 'loading';
  const onlineLoading =
    effectiveFilterTab === 'plugin'
      ? pluginLoading
      : effectiveFilterTab === 'netease' ||
          effectiveFilterTab === 'qq' ||
          effectiveFilterTab === 'kugou'
        ? directLoading
        : effectiveFilterTab === 'all'
          ? directLoading || pluginLoading
          : false;

  const onlineErrorParts: string[] = [];
  if (effectiveFilterTab === 'plugin') {
    if (displayPlugin.status === 'error') {
      onlineErrorParts.push(
        displayPlugin.error ?? '插件音源搜索失败，请检查插件配置或网络连接',
      );
    }
  } else if (
    effectiveFilterTab === 'netease' ||
    effectiveFilterTab === 'qq' ||
    effectiveFilterTab === 'kugou'
  ) {
    if (displayDirect.status === 'error') {
      onlineErrorParts.push(displayDirect.error ?? '平台音源搜索失败，请检查网络连接');
    }
  } else if (effectiveFilterTab === 'all') {
    if (displayDirect.status === 'error') {
      onlineErrorParts.push(displayDirect.error ?? '平台音源搜索失败，请检查网络连接');
    }
    if (displayPlugin.status === 'error') {
      onlineErrorParts.push(
        displayPlugin.error ?? '插件音源搜索失败，请检查插件配置或网络连接',
      );
    }
  }
  const onlineErrorText = onlineErrorParts.length > 0 ? onlineErrorParts.join('；') : null;

  const anySourceResolved =
    displayCommons.status === 'success' ||
    displayDirect.status === 'success' ||
    displayPlugin.status === 'success';
  const showGlobalEmpty =
    hasKeyword &&
    effectiveFilterTab === 'all' &&
    !searching &&
    anySourceResolved &&
    localResults.length === 0 &&
    displayCommons.tracks.length === 0 &&
    displayDirect.tracks.length === 0 &&
    displayPlugin.tracks.length === 0 &&
    !displayCommons.error &&
    !onlineErrorText &&
    !(showOpenSection && displayCommons.status === 'success');

  const effectiveAuthNotice =
    authNotice ??
    (hasExpiredAccount && Boolean(activeSubmittedQuery)
      ? '部分平台账号登录已失效，相关平台搜索可能受限；开放曲库仍可匿名使用。'
      : null);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/48 px-3 pt-[max(0.75rem,var(--safe-top))] pb-3 sm:pt-12"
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
        className="apple-glass-panel flex max-h-[calc(100dvh-1.5rem)] w-[min(92vw,560px)] flex-col overflow-hidden rounded-[26px] text-[#f5f5f7] sm:max-h-[78dvh] sm:w-[min(90vw,560px)]"
      >
        <form
          onSubmit={handleSubmit}
          className="flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-2.5 sm:px-4"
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
                resetAllSearch();
              }
            }}
            placeholder="搜索歌曲、歌手或专辑…"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-white/40 focus:outline-none"
          />
          {searching && (
            <button
              type="button"
              aria-label="取消搜索"
              onClick={cancelOngoing}
              className="apple-glass-chip h-7 shrink-0 rounded-full px-2.5 text-[11px] text-white/75 hover:text-white"
            >
              取消
            </button>
          )}
          <button
            type="submit"
            aria-busy={searching}
            className="apple-glass-chip flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-[11.5px] text-white/88"
          >
            {searching && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>搜索</span>
          </button>
          <button
            type="button"
            aria-label="关闭搜索"
            onClick={onClose}
            className="apple-dock-btn h-7 w-7 shrink-0 text-white/62 hover:text-white"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </form>

        <div
          role="tablist"
          aria-label="搜索来源筛选"
          className="glass-scroll flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/8 px-3 py-2 sm:px-4"
        >
          {SEARCH_FILTER_TABS.map((tab) => {
            const allowed = isFilterTabAllowed(tab.id, sourceScope);
            const active = effectiveFilterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={!allowed}
                aria-disabled={!allowed}
                title={allowed ? undefined : '当前来源范围已隔离，仅可搜索对应来源'}
                onClick={() => handleSelectFilterTab(tab.id)}
                className={[
                  'shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors',
                  active
                    ? 'border-white/35 bg-white/20 text-white'
                    : 'border-white/10 bg-white/[0.04] text-white/60 hover:text-white',
                  allowed ? '' : 'cursor-not-allowed opacity-35',
                ].join(' ')}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="glass-scroll flex min-h-0 flex-1 flex-col gap-3 overscroll-contain overflow-y-auto px-4 py-3">
          {!hasKeyword && (
            <p className="py-6 text-center text-[12px] text-white/45">
              搜索歌曲或歌手，查看各平台和自定义音源的结果
            </p>
          )}

          {effectiveAuthNotice && (
            <p
              role="status"
              data-testid="search-auth-notice"
              className="rounded-xl border border-amber-300/20 bg-amber-500/10 px-3 py-1.5 text-[11.5px] leading-relaxed text-amber-50 break-words"
            >
              {effectiveAuthNotice}
            </p>
          )}

          {showOnlineSection && (
            <section className="flex flex-col gap-1.5">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-1">
                <h3 className="min-w-0 text-[11px] font-medium tracking-wide text-white/52">
                  {effectiveFilterTab === 'plugin' ? '插件音源结果' : '在线与自定义音源'} (
                  {filteredOnlineTracks.length})
                </h3>
                {onlineLoading && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-white/45">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    检索中
                  </span>
                )}
              </div>

              {onlineLoading && filteredOnlineTracks.length === 0 && (
                <p
                  role="status"
                  className="rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-center text-[11.5px] text-white/50"
                >
                  {effectiveFilterTab === 'plugin'
                    ? '正在检索插件音源…'
                    : '正在检索在线音源…'}
                </p>
              )}

              {onlineErrorText && (
                <p
                  role="alert"
                  className="rounded-xl border border-amber-300/25 bg-amber-500/10 px-3 py-1.5 text-[11.5px] leading-relaxed text-amber-50 break-words"
                >
                  {onlineErrorText}
                </p>
              )}

              {filteredOnlineTracks.length > 0 && (
                <ul ref={onlineResultsEntrance} className="flex flex-col gap-1.5">
                  {filteredOnlineTracks.map((track) => renderTrackRow(track, filteredOnlineTracks))}
                </ul>
              )}

              {!onlineLoading && !onlineErrorText && filteredOnlineTracks.length === 0 && (
                <p className="py-3 text-center text-[11.5px] text-white/44 break-words">
                  当前平台暂无结果，可切换上方标签查看其他平台
                </p>
              )}
            </section>
          )}

          {showLocalSection && (
            <section className="flex flex-col gap-1.5">
              <h3 className="px-1 text-[11px] font-medium tracking-wide text-white/52">
                本地与已同步曲库 ({localResults.length})
              </h3>
              {localResults.length > 0 ? (
                <ul ref={localResultsEntrance} className="flex flex-col gap-1.5">
                  {localResults.map((track) => renderTrackRow(track, localResults))}
                </ul>
              ) : (
                hasKeyword && (
                  <p className="py-3 text-center text-[11.5px] text-white/44">
                    本地与已同步曲库暂无匹配曲目
                  </p>
                )
              )}
            </section>
          )}

          {showOpenSection && (
            <section
              data-testid="commons-results-section"
              aria-label="开放曲库搜索结果"
              className="flex flex-col gap-1.5"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 px-1">
                <h3 className="min-w-0 text-[11px] font-medium tracking-wide text-white/52">
                  开放曲库 · 仅 CC0 / 公有领域
                  {displayCommons.status === 'loading'
                    ? ' · 检索中'
                    : displayCommons.status === 'success'
                      ? ` (${displayCommons.tracks.length})`
                      : ''}
                </h3>
                <span className="shrink-0 text-[9.5px] text-white/38">
                  Wikimedia Commons · 匿名
                </span>
              </div>

              {displayCommons.status === 'loading' && (
                <div
                  role="status"
                  data-testid="commons-search-loading"
                  className="flex items-center gap-2 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-[11.5px] text-white/55"
                >
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span>正在检索开放曲库…</span>
                </div>
              )}

              {displayCommons.status === 'error' && displayCommons.error && (
                <div
                  role="alert"
                  data-testid="commons-search-error"
                  data-error-kind={displayCommons.error.kind}
                  className="flex flex-wrap items-start gap-2 rounded-xl border border-amber-300/25 bg-amber-500/10 px-3 py-2 text-[11.5px] leading-relaxed text-amber-50"
                >
                  <AlertTriangle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <p className="min-w-0 flex-1 break-words">{displayCommons.error.message}</p>
                  <button
                    type="button"
                    aria-label="重试开放曲库搜索"
                    onClick={handleRetryCommons}
                    className="apple-glass-chip inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] text-white/85 hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
                    重试
                  </button>
                </div>
              )}

              {displayCommons.status === 'success' && displayCommons.tracks.length > 0 && (
                <ul ref={openResultsEntrance} className="flex flex-col gap-1.5">
                  {displayCommons.tracks.map((track) =>
                    renderTrackRow(track, displayCommons.tracks),
                  )}
                </ul>
              )}

              {displayCommons.status === 'success' && displayCommons.tracks.length === 0 && (
                <p
                  data-testid="commons-search-empty"
                  className="rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-center text-[11.5px] leading-relaxed text-white/50 break-words"
                >
                  {displayCommons.filteredCount > 0
                    ? `开放曲库未找到符合条件的录音（已过滤 ${displayCommons.filteredCount} 条许可不明确、冲突或来源不可信的结果）`
                    : '开放曲库未找到匹配的 CC0 / 公有领域录音'}
                </p>
              )}
            </section>
          )}

          {showGlobalEmpty && (
            <p className="py-6 text-center text-[12px] text-white/46 break-words">
              未找到匹配曲目，可尝试切换来源或导入 MusicFree 插件
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
