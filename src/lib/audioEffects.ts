import type { AudioEffectsConfig, EqPresetId } from '../types/music';

export const EQ_BAND_LABELS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'] as const;

export const EQ_BAND_FREQUENCIES = [60, 230, 910, 3600, 14000] as const;

export const CROSSFADE_PRESETS = [0, 1, 2, 3, 5, 8] as const;

export interface EqPresetOption {
  id: Exclude<EqPresetId, 'custom'>;
  label: string;
  bands: [number, number, number, number, number];
}

export const EQ_PRESETS: readonly EqPresetOption[] = [
  { id: 'off', label: '关闭', bands: [0, 0, 0, 0, 0] },
  { id: 'pop', label: '流行', bands: [2, 1, 0, 2, 3] },
  { id: 'rock', label: '摇滚', bands: [4, 2, -1, 3, 4] },
  { id: 'vocal', label: '人声', bands: [-1, 1, 4, 3, 1] },
  { id: 'bass', label: '低音', bands: [6, 4, 0, 1, 1] },
  { id: 'classical', label: '古典', bands: [3, 2, -1, 2, 4] },
  { id: 'electronic', label: '电子', bands: [5, 2, -1, 2, 5] },
] as const;

export const DEFAULT_AUDIO_EFFECTS: AudioEffectsConfig = {
  eqPreset: 'off',
  eqBands: [0, 0, 0, 0, 0],
  spatialAudio: false,
  concertHall: false,
  stereoReverb: false,
  compressor: false,
  volumeNormalize: false,
  crossfadeSec: 0,
};

const VALID_PRESETS = new Set<EqPresetId>([
  'off',
  'pop',
  'rock',
  'vocal',
  'bass',
  'classical',
  'electronic',
  'custom',
]);

function clampDb(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-12, Math.min(12, Math.round(num)));
}

function clampCrossfadeSec(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.max(0, Math.min(8, num));
  return Math.round(clamped * 2) / 2;
}

export function getEqPresetLabel(preset: EqPresetId): string {
  if (preset === 'custom') return '自定义';
  return EQ_PRESETS.find((item) => item.id === preset)?.label ?? '未开启';
}

export function sanitizeAudioEffects(raw: unknown): AudioEffectsConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_AUDIO_EFFECTS, eqBands: [...DEFAULT_AUDIO_EFFECTS.eqBands] };
  }
  const obj = raw as Record<string, unknown>;
  const eqPreset: EqPresetId =
    typeof obj.eqPreset === 'string' && VALID_PRESETS.has(obj.eqPreset as EqPresetId)
      ? (obj.eqPreset as EqPresetId)
      : 'off';

  const rawBands = Array.isArray(obj.eqBands) ? obj.eqBands : [];
  const eqBands: [number, number, number, number, number] = [
    clampDb(rawBands[0]),
    clampDb(rawBands[1]),
    clampDb(rawBands[2]),
    clampDb(rawBands[3]),
    clampDb(rawBands[4]),
  ];

  return {
    eqPreset,
    eqBands,
    spatialAudio: Boolean(obj.spatialAudio),
    concertHall: Boolean(obj.concertHall),
    stereoReverb: Boolean(obj.stereoReverb),
    compressor: Boolean(obj.compressor),
    volumeNormalize: Boolean(obj.volumeNormalize),
    crossfadeSec: clampCrossfadeSec(obj.crossfadeSec),
  };
}
