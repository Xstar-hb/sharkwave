import { isSameRecording } from '../lib/trackMatch';
import { isFullStream } from './streamAvailability';
import { routeFor, sourceEnabled } from './sourceRoutes';
import { classifyColorBucket } from '../lib/colorPalette';
import { isValidHttpUrl, sanitizeHeaders } from '../lib/proxyUtils';
import type { AlbumCard, AudioQuality, PluginMeta, Track } from '../types/music';
import { httpRequest, type HttpRequester } from './httpBridge';
import {
  loadMusicFreePlugin,
  type LoadedPlugin,
  type ResolvedMediaSource,
} from './pluginSandbox';

export const QUALITY_FALLBACK_ORDER: AudioQuality[] = [
  'super',
  'high',
  'standard',
  'low',
];

const PLATFORM_ALIASES: Record<string, string[]> = {
  netease: ['netease', '网易云', '网易', '163', 'wyy'],
  qq: ['qq', 'qq音乐', 'q音', 'yqq'],
  kugou: ['kugou', '酷狗', 'kg'],
};

export interface ResolveOptions {
  /** Total time budget (ms) across all quality tiers; exceeding it returns null. */
  timeoutMs?: number;
  /** Cooperative cancellation: aborting discards any in-flight/queued result. */
  signal?: AbortSignal;
  excludeSource?: string;
  onlySource?: string;
}

type ResolveCancelReason = 'timeout' | 'abort';

export class ResolveCancelledError extends Error {
  readonly reason: ResolveCancelReason;

  constructor(reason: ResolveCancelReason) {
    super(reason === 'timeout' ? 'Media resolution timed out' : 'Media resolution cancelled');
    this.name = 'ResolveCancelledError';
    this.reason = reason;
  }
}

function attemptWithinBudget<T>(
  task: () => Promise<T>,
  remainingMs: number | undefined,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new ResolveCancelledError('abort'));
  }
  const taskPromise = task();
  if (typeof remainingMs !== 'number' && !signal) {
    return taskPromise;
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      fn();
    };

    const onAbort = () => finish(() => reject(new ResolveCancelledError('abort')));

    if (typeof remainingMs === 'number') {
      timer = setTimeout(() => {
        timer = undefined;
        finish(() => reject(new ResolveCancelledError('timeout')));
      }, Math.max(0, remainingMs));
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    taskPromise.then(
      (value) => finish(() => resolve(value)),
      (err) => finish(() => reject(err)),
    );
  });
}

/**
 * Races a single async operation against a time budget and an abort signal.
 * Rejects with {@link ResolveCancelledError} on timeout/abort; the underlying
 * promise is not hard-cancelled (cooperative wait-stop only). Callers without a
 * cancellable primitive can rely on the budget to stop waiting and proceed.
 */
export function withResolveBudget<T>(
  task: () => Promise<T>,
  options: ResolveOptions = {},
): Promise<T> {
  const remainingMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : undefined;
  return attemptWithinBudget(task, remainingMs, options.signal);
}

function buildQualityOrder(preferred: AudioQuality): AudioQuality[] {
  const startIdx = QUALITY_FALLBACK_ORDER.indexOf(preferred);
  if (startIdx <= 0) {
    return [...QUALITY_FALLBACK_ORDER];
  }
  return [
    ...QUALITY_FALLBACK_ORDER.slice(startIdx),
    ...QUALITY_FALLBACK_ORDER.slice(0, startIdx),
  ];
}

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return fallback;
}

function asDurationSeconds(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.round(num);
}

