import type { PlatformAccount } from './types';

export type PlaybackIssue = 'unavailable' | 'login' | 'copyright' | 'purchase' | 'vip' | 'preview' | 'network' | 'timeout' | 'disabled';

export function playbackNotice(issue?: PlaybackIssue, account?: PlatformAccount): string {
  switch (issue) {
    case 'disabled': return '该音源已关闭，请先开启';
    case 'network': return '连接失败，请检查网络';
    case 'timeout': return '连接超时，请重试';
    case 'login': return '请重新登录网易云';
    case 'unavailable': return '网易云暂时无法播放这个版本';
    case 'copyright': return '网易云提示这首歌暂无版权';
    case 'purchase': return '网易云提示这首歌需单独购买';
    case 'vip':
      if (!account?.cookie || account.loginMethod === 'uid') return 'VIP 歌曲，请先登录网易云';
      if (account.authStatus === 'expired') return '请重新登录网易云';
      return 'VIP 歌曲，网易云暂未提供完整版';
    case 'preview': return '当前只能试听，无法播放全曲';
    default: return '暂时找不到可播放的版本';
  }
}
