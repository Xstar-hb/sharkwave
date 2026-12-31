import type { Track } from '../types/music';

type Recording = Pick<Track, 'title' | 'artist' | 'duration' | 'album'>;

function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function artistKey(artist: string): string {
  return [...new Set(artist.split(/[/,&、;；]|\bfeat\.?\s/i).map(normalize).filter(Boolean))]
    .sort().join('/');
}

export function isSameRecording(target: Recording, candidate: Recording): boolean {
  const title = normalize(target.title);
  const artists = artistKey(target.artist);
  if (!title || title !== normalize(candidate.title) || !artists ||
    /^(unknown(?: artist)?|未知艺术家|未知歌手)$/.test(artists) || artists !== artistKey(candidate.artist)) {
    return false;
  }
  if (Number.isFinite(target.duration) && Number.isFinite(candidate.duration) &&
    target.duration > 0 && candidate.duration > 0) {
    return Math.abs(target.duration - candidate.duration) <= Math.min(5, target.duration * 0.03);
  }
  const album = normalize(target.album || '');
  return Boolean(album && album === normalize(candidate.album || '') &&
    album !== title && !/^(unknown|未知专辑|本地文件)$/.test(album));
}
