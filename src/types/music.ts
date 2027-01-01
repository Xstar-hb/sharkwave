export type AudioQuality = 'super' | 'high' | 'standard' | 'low';

export type StageTab = 'albums' | 'playlists' | 'palette' | 'explore';

export type ColorBucketId =
  | 'all'
  | 'crimson'
  | 'amber'
  | 'emerald'
  | 'ocean'
  | 'violet'
  | 'obsidian';

export type PlayMode = 'sequence' | 'loop-one' | 'shuffle';

export type PlaybackSource = 'album' | 'playlist';

export const stageBackdrops = [
  { id: 'ambient', label: '流光氛围' },
  { id: 'ripple', label: '专辑水波纹' },
  { id: 'veil', label: '流动轻纱' },
  { id: 'satin', label: '柔光绸缎' },
  { id: 'silk', label: '液态丝绸' },
] as const;
export type StageBackdropStyle = typeof stageBackdrops[number]['id'];
export function isStageBackdrop(value: unknown): value is StageBackdropStyle {
  return stageBackdrops.some(item => item.id === value);
}

export type StagePlayerTheme = 'classic' | 'walnut';

export type EqPresetId =
  | 'off'
  | 'pop'
  | 'rock'
  | 'vocal'
  | 'bass'
  | 'classical'
  | 'electronic'
  | 'custom';

export interface AudioEffectsConfig {
  eqEnabled: boolean;
  eqPreset: EqPresetId;
  eqBands: [number, number, number, number, number];
  spatialAudio: boolean;
  concertHall: boolean;
  stereoReverb: boolean;
  compressor: boolean;
  volumeNormalize: boolean;
  replayGain: boolean;
  crossfadeSec: number;
}

export type SourceScope = 'all' | 'local' | string;

export interface LyricLine {
  time: number;
  text: string;
  translation?: string;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  duration: number;
  platform: string;
  url?: string;
  headers?: Record<string, string>;
  rawLrc?: string;
  quality?: AudioQuality;
  dominantColor?: string;
  localUri?: string;
  rawPluginItem?: Record<string, unknown>;
}

export interface AlbumCard {
  id: string;
  title: string;
  subtitle: string;
  artwork: string;
  dominantColor: string;
  colorBucket: Exclude<ColorBucketId, 'all'>;
  platform: string;
  kind: 'album' | 'playlist' | 'single';
  tracks: Track[];
  sourceUrl?: string;
  syncedAt?: number;
  rawPluginItem?: Record<string, unknown>;
  exploreKind?: 'sheet' | 'toplist';
}

export interface PluginUserVariable {
  key: string;
  name: string;
  hint?: string;
}

export interface PluginMeta {
  musicUrlSources?: string[];
  id: string;
  name: string;
  version: string;
  platform: string;
  enabled: boolean;
  sourceUrl?: string;
  code: string;
  userVariablesSpec?: PluginUserVariable[];
  userVariables?: Record<string, string>;
  addedAt: number;
}
