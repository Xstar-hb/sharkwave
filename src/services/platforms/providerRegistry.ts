import { httpRequest, type HttpRequester } from '../../plugins/httpBridge';
import type { AlbumCard, Track } from '../../types/music';
import {
  fetchKuGouPlaylistCard,
  getKuGouLoginStatus,
  getKuGouPlaylistTracks,
  getKuGouUserPlaylists,
  getKuGouUserProfile,
  loginKuGouWithCookie,
  loginKuGouWithSmsCode,
  restoreKuGouSession,
} from './kugouService';
import {
  fetchNeteasePlaylistCard,
  loginNeteaseWithCookie,
  lookupNeteaseByUid,
} from './neteaseService';
import {
  fetchQQPlaylistCard,
  getQQLoginStatus,
  getQQPlaylistTracks,
  getQQUserPlaylists,
  getQQUserProfile,
  loginQQWithCookie,
  lookupQQByUin,
  restoreQQSession,
} from './qqService';
import type {
  CloudPlatformId,
  MusicPlatformProvider,
  PlatformAccount,
  PlatformLoginParams,
  PlatformLoginStatusInfo,
  PlatformPlaylistSummary,
} from './types';

function createNeteaseProvider(): MusicPlatformProvider {
  return {
    platform: 'netease',
    async login(params: PlatformLoginParams, requester: HttpRequester = httpRequest) {
      if (params.method === 'uid' && params.uid) {
        const acc = await lookupNeteaseByUid(params.uid, requester);
        return {
          ...acc,
          authStatus: 'partial',
          playbackKeyReady: false,
          canReadPlaylists: true,
          canPlayFormalTracks: false,
          statusReason: '公开 UID 模式：可读取公开歌单，VIP/受限曲目需登录授权',
        };
      }
      if (!params.cookie) {
        throw new Error('缺少网易云 Cookie 凭据');
      }
      const acc = await loginNeteaseWithCookie(params.cookie, requester);
      return {
        ...acc,
        authStatus: 'authenticated',
        playbackKeyReady: true,
        canReadPlaylists: true,
        canPlayFormalTracks: true,
      };
    },
    async logout() {
      // Stateless at HTTP service layer; store & native WebView clear isolated NetEase cookies
    },
    async restoreSession(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      if (account.loginMethod === 'uid' || !account.cookie) {
        return {
          ...account,
          authStatus: account.uid ? 'partial' : 'unauthenticated',
          playbackKeyReady: false,
          canReadPlaylists: Boolean(account.uid),
          canPlayFormalTracks: false,
        };
      }
      try {
        const fresh = await loginNeteaseWithCookie(account.cookie, requester);
        return {
          ...account,
          uid: fresh.uid,
          nickname: fresh.nickname || account.nickname,
          avatarUrl: fresh.avatarUrl || account.avatarUrl,
          vip: fresh.vip,
          authStatus: 'authenticated',
          playbackKeyReady: true,
          canReadPlaylists: true,
          canPlayFormalTracks: true,
          statusReason: undefined,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const isAuthInvalid = /无效|过期|301/.test(msg);
        return {
          ...account,
          authStatus: isAuthInvalid ? 'expired' : (account.authStatus ?? 'authenticated'),
          playbackKeyReady: !isAuthInvalid,
          canReadPlaylists: !isAuthInvalid,
          canPlayFormalTracks: !isAuthInvalid,
          statusReason: isAuthInvalid ? '网易云登录凭据已过期，请重新登录' : undefined,
        };
      }
    },
    async getLoginStatus(
      account: PlatformAccount | undefined,
      requester: HttpRequester = httpRequest,
    ): Promise<PlatformLoginStatusInfo> {
      if (!account) {
        return {
          platform: 'netease',
          status: 'unauthenticated',
          loggedIn: false,
          canReadPlaylists: false,
          canPlayFormalTracks: false,
          playbackKeyReady: false,
          message: '未登录网易云音乐',
        };
      }
      const restored = await this.restoreSession(account, requester);
      const status = restored.authStatus ?? 'authenticated';
      return {
        platform: 'netease',
        status,
        loggedIn: status === 'authenticated' || status === 'partial',
        canReadPlaylists: Boolean(restored.canReadPlaylists),
        canPlayFormalTracks: Boolean(restored.canPlayFormalTracks),
        playbackKeyReady: Boolean(restored.playbackKeyReady),
        uid: restored.uid,
        nickname: restored.nickname,
        avatarUrl: restored.avatarUrl,
        vip: restored.vip,
        message: restored.statusReason,
      };
    },
    async getUserProfile(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      return this.restoreSession(account, requester);
    },
    async getUserPlaylists(
      account: PlatformAccount,
      requester: HttpRequester = httpRequest,
    ): Promise<PlatformPlaylistSummary[]> {
      const { syncNeteaseAccount } = await import('./neteaseService');
      const res = await syncNeteaseAccount(account, requester);
      return res.playlists.map((pl) => ({
        id: pl.id.replace(/^synced:netease:/, ''),
        platform: 'netease',
        name: pl.title,
        coverUrl: pl.artwork,
        trackCount: pl.tracks.length,
        isFavorite: pl.title.includes('我喜欢的音乐') || pl.title.includes('喜欢的音乐'),
      }));
    },
    async getPlaylistDetail(
      playlistId: string,
      account?: PlatformAccount,
      requester: HttpRequester = httpRequest,
    ): Promise<AlbumCard> {
      return fetchNeteasePlaylistCard(playlistId, account?.cookie, requester);
    },
    async getPlaylistTracks(
      playlistId: string,
      account?: PlatformAccount,
      requester: HttpRequester = httpRequest,
    ): Promise<Track[]> {
      const card = await fetchNeteasePlaylistCard(playlistId, account?.cookie, requester);
      return card.tracks;
    },
  };
}

function createQQProvider(): MusicPlatformProvider {
  return {
    platform: 'qq',
    async login(params: PlatformLoginParams, requester: HttpRequester = httpRequest) {
      if (params.method === 'uid' && params.uid) {
        return lookupQQByUin(params.uid);
      }
      if (!params.cookie) {
        throw new Error('缺少 QQ 音乐 Cookie 凭据');
      }
      return loginQQWithCookie(params.cookie, requester);
    },
    async logout() {
      // Stateless at HTTP service layer; store & native WebView clear isolated QQ cookies
    },
    async restoreSession(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      return restoreQQSession(account, requester);
    },
    async getLoginStatus(
      account: PlatformAccount | undefined,
      requester: HttpRequester = httpRequest,
    ) {
      return getQQLoginStatus(account, requester);
    },
    async getUserProfile(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      return getQQUserProfile(account, requester);
    },
    async getUserPlaylists(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      const res = await getQQUserPlaylists(account, requester);
      return res.playlists;
    },
    async getPlaylistDetail(
      playlistId: string,
      account?: PlatformAccount,
      requester: HttpRequester = httpRequest,
    ) {
      return fetchQQPlaylistCard(playlistId, account?.cookie, requester);
    },
    async getPlaylistTracks(
      playlistId: string,
      account?: PlatformAccount,
      requester: HttpRequester = httpRequest,
    ) {
      return getQQPlaylistTracks(playlistId, account?.cookie, requester);
    },
  };
}

function createKuGouProvider(): MusicPlatformProvider {
  return {
    platform: 'kugou',
    async login(params: PlatformLoginParams, requester: HttpRequester = httpRequest) {
      if (params.method === 'sms') {
        if (!params.phone || !params.smsCode) {
          throw new Error('请输入酷狗手机号与短信验证码');
        }
        return loginKuGouWithSmsCode(params.phone, params.smsCode, requester);
      }
      if (!params.cookie) {
        throw new Error('缺少酷狗 Cookie 或 Token 凭据');
      }
      return loginKuGouWithCookie(params.cookie, requester);
    },
    async logout() {
      // Stateless at HTTP service layer; store & native WebView clear isolated Kugou cookies
    },
    async restoreSession(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      return restoreKuGouSession(account, requester);
    },
    async getLoginStatus(
      account: PlatformAccount | undefined,
      requester: HttpRequester = httpRequest,
    ) {
      return getKuGouLoginStatus(account, requester);
    },
    async getUserProfile(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      return getKuGouUserProfile(account, requester);
    },
    async getUserPlaylists(account: PlatformAccount, requester: HttpRequester = httpRequest) {
      return getKuGouUserPlaylists(account, requester);
    },
    async getPlaylistDetail(
      playlistId: string,
      account?: PlatformAccount,
      requester: HttpRequester = httpRequest,
    ) {
      return fetchKuGouPlaylistCard(playlistId, account, requester);
    },
    async getPlaylistTracks(
      playlistId: string,
      account?: PlatformAccount,
      requester: HttpRequester = httpRequest,
    ) {
      return getKuGouPlaylistTracks(playlistId, account, requester);
    },
  };
}

const PROVIDERS: Record<CloudPlatformId, MusicPlatformProvider> = {
  netease: createNeteaseProvider(),
  qq: createQQProvider(),
  kugou: createKuGouProvider(),
};

export function getPlatformProvider(platform: CloudPlatformId): MusicPlatformProvider {
  return PROVIDERS[platform];
}

export async function restoreAllPlatformSessions(
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  requester: HttpRequester = httpRequest,
): Promise<Partial<Record<CloudPlatformId, PlatformAccount>>> {
  const entries = (Object.entries(accounts) as Array<[CloudPlatformId, PlatformAccount | undefined]>).filter(
    (pair): pair is [CloudPlatformId, PlatformAccount] => Boolean(pair[1]),
  );
  if (entries.length === 0) return {};

  const settled = await Promise.allSettled(
    entries.map(async ([platform, acc]) => {
      const provider = getPlatformProvider(platform);
      const restored = await provider.restoreSession(acc, requester);
      return [platform, restored] as const;
    }),
  );

  const updates: Partial<Record<CloudPlatformId, PlatformAccount>> = {};
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      const [platform, restored] = item.value;
      updates[platform] = restored;
    }
  }
  return updates;
}
