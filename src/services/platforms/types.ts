import type { AlbumCard } from '../../types/music';

export type CloudPlatformId = 'netease' | 'qq' | 'kugou';

export type AccountLoginMethod = 'qr' | 'cookie' | 'uid' | 'sms';

export interface PlatformAccount {
  platform: CloudPlatformId;
  uid: string;
  nickname: string;
  avatarUrl?: string;
  cookie?: string;
  token?: string;
  vip?: boolean;
  loginMethod: AccountLoginMethod;
  connectedAt: number;
  lastSyncedAt?: number;
  syncedPlaylistCount?: number;
  syncedTrackCount?: number;
  visible: boolean;
}

export interface QrSession {
  platform: CloudPlatformId;
  token: string;
  qrImageDataUrl: string;
  qrRawUrl?: string;
  extraCookie?: string;
}

export interface QrPollResult {
  status: 'waiting' | 'scanned' | 'confirmed' | 'expired';
  message: string;
  account?: PlatformAccount;
}

export interface PlatformSyncResult {
  account: PlatformAccount;
  playlists: AlbumCard[];
  albums: AlbumCard[];
  trackCount: number;
}

export interface FavoriteSyncResult {
  synced: boolean;
  liked: boolean;
  platformLabel?: string;
  playlistName?: string;
  reason?: 'ok' | 'auth-required' | 'local-only' | 'unsupported' | 'failed';
  error?: string;
}
