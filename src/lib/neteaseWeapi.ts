import CryptoJS from 'crypto-js';
import type { AlbumCard, Track } from '../types/music';
import { classifyColorBucket } from './colorPalette';

const IV = CryptoJS.enc.Utf8.parse('0102030405060708');
const PRESET_KEY = CryptoJS.enc.Utf8.parse('0CoJUm6Qyw8W8jud');
const BASE62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const MODULUS = BigInt(
  '0x00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7',
);
const PUB_EXP = 0x10001n;

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) {
      result = (result * b) % mod;
    }
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function aesEncryptBase64(text: string, key: CryptoJS.lib.WordArray): string {
  const encrypted = CryptoJS.AES.encrypt(CryptoJS.enc.Utf8.parse(text), key, {
    iv: IV,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7,
  });
  return encrypted.toString();
}

function randomSecretKey(length = 16): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += BASE62[Math.floor(Math.random() * BASE62.length)];
  }
  return out;
}

export function encryptWeapi(payload: Record<string, unknown>): string {
  const text = JSON.stringify(payload);
  const secretKey = randomSecretKey(16);
  const pass1 = aesEncryptBase64(text, PRESET_KEY);
  const params = aesEncryptBase64(pass1, CryptoJS.enc.Utf8.parse(secretKey));

  const reversed = secretKey.split('').reverse().join('');
  let hex = '';
  for (let i = 0; i < reversed.length; i += 1) {
    hex += reversed.charCodeAt(i).toString(16).padStart(2, '0');
  }
  const encSecKey = modPow(BigInt(`0x${hex}`), PUB_EXP, MODULUS)
    .toString(16)
    .padStart(256, '0');

  return new URLSearchParams({ params, encSecKey }).toString();
}

const EAPI_KEY = CryptoJS.enc.Utf8.parse('e82ckenh8dichen8');

export function encryptEapi(urlPath: string, payload: Record<string, unknown>): string {
  const text = JSON.stringify(payload);
  const message = `nobody${urlPath}use${text}md5forencrypt`;
  const digest = CryptoJS.MD5(message).toString(CryptoJS.enc.Hex);
  const data = `${urlPath}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  const encrypted = CryptoJS.AES.encrypt(CryptoJS.enc.Utf8.parse(data), EAPI_KEY, {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7,
  });
  const params = encrypted.ciphertext.toString(CryptoJS.enc.Hex).toUpperCase();
  return new URLSearchParams({ params }).toString();
}

const PALETTE_SWATCHES = [
  '#C97A42',
  '#B84255',
  '#2F7B63',
  '#356596',
  '#6E4F9A',
  '#4B5563',
] as const;

export function pickColorForSeed(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PALETTE_SWATCHES[hash % PALETTE_SWATCHES.length];
}

export function buildAlbumsFromPlaylists(
  playlists: AlbumCard[],
  platform: string,
  maxAlbums = 80,
): AlbumCard[] {
  const grouped = new Map<string, { title: string; artist: string; artwork: string; tracks: Track[] }>();
  const seenTrackIds = new Set<string>();

  for (const pl of playlists) {
    for (const track of pl.tracks) {
      if (seenTrackIds.has(track.id)) continue;
      seenTrackIds.add(track.id);
      const albumName = (track.album || track.title || '单曲精选').trim();
      const key = `${platform}:${albumName.toLowerCase()}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.tracks.push(track);
        if (!existing.artwork && track.artwork) existing.artwork = track.artwork;
      } else {
        grouped.set(key, {
          title: albumName,
          artist: track.artist || '未知歌手',
          artwork: track.artwork || pl.artwork,
          tracks: [track],
        });
      }
    }
  }

  const cards: AlbumCard[] = [];
  for (const [key, group] of grouped.entries()) {
    if (cards.length >= maxAlbums) break;
    const dominantColor = pickColorForSeed(group.title + group.artist);
    cards.push({
      id: `synced-album:${key}`,
      title: group.title,
      subtitle: `${group.artist} · ${group.tracks.length} 首`,
      artwork: group.artwork,
      dominantColor,
      colorBucket: classifyColorBucket(dominantColor),
      platform,
      kind: group.tracks.length === 1 ? 'single' : 'album',
      tracks: group.tracks,
      syncedAt: Date.now(),
    });
  }
  return cards;
}
