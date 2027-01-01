import type { HttpRequester } from '../../plugins/httpBridge';
import type { AlbumCard, Track } from '../../types/music';

export const KUGOU_VERIFICATION_REQUIRED = '酷狗需要进一步验证（20028）';

export type CloudPlatformId = 'netease' | 'qq' | 'kugou';

export type AccountLoginMethod = 'qr' | 'cookie' | 'uid' | 'sms' | 'web';

/**
 * 5-state platform authorization lifecycle:
 * - unauthenticated: 未登录
 * - authorizing: 授权中
 * - authenticated: 登录成功（具备账号态 + 正式曲库/播放授权票据）
 * - partial: 部分授权（仅网页态 p_skey 或仅公开 UID，可读公开歌单但正式曲目可能受限）
 * - expired: 授权失效（凭据被平台拒绝，需重新登录，保留已有缓存歌单不清空）
 */
export type AccountAuthStatus =
  | 'unauthenticated'
  | 'authorizing'
  | 'authenticated'
  | 'partial'
  | 'expired';

export interface PlatformLoginStatusInfo {
  platform: CloudPlatformId;
  status: AccountAuthStatus;
  loggedIn: boolean;
  canReadPlaylists: boolean;
  canPlayFormalTracks: boolean;
  playbackKeyReady: boolean;
  uid?: string;
  nickname?: string;
  avatarUrl?: string;
  vip?: boolean;
  message?: string;
}

export interface PlatformPlaylistSummary {
  id: string;
  platform: CloudPlatformId;
  name: string;
  coverUrl: string;
  trackCount: number;
  creator?: string;
  subscribed?: boolean;
  isFavorite?: boolean;
  globalCollectionId?: string;
}

export interface PlatformAccount {
  platform: CloudPlatformId;
  uid: string;
  nickname: string;
  avatarUrl?: string;
  cookie?: string;
  token?: string;
  vip?: boolean;
  loginMethod: AccountLoginMethod;
  authStatus?: AccountAuthStatus;
  playbackKeyReady?: boolean;
  canReadPlaylists?: boolean;
  canPlayFormalTracks?: boolean;
  statusReason?: string;
  connectedAt: number;
  lastSyncedAt?: number;
  syncWarning?: string;
  syncedPlaylistCount?: number;
  syncedTrackCount?: number;
  syncedPlaylistEntryCount?: number;
  visible: boolean;
}

export interface QrSession {
  platform: CloudPlatformId;
  token: string;
  qrImageDataUrl: string;
  qrRawUrl?: string;
  extraCookie?: string;
  kuGouDeviceId?: string;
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

export interface PlatformLoginParams {
  method: 'cookie' | 'uid' | 'sms';
  cookie?: string;
  uid?: string;
  phone?: string;
  smsCode?: string;
}

/**
 * Unified multi-platform Provider contract.
 * Each platform keeps its own isolated protocol, cookies, tokens, and session lifecycle.
 */
export interface MusicPlatformProvider {
  readonly platform: CloudPlatformId;
  login(params: PlatformLoginParams, requester?: HttpRequester): Promise<PlatformAccount>;
  logout(account?: PlatformAccount): Promise<void>;
  restoreSession(account: PlatformAccount, requester?: HttpRequester): Promise<PlatformAccount>;
  getLoginStatus(
    account: PlatformAccount | undefined,
    requester?: HttpRequester,
  ): Promise<PlatformLoginStatusInfo>;
  getUserProfile(account: PlatformAccount, requester?: HttpRequester): Promise<PlatformAccount>;
  getUserPlaylists(
    account: PlatformAccount,
    requester?: HttpRequester,
  ): Promise<PlatformPlaylistSummary[]>;
  getPlaylistDetail(
    playlistId: string,
    account?: PlatformAccount,
    requester?: HttpRequester,
  ): Promise<AlbumCard>;
  getPlaylistTracks(
    playlistId: string,
    account?: PlatformAccount,
    requester?: HttpRequester,
  ): Promise<Track[]>;
}
