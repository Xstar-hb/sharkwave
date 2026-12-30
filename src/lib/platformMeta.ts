import type { AudioQuality } from '../types/music';

export interface PlatformBadgeMeta {
  label: string;
  shortLabel: string;
  className: string;
}

export function getPlatformMeta(platform?: string): PlatformBadgeMeta {
  const key = (platform ?? '').trim().toLowerCase();
  if (key.includes('netease') || key.includes('网易') || key.includes('163')) {
    return {
      label: '网易云音乐',
      shortLabel: '网易云',
      className: 'border-rose-300/25 bg-rose-500/18 text-rose-100',
    };
  }
  if (key === 'qq' || key.includes('qq音乐') || key.includes('yqq')) {
    return {
      label: 'QQ音乐',
      shortLabel: 'QQ音乐',
      className: 'border-emerald-300/25 bg-emerald-500/18 text-emerald-100',
    };
  }
  if (key.includes('kugou') || key.includes('酷狗')) {
    return {
      label: '酷狗音乐',
      shortLabel: '酷狗',
      className: 'border-sky-300/25 bg-sky-500/18 text-sky-100',
    };
  }
  if (key === 'local') {
    return {
      label: '本地曲库',
      shortLabel: '本地',
      className: 'border-white/20 bg-white/12 text-white/85',
    };
  }
  if (key.includes('commons') || key.includes('wikimedia') || key.includes('开放曲库')) {
    return {
      label: '开放曲库',
      shortLabel: '开放',
      className: 'border-teal-300/25 bg-teal-500/16 text-teal-100',
    };
  }
  if (key === 'demo') {
    return {
      label: '演示专辑',
      shortLabel: '演示',
      className: 'border-amber-200/20 bg-amber-500/14 text-amber-100/90',
    };
  }
  return {
    label: platform?.trim() || '自定义音源',
    shortLabel: platform?.trim() || '插件源',
    className: 'border-violet-300/25 bg-violet-500/16 text-violet-100',
  };
}

export const QUALITY_OPTIONS: Array<{ id: AudioQuality; label: string; badge: string }> = [
  { id: 'super', label: 'Hi-Res 24bit', badge: 'HR' },
  { id: 'high', label: '无损 FLAC', badge: 'SQ' },
  { id: 'standard', label: '高品质 320k', badge: 'HQ' },
  { id: 'low', label: '标准 128k', badge: '标准' },
];

export function getQualityLabel(quality?: AudioQuality): string {
  return QUALITY_OPTIONS.find((item) => item.id === quality)?.label ?? '无损 FLAC';
}

export function getQualityBadge(quality?: AudioQuality): string {
  return QUALITY_OPTIONS.find((item) => item.id === quality)?.badge ?? 'SQ';
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSyncedAt(timestamp?: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) {
    return '刚刚同步';
  }
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const mins = String(date.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hours}:${mins}`;
}
