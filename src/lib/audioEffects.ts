import type { AudioEffectsConfig, AudioQuality, EqPresetId } from '../types/music';

export const EQ_BAND_FREQUENCIES = [60, 230, 910, 3600, 14000] as const;

export const EQ_BAND_LABELS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'] as const;

export interface EqPresetOption {
  id: EqPresetId;
  label: string;
  bands: [number, number, number, number, number];
}

export const EQ_PRESETS: readonly EqPresetOption[] = [
  { id: 'off', label: '原声', bands: [0, 0, 0, 0, 0] },
  { id: 'pop', label: '流行', bands: [1, 3, 4, 2, -1] },
  { id: 'rock', label: '摇滚', bands: [5, 3, -1, 3, 5] },
  { id: 'vocal', label: '人声', bands: [-2, 1, 5, 4, 1] },
  { id: 'bass', label: '重低音', bands: [6, 4, 0, -1, 0] },
  { id: 'classical', label: '古典', bands: [3, 2, -1, 2, 4] },
  { id: 'electronic', label: '电子', bands: [5, 2, 1, 3, 4] },
];

export const DEFAULT_AUDIO_EFFECTS: AudioEffectsConfig = {
  eqEnabled: false,
  eqPreset: 'off',
  eqBands: [0, 0, 0, 0, 0],
  spatialAudio: false,
  concertHall: false,
  stereoReverb: false,
  compressor: false,
  volumeNormalize: false,
  replayGain: false,
  crossfadeSec: 0,
};

export interface QualitySegmentMeta {
  id: AudioQuality;
  title: string;
  spec: string;
  summary: string;
  hourlySize: string;
}

export const QUALITY_SEGMENTS: readonly QualitySegmentMeta[] = [
  {
    id: 'low',
    title: '标准',
    spec: '128k',
    summary: '流畅省流量播放',
    hourlySize: '每小时约 56 MB',
  },
  {
    id: 'standard',
    title: '高品质',
    spec: '320k',
    summary: '清晰均衡的日常音质',
    hourlySize: '每小时约 140 MB',
  },
  {
    id: 'high',
    title: '无损',
    spec: 'FLAC',
    summary: 'CD 级无损母带还原',
    hourlySize: '每小时约 420 MB',
  },
  {
    id: 'super',
    title: 'Hi-Res',
    spec: '24bit',
    summary: '录音室级高解析度',
    hourlySize: '每小时约 1 GB',
  },
];

export function clampEqBandDb(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(-8, Math.min(8, Math.round(val)));
}

export function clampCrossfadeSec(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(8, Math.round(val * 2) / 2));
}

export function getEqPresetBands(preset: EqPresetId): [number, number, number, number, number] {
  const found = EQ_PRESETS.find((item) => item.id === preset);
  return found ? [...found.bands] as [number, number, number, number, number] : [0, 0, 0, 0, 0];
}

export function formatAudioFxSummary(cfg: AudioEffectsConfig): string {
  const active: string[] = [];
  if (cfg.eqEnabled && cfg.eqPreset !== 'off') {
    const presetLabel = EQ_PRESETS.find((p) => p.id === cfg.eqPreset)?.label ?? '自定义';
    active.push(`EQ·${presetLabel}`);
  }
  if (cfg.spatialAudio) active.push('空间音频');
  if (cfg.concertHall) active.push('音乐厅');
  if (cfg.stereoReverb) active.push('混响');
  if (cfg.compressor) active.push('压缩器');
  if (cfg.volumeNormalize) active.push('音量均衡');
  if (cfg.replayGain) active.push('ReplayGain');
  return active.length > 0 ? active.join(' · ') : '未开启';
}

export function sanitizeAudioEffects(
  raw?: Partial<AudioEffectsConfig> | null,
): AudioEffectsConfig {
  const rawBands = Array.isArray(raw?.eqBands) ? raw.eqBands : DEFAULT_AUDIO_EFFECTS.eqBands;
  const eqBands: [number, number, number, number, number] = [
    clampEqBandDb(Number(rawBands[0] ?? 0)),
    clampEqBandDb(Number(rawBands[1] ?? 0)),
    clampEqBandDb(Number(rawBands[2] ?? 0)),
    clampEqBandDb(Number(rawBands[3] ?? 0)),
    clampEqBandDb(Number(rawBands[4] ?? 0)),
  ];
  const validPreset =
    raw && (raw.eqPreset === 'custom' || EQ_PRESETS.some((p) => p.id === raw.eqPreset))
      ? (raw.eqPreset as EqPresetId)
      : 'off';
  return {
    eqEnabled: Boolean(raw?.eqEnabled),
    eqPreset: validPreset,
    eqBands,
    spatialAudio: Boolean(raw?.spatialAudio),
    concertHall: Boolean(raw?.concertHall),
    stereoReverb: Boolean(raw?.stereoReverb),
    compressor: Boolean(raw?.compressor),
    volumeNormalize: Boolean(raw?.volumeNormalize),
    replayGain: Boolean(raw?.replayGain),
    crossfadeSec: clampCrossfadeSec(Number(raw?.crossfadeSec ?? 0)),
  };
}