export function normalizePluginTrack(
  raw: Record<string, unknown>,
  platform: string,
): Track {
  const rawId = asString(raw.id, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const artistValue = Array.isArray(raw.artist)
    ? raw.artist
        .map((item) => (typeof item === 'string' ? item : asString((item as Record<string, unknown>)?.name)))
        .filter(Boolean)
        .join(' / ')
    : asString(raw.artist, '未知艺术家');

  const rawHeaders =
    raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)
      ? sanitizeHeaders(raw.headers as Record<string, string>)
      : undefined;

  return {
    id: `${platform}:${rawId}`,
    title: asString(raw.title ?? raw.name, '未知曲目'),
    artist: artistValue || '未知艺术家',
    album: asString(raw.album, ''),
    artwork: asString(raw.artwork ?? raw.coverImg ?? raw.picUrl, ''),
    duration: asDurationSeconds(raw.duration),
    platform,
    url: typeof raw.url === 'string' && isValidHttpUrl(raw.url) ? raw.url : undefined,
    headers: rawHeaders && Object.keys(rawHeaders).length > 0 ? rawHeaders : undefined,
    rawLrc: typeof raw.rawLrc === 'string' ? raw.rawLrc : undefined,
    dominantColor: typeof raw.dominantColor === 'string' ? raw.dominantColor : undefined,
    rawPluginItem: raw,
  };
}

export function normalizePluginCard(
  raw: Record<string, unknown>,
  platform: string,
  kind: AlbumCard['kind'],
): AlbumCard {
  const rawId = asString(raw.id, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const dominantColor = typeof raw.dominantColor === 'string' && raw.dominantColor.trim()
    ? raw.dominantColor.trim()
    : '#3A3E47';

  return {
    id: `${platform}:${kind}:${rawId}`,
    title: asString(raw.title ?? raw.name, '未命名合集'),
    subtitle: asString(raw.artist ?? raw.description ?? raw.subtitle, platform),
    artwork: asString(raw.artwork ?? raw.coverImg ?? raw.coverImgUrl ?? raw.picUrl, ''),
    dominantColor,
    colorBucket: classifyColorBucket(dominantColor),
    platform,
    kind,
    tracks: [],
    syncedAt: Date.now(),
  };
}

function isTagRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

async function resolveDefaultRecommendTag(
  plugin: LoadedPlugin,
): Promise<Record<string, unknown>> {
  if (typeof plugin.instance.getRecommendSheetTags === 'function') {
    try {
      const tagsResp = await plugin.instance.getRecommendSheetTags();
      if (isTagRecord(tagsResp)) {
        const pinned = Array.isArray(tagsResp.pinned) ? tagsResp.pinned : [];
        if (isTagRecord(pinned[0])) {
          return pinned[0];
        }
        const groups = Array.isArray(tagsResp.data) ? tagsResp.data : [];
        const firstGroup = groups[0];
        if (isTagRecord(firstGroup)) {
          if (Array.isArray(firstGroup.data) && isTagRecord(firstGroup.data[0])) {
            return firstGroup.data[0];
          }
          if (!Array.isArray(firstGroup.data)) {
            return firstGroup;
          }
        }
      }
    } catch {
      // Fall back to empty tag object below.
    }
  }
  return { id: '', title: '' };
}

function flattenTopLists(rawLists: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(rawLists)) {
    return [];
  }
  const flattened: Array<Record<string, unknown>> = [];
  for (const entry of rawLists) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as Record<string, unknown>;
    if (Array.isArray(record.data)) {
      for (const child of record.data) {
        if (child && typeof child === 'object') {
          flattened.push(child as Record<string, unknown>);
        }
      }
    } else {
      flattened.push(record);
    }
  }
  return flattened;
}

function toRawPluginItem(track: Track): Record<string, unknown> {
  if (track.rawPluginItem) {
    return track.rawPluginItem;
  }
  const idPart = track.id.startsWith(`${track.platform}:`)
    ? track.id.slice(track.platform.length + 1)
    : track.id;
  return {
    id: idPart,
    title: track.title,
    artist: track.artist,
    album: track.album,
    artwork: track.artwork,
    duration: track.duration,
    platform: track.platform,
  };
}

function pluginMatchesPlatform(plugin: LoadedPlugin, target: string): boolean {
  const normalizedTarget = target.trim().toLowerCase();
  const normalizedPlatform = plugin.meta.platform.trim().toLowerCase();
  if (normalizedPlatform === normalizedTarget || plugin.meta.id.toLowerCase() === normalizedTarget) {
    return true;
  }
  const aliases = PLATFORM_ALIASES[normalizedTarget] ?? [];
  return aliases.some((alias) => normalizedPlatform.includes(alias));
}

