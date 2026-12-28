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

export interface QualityOptionMeta {
  id: AudioQuality;
  label: string;
  shortTitle: string;
  badge: string;
  spec: string;
  desc: string;
  hourlyData: string;
}

export const QUALITY_OPTIONS: QualityOptionMeta[] = [
  {
    id: 'standard',
    label: '标准 128k',
    shortTitle: '标准',
    badge: '标准',
    spec: '128k',
    desc: '标准流畅音质',
    hourlyData: '每小时约 55 MB',
  },
  {
    id: 'high',
    label: '高品质 320k',
    shortTitle: '高品质',
    badge: 'HQ',
    spec: '320k',
    desc: '高解析 MP3 · 均衡省流',
    hourlyData: '每小时约 140 MB',
  },
  {
    id: 'super',
    label: '无损 FLAC',
    shortTitle: '无损',
    badge: 'SQ',
    spec: 'FLAC',
    desc: 'CD 级母带无损音质',
    hourlyData: '每小时约 360 MB',
  },
  {
    id: 'hires',
    label: 'Hi-Res 24bit',
    shortTitle: 'Hi-Res',
    badge: 'Hi-Res',
    spec: '24bit',
    desc: '录音室级高解析度',
    hourlyData: '每小时约 1 GB',
  },
];

export function getQualityMeta(quality?: AudioQuality): QualityOptionMeta {
  if (quality === 'low') {
    return QUALITY_OPTIONS[0];
  }
  return QUALITY_OPTIONS.find((item) => item.id === quality) ?? QUALITY_OPTIONS[1];
}

export function getQualityLabel(quality?: AudioQuality): string {
  if (quality === 'low') return '流畅';
  return QUALITY_OPTIONS.find((item) => item.id === quality)?.label ?? '高品质 320k';
}

export function getQualityBadge(quality?: AudioQuality): string {
  if (quality === 'low') return '流畅';
  return QUALITY_OPTIONS.find((item) => item.id === quality)?.badge ?? 'HQ';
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
