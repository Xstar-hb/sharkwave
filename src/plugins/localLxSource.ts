import { isSameRecording } from '../lib/trackMatch';
import type { AudioQuality, Track } from '../types/music';
import { createLxProtocol, localLxRoute, sourceEnabled } from './sourceRoutes';

export async function resolveLocalLx(track: Track, tracks: Iterable<Track>, quality: AudioQuality) {
  const source = localLxRoute.id;
  if (!sourceEnabled(source)) return null;
  const protocol = createLxProtocol();
  const { EVENT_NAMES, on, send } = protocol.lx;

  // The bundled handler has access only to local library entries. It has no HTTP bridge.
  on(EVENT_NAMES.request, async () => {
    const matches = new Set<string>();
    for (const candidate of tracks) {
      const uri = candidate.localUri;
      if (candidate.platform === 'local' && uri && /^(content|file|blob):/.test(uri) &&
        isSameRecording(track, candidate)) {
        matches.add(uri);
      }
    }
    return matches.size === 1 ? [...matches][0] : null;
  });
  send(EVENT_NAMES.inited, { sources: { [source]: { actions: ['musicUrl'] } } });

  const url = protocol.supports(source)
    ? await protocol.dispatch({ source, action: 'musicUrl', info: { type: quality, musicInfo: { ...track } } })
    : null;
  return typeof url === 'string' && sourceEnabled(source) ? { url, quality, source } : null;
}