function extractSubscriptionUrls(payload: unknown): string[] {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { plugins?: unknown }).plugins)
      ? (payload as { plugins: unknown[] }).plugins
      : [];

  return list
    .map((entry) =>
      entry && typeof entry === 'object' ? (entry as { url?: unknown }).url : undefined,
    )
    .filter((url): url is string => typeof url === 'string' && isValidHttpUrl(url));
}

export class PluginManager {
  private readonly loaded = new Map<string, LoadedPlugin>();
  private readonly requester: HttpRequester;

  constructor(requester: HttpRequester = httpRequest) {
    this.requester = requester;
  }

  loadAll(metas: PluginMeta[]): void {
    this.loaded.clear();
    for (const meta of metas) {
      try {
        const plugin = loadMusicFreePlugin(meta.code, {
          id: meta.id,
          enabled: meta.enabled,
          addedAt: meta.addedAt,
          sourceUrl: meta.sourceUrl,
          userVariables: meta.userVariables,
          requester: this.requester,
        });
        this.loaded.set(plugin.meta.id, plugin);
      } catch {
        // Skip broken persisted plugins so healthy plugins continue working.
      }
    }
  }

  importFromSource(code: string, sourceUrl?: string): PluginMeta {
    const plugin = loadMusicFreePlugin(code, {
      sourceUrl,
      requester: this.requester,
    });
    this.loaded.set(plugin.meta.id, plugin);
    return { ...plugin.meta };
  }

  async importFromPluginUrl(url: string): Promise<PluginMeta> {
    if (!isValidHttpUrl(url)) {
      throw new Error(`Invalid plugin URL: "${url}"`);
    }
    const response = await this.requester<string>({
      url,
      method: 'GET',
      responseType: 'text',
    });
    if (response.status >= 400 || typeof response.data !== 'string' || !response.data.trim()) {
      throw new Error(`Failed to fetch plugin from "${url}" (status ${response.status})`);
    }
    return this.importFromSource(response.data, url);
  }

