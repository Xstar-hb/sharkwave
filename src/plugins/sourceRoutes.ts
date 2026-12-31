import { loadJson, saveJson } from '../lib/storage';
import type { AudioQuality, PluginMeta } from '../types/music';
import type { HttpRequestConfig, HttpRequester } from './httpBridge';

export const localLxRoute = {
  code: 'lx-local', id: 'lx-local', label: 'LX 本地曲库', icon: 'LX', color: '#a7e6bf', builtin: true,
} as const;

export const onlineLxRoute = {
  code: 'lx-online', id: 'lx-online', label: 'LX 在线音源', icon: 'LX', color: '#86dcff', builtin: true,
} as const;

export const sourceRoutes = [
  { code: 'wy', id: 'netease', label: '网易云音乐', icon: 'W', color: '#64e6f0', builtin: true },
  { code: 'tx', id: 'qq', label: 'QQ 音乐', icon: 'Q', color: '#c8afff', builtin: true },
  { code: 'kw', id: 'kuwo', label: '酷我音乐', icon: 'K', color: '#ffe17c', builtin: false },
  { code: 'kg', id: 'kugou', label: '酷狗音乐', icon: 'K', color: '#8ecbff', builtin: true },
  { code: 'mg', id: 'migu', label: '咪咕音乐', icon: 'M', color: '#ffb988', builtin: false },
  { code: 'qs', id: 'qishui', label: '汽水音乐', icon: 'Q', color: '#ffb1cd', builtin: false },
] as const;

export const playbackRoutes = [...sourceRoutes, onlineLxRoute, localLxRoute];

const storageKey = 'sharkwave:disabled-sources';
export const sourceRoutesChangedEvent = 'sharkwave:source-routes-changed';
export function routeFor(platform: string) {
  const value = platform.toLowerCase().trim();
  return sourceRoutes.find(item => [item.id, item.code, item.label.toLowerCase(),
    item.label.replace('音乐', '').trim().toLowerCase()].includes(value) || (item.code === 'wy' && value === 'wyy'));
}
export function sourceEnabled(platform: string): boolean {
  if (platform.startsWith(`${onlineLxRoute.id}:`)) {
    return sourceEnabled(onlineLxRoute.id) && sourceEnabled(platform.slice(onlineLxRoute.id.length + 1));
  }
  const route = routeFor(platform);
  return !loadJson<string[]>(storageKey, []).includes(route?.id ?? platform);
}
export function toggleSource(id: string) {
  const disabled = new Set(loadJson<string[]>(storageKey, []));
  if (disabled.has(id)) disabled.delete(id);
  else disabled.add(id);
  const saved = saveJson(storageKey, [...disabled]);
  if (saved && typeof window !== 'undefined') window.dispatchEvent(new Event(sourceRoutesChangedEvent));
  return saved;
}
export function availableRoutes(plugins: PluginMeta[]) {
  return playbackRoutes.filter(route => route.builtin || plugins.some(plugin =>
    plugin.enabled && plugin.musicUrlSources?.includes(route.code)));
}

export const lxQualities: Record<AudioQuality, string> = {
  low: '128k', standard: '320k', high: 'flac', super: 'hires',
};
export type LxConfig = Record<string, { actions?: string[]; qualitys?: string[] }>;
type LxHandler<Result, MusicInfo> = (payload: { source: string; action: 'musicUrl';
  info: { type: string; musicInfo: MusicInfo } }) => Promise<Result>;

export function createLxProtocol<Result = unknown, MusicInfo = Record<string, unknown>>() {
  let sources: LxConfig = {};
  let handler: LxHandler<Result, MusicInfo> | undefined;
  const lx = {
    EVENT_NAMES: { request: 'request', inited: 'inited' },
    on(event: string, fn: LxHandler<Result, MusicInfo>) { if (event === 'request') handler = fn; },
    send(event: string, value: { sources?: LxConfig }) {
      if (event === 'inited') sources = value?.sources ?? {};
    },
  };
  return {
    lx,
    supports(source: string, quality?: string) {
      const config = sources[source];
      return Boolean(handler && config?.actions?.includes('musicUrl') &&
        (!quality || !config.qualitys?.length || config.qualitys.includes(quality)));
    },
    dispatch(payload: Parameters<LxHandler<Result, MusicInfo>>[0]) {
      return handler?.(payload);
    },
  };
}

// Explicitly imported scripts have their own requester and receive no account sessions.
export function createMusicUrlHost(requester: HttpRequester) {
  const protocol = createLxProtocol();
  const lx = {
    ...protocol.lx,
    request(url: string, options: HttpRequestConfig, callback: (error: unknown, result?: unknown) => void) {
      if (new URL(url).protocol !== 'https:') throw new Error('音源请求仅支持 HTTPS');
      const config = options as HttpRequestConfig & { body?: unknown };
      void requester({ url, method: config.method, data: config.body ?? config.data,
        headers: config.headers, responseType: 'text', timeout: Math.min(config.timeout || 8000, 12000) })
        .then(res => {
          let body: unknown = res.data;
          if (typeof body === 'string') {
            try { body = JSON.parse(body); } catch { /* plain text */ }
          }
          callback(null, { statusCode: res.status, headers: res.headers, body });
        }, error => callback(error));
    },
  };
  return { lx, asModule() {
    const codes = sourceRoutes.map(r => r.code).filter(code => protocol.supports(code));
    if (!codes.length) throw new Error('未找到支持的 musicUrl 播放解析能力');
    return {
      platform: 'LX · ' + codes.join(' / '),
      musicUrlSources: codes,
      async getMediaSource(item: Record<string, unknown>, quality: AudioQuality) {
        const route = routeFor(String(item.platform));
        if (!route || !codes.includes(route.code)) return null;
        const type = lxQualities[quality];
        if (!protocol.supports(route.code, type)) return null;
        const id = String(item.songmid || item.mid || item.hash || item.songId || item.id || '');
        if (!id) return null;
        const musicInfo = {
          source: route.code, songmid: id, id: route.code + '_' + id, mid: item.mid,
          hash: item.hash, albumId: item.albumId, copyrightId: item.copyrightId,
          name: item.name || item.title, singer: item.singer || item.artist,
        };
        const response = await protocol.dispatch({ source: route.code, action: 'musicUrl', info: { type, musicInfo } });
        const result = typeof response === 'string' ? { url: response } : response as
          { url?: string; isTrial?: boolean; isPreview?: boolean; expiresAt?: number } | null;
        return typeof result?.url === 'string' && /^https:\/\//i.test(result.url)
          ? { url: result.url, isTrial: result.isTrial, isPreview: result.isPreview, expiresAt: result.expiresAt }
          : null;
      },
    };
  } };
}