  async importFromSubscriptionUrl(url: string): Promise<PluginMeta[]> {
    if (!isValidHttpUrl(url)) {
      throw new Error(`Invalid subscription URL: "${url}"`);
    }
    const response = await this.requester<unknown>({
      url,
      method: 'GET',
      responseType: 'json',
    });
    if (response.status >= 400) {
      throw new Error(`Failed to fetch subscription "${url}" (status ${response.status})`);
    }

    const pluginUrls = extractSubscriptionUrls(response.data);
    if (pluginUrls.length === 0) {
      return [];
    }

    const settled = await Promise.allSettled(
      pluginUrls.map((pluginUrl) => this.importFromPluginUrl(pluginUrl)),
    );
    const imported: PluginMeta[] = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        imported.push(result.value);
      }
    }
    return imported;
  }

  removePlugin(id: string): void {
    this.loaded.delete(id);
  }

  setPluginEnabled(id: string, enabled: boolean): void {
    const plugin = this.loaded.get(id);
    if (!plugin) {
      return;
    }
    plugin.meta = { ...plugin.meta, enabled };
  }

  setUserVariables(id: string, vars: Record<string, string>): void {
    const existing = this.loaded.get(id);
    if (!existing) {
      return;
    }
    const reloaded = loadMusicFreePlugin(existing.meta.code, {
      id: existing.meta.id,
      enabled: existing.meta.enabled,
      addedAt: existing.meta.addedAt,
      sourceUrl: existing.meta.sourceUrl,
      userVariables: vars,
      requester: this.requester,
    });
    this.loaded.set(id, reloaded);
  }

  listPlugins(): PluginMeta[] {
    return Array.from(this.loaded.values(), (entry) => ({ ...entry.meta }));
  }

  private getActivePlugins(scope?: string): LoadedPlugin[] {
    const enabled = Array.from(this.loaded.values()).filter((p) => p.meta.enabled && sourceEnabled(p.meta.platform));
    if (!scope || scope === 'all') {
      return enabled;
    }
    if (scope === 'local') {
      return [];
    }
    return enabled.filter(
      (p) => p.meta.id === scope || p.meta.platform === scope,
    );
  }

  private findPluginForTrack(platform: string): LoadedPlugin | undefined {
    const enabled = Array.from(this.loaded.values()).filter((p) => p.meta.enabled && sourceEnabled(p.meta.platform));
    return (
      enabled.find((p) => p.meta.platform === platform || p.meta.id === platform) ??
      enabled.find((p) => pluginMatchesPlatform(p, platform))
    );
  }

  async searchAll(
    query: string,
    type: 'music' | 'album' | 'sheet' = 'music',
    scope?: string,
    page = 1,
    onResult?: (tracks: Track[]) => void,
  ): Promise<Track[] | AlbumCard[]> {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    const targets = this.getActivePlugins(scope).filter(
      (p) => typeof p.instance.search === 'function',
    );
    if (targets.length === 0) {
      return [];
    }

    const settled = await Promise.allSettled(
      targets.map(async (plugin) => {
        const res = await plugin.instance.search!(trimmed, page, type);
        const rows = Array.isArray(res?.data) ? res.data : [];
        const tracks: Track[] = [];
        if (type === 'music') {
          for (const row of rows) {
            if (row && typeof row === 'object') tracks.push(normalizePluginTrack(row, plugin.meta.platform));
          }
          if (tracks.length) onResult?.(tracks);
        }
        return { platform: plugin.meta.platform, rows, tracks };
      }),
    );

    if (type === 'music') {
      return settled.flatMap(result => result.status === 'fulfilled' ? result.value.tracks : []);
    }

    const kind: AlbumCard['kind'] = type === 'album' ? 'album' : 'playlist';
    const cards: AlbumCard[] = [];
    for (const result of settled) {
      if (result.status !== 'fulfilled') {
        continue;
      }
      for (const row of result.value.rows) {
        if (row && typeof row === 'object') {
          cards.push(normalizePluginCard(row, result.value.platform, kind));
        }
      }
    }
    return cards;
  }

  async resolveMediaSourceWithFallback(
    track: Track,
    preferredQuality: AudioQuality = 'super',
    options: ResolveOptions = {},
  ): Promise<ResolvedMediaSource | null> {
    if (!sourceEnabled(track.platform) || options.signal?.aborted) return null;
    const route = routeFor(track.platform);
    const plugins = this.getActivePlugins().filter(plugin =>
      plugin.meta.id !== options.excludeSource &&
      (!options.onlySource || plugin.meta.id === options.onlySource) && plugin.instance.getMediaSource &&
      (pluginMatchesPlatform(plugin, track.platform) ||
        (route && plugin.instance.musicUrlSources?.includes(route.code))),
    );
    return Promise.any(plugins.map(async plugin => {
      const result = await this.resolveWithPlugin(plugin, track, preferredQuality, options);
      if (result) return result;
      throw new Error('No playable plugin stream');
    })).catch(() => null);
  }

  async rescueTrack(track: Track, quality: AudioQuality, options: ResolveOptions) {
    if (options.signal?.aborted) return null;
    const query = `${track.title} ${track.artist}`.trim();
    if (!query) return null;
    const plugins = this.getActivePlugins().filter(plugin =>
      plugin.meta.id !== options.excludeSource && plugin.instance.search && plugin.instance.getMediaSource &&
      !pluginMatchesPlatform(plugin, track.platform),
    );
    return Promise.any(plugins.map(async plugin => {
      const results = await withResolveBudget(
        () => plugin.instance.search!(query, 1, 'music'),
        { ...options, timeoutMs: 3500 },
      );
      for (const row of (results?.data ?? []).slice(0, 6)) {
        if (options.signal?.aborted || !this.isCurrentPlugin(plugin)) break;
        if (!row || typeof row !== 'object') continue;
        const candidate = normalizePluginTrack(row, plugin.meta.platform);
        if (!isSameRecording(track, candidate)) continue;
        const stream = isFullStream({ url: candidate.url, isTrial: Boolean(row.isTrial),
          isPreview: Boolean(row.isPreview), expiresAt: row.expiresAt as number | undefined })
          ? { url: candidate.url!, headers: candidate.headers, quality, source: plugin.meta.id,
              expiresAt: row.expiresAt as number | undefined }
          : await this.resolveWithPlugin(plugin, candidate, quality, { ...options, timeoutMs: 3000 });
        if (stream) return { ...stream, label: plugin.meta.name };
      }
      throw new Error('No playable plugin match');
    })).catch(() => null);
  }

  private isCurrentPlugin(plugin: LoadedPlugin) {
    const current = this.loaded.get(plugin.meta.id);
    return current === plugin && current.meta.enabled && sourceEnabled(current.meta.platform);
  }

  private async resolveWithPlugin(
    plugin: LoadedPlugin,
    track: Track,
    preferredQuality: AudioQuality,
    options: ResolveOptions,
  ): Promise<ResolvedMediaSource | null> {
    const rawItem = plugin.instance.musicUrlSources
      ? { ...toRawPluginItem(track), platform: track.platform }
      : toRawPluginItem(track);
    const qualities = buildQualityOrder(preferredQuality);
    const deadlineMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? Date.now() + options.timeoutMs
        : undefined;

    for (const quality of qualities) {
      if (options.signal?.aborted || !this.isCurrentPlugin(plugin) || !sourceEnabled(track.platform)) {
        return null;
      }
      if (deadlineMs !== undefined && Date.now() >= deadlineMs) {
        return null;
      }

      try {
        const remainingMs =
          deadlineMs !== undefined ? Math.max(0, deadlineMs - Date.now()) : undefined;
        const result = await attemptWithinBudget(
          () => plugin.instance.getMediaSource!(rawItem, quality),
          remainingMs,
          options.signal,
        );
        if (!this.isCurrentPlugin(plugin) || !sourceEnabled(track.platform) || options.signal?.aborted || !isFullStream(result)) {
          continue;
        }

        const mergedHeaders: Record<string, string> = {
          ...(result?.headers ?? {}),
        };
        if (result?.userAgent && !Object.keys(mergedHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
          mergedHeaders['User-Agent'] = result.userAgent;
        }
        const cleanHeaders = sanitizeHeaders(mergedHeaders);

        const userAgentKey = Object.keys(cleanHeaders).find(
          (key) => key.toLowerCase() === 'user-agent',
        );
        return {
          url: result.url.trim(),
          quality,
          expiresAt: result.expiresAt,
          source: plugin.meta.id,
          headers: Object.keys(cleanHeaders).length > 0 ? cleanHeaders : undefined,
          userAgent: userAgentKey ? cleanHeaders[userAgentKey] : undefined,
        };
      } catch (err) {
        if (err instanceof ResolveCancelledError) {
          // Budget exhausted or cancelled: do not fall back further.
          return null;
        }
        // Safely continue falling back to the next quality tier.
      }
    }

    return null;
  }

  async getLyric(track: Track): Promise<string | null> {
    const plugin = this.findPluginForTrack(track.platform);
    if (!plugin || typeof plugin.instance.getLyric !== 'function') {
      return track.rawLrc ?? null;
    }

    try {
      const result = await plugin.instance.getLyric(toRawPluginItem(track));
      if (typeof result === 'string' && result.trim()) {
        return result;
      }
      if (result && typeof result === 'object') {
        const text = result.rawLrc ?? result.lrc;
        if (typeof text === 'string' && text.trim()) {
          return text;
        }
      }
    } catch {
      // Fall through to cached rawLrc or null.
    }

    return track.rawLrc ?? null;
  }

  async getAlbumInfo(
    platform: string,
    rawAlbum: Record<string, unknown>,
  ): Promise<AlbumCard | null> {
    const plugin = this.findPluginForTrack(platform);
    if (!plugin || typeof plugin.instance.getAlbumInfo !== 'function') {
      return null;
    }

    try {
      const info = await plugin.instance.getAlbumInfo(rawAlbum, 1);
      const albumMeta = info?.albumItem ?? rawAlbum;
      const card = normalizePluginCard(albumMeta, plugin.meta.platform, 'album');
      const rows = Array.isArray(info?.musicList) ? info.musicList : [];
      card.tracks = rows
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .map((row) => normalizePluginTrack(row, plugin.meta.platform));
      return card;
    } catch {
      return null;
    }
  }

  async getExploreSheets(scope?: string): Promise<AlbumCard[]> {
    const targets = this.getActivePlugins(scope);
    if (targets.length === 0) {
      return [];
    }

    const settled = await Promise.allSettled(
      targets.map(async (plugin) => {
        const cards: AlbumCard[] = [];
        if (typeof plugin.instance.getTopLists === 'function') {
          try {
            const topLists = flattenTopLists(await plugin.instance.getTopLists());
            for (const item of topLists) {
              cards.push({
                ...normalizePluginCard(item, plugin.meta.platform, 'playlist'),
                rawPluginItem: item,
                exploreKind: 'toplist',
              });
            }
          } catch {
            // Isolate top-list failures so recommended sheets can still load.
          }
        }
        if (typeof plugin.instance.getRecommendSheetsByTag === 'function') {
          try {
            const tag = await resolveDefaultRecommendTag(plugin);
            const rec = await plugin.instance.getRecommendSheetsByTag(tag, 1);
            const rows = Array.isArray(rec?.data) ? rec.data : [];
            for (const item of rows) {
              if (item && typeof item === 'object') {
                cards.push({
                  ...normalizePluginCard(item, plugin.meta.platform, 'playlist'),
                  rawPluginItem: item,
                  exploreKind: 'sheet',
                });
              }
            }
          } catch {
            // Isolate recommendation failures so top lists remain available.
          }
        }
        return cards;
      }),
    );

    const output: AlbumCard[] = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        output.push(...result.value);
      }
    }
    return output;
  }

  async hydrateExploreCard(card: AlbumCard): Promise<AlbumCard> {
    if (card.tracks.length > 0 || !card.rawPluginItem) {
      return card;
    }

    const plugin = this.findPluginForTrack(card.platform);
    if (!plugin) {
      return card;
    }

    try {
      let rows: unknown[] = [];
      if (
        card.exploreKind === 'toplist' &&
        typeof plugin.instance.getTopListDetail === 'function'
      ) {
        const detail = await plugin.instance.getTopListDetail(card.rawPluginItem, 1);
        if (detail && typeof detail === 'object') {
          const record = detail as Record<string, unknown>;
          rows = Array.isArray(record.musicList)
            ? record.musicList
            : Array.isArray(record.data)
              ? record.data
              : [];
        }
      } else if (typeof plugin.instance.getMusicSheetInfo === 'function') {
        const info = await plugin.instance.getMusicSheetInfo(card.rawPluginItem, 1);
        rows = Array.isArray(info?.musicList) ? info.musicList : [];
      }

      const tracks = rows
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .map((row) => normalizePluginTrack(row, plugin.meta.platform));

      if (tracks.length === 0) {
        return card;
      }

      return {
        ...card,
        tracks,
        syncedAt: Date.now(),
      };
    } catch {
      return card;
    }
  }

  async importMusicSheet(
    platform: string,
    urlOrId: string,
  ): Promise<{ platform: string; tracks: Track[] } | null> {
    const candidates = Array.from(this.loaded.values()).filter(
      (p) =>
        p.meta.enabled &&
        typeof p.instance.importMusicSheet === 'function' &&
        pluginMatchesPlatform(p, platform),
    );

    for (const plugin of candidates) {
      try {
        const rows = await plugin.instance.importMusicSheet!(urlOrId);
        if (!Array.isArray(rows) || rows.length === 0) {
          continue;
        }
        const tracks = rows
          .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
          .map((row) => normalizePluginTrack(row, plugin.meta.platform));
        if (tracks.length > 0) {
          return { platform: plugin.meta.platform, tracks };
        }
      } catch {
        // Try next matching plugin or caller's public fallback.
      }
    }

    return null;
  }
}
