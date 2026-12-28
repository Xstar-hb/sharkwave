import { create } from 'zustand';
import {
  DEFAULT_AUDIO_EFFECTS,
  EQ_PRESETS,
  sanitizeAudioEffects,
} from '../lib/audioEffects';
import { loadJson, saveJson } from '../lib/storage';
import type {
  AlbumCard,
  AudioEffectsConfig,
  AudioQuality,
  EqPresetId,
  PlayMode,
  PlaybackSource,
  StageBackdropStyle,
  Track,
} from '../types/music';

const PLAY_MODE_ORDER: PlayMode[] = ['sequence', 'loop-one', 'shuffle'];

const PLAYER_STORAGE_KEYS = {
  quality: 'sharkwave:quality',
  stageBackdropStyle: 'sharkwave:stageBackdropStyle',
  audioEffects: 'sharkwave:audioEffects',
} as const;

const VALID_QUALITIES = new Set<AudioQuality>(['hires', 'super', 'high', 'standard', 'low']);

function loadInitialQuality(): AudioQuality {
  const saved = loadJson<string>(PLAYER_STORAGE_KEYS.quality, 'high');
  return VALID_QUALITIES.has(saved as AudioQuality) ? (saved as AudioQuality) : 'high';
}

function loadInitialBackdropStyle(): StageBackdropStyle {
  const saved = loadJson<string>(PLAYER_STORAGE_KEYS.stageBackdropStyle, 'ripple');
  return saved === 'ambient' ? 'ambient' : 'ripple';
}

function loadInitialAudioEffects(): AudioEffectsConfig {
  const saved = loadJson<unknown>(PLAYER_STORAGE_KEYS.audioEffects, DEFAULT_AUDIO_EFFECTS);
  return sanitizeAudioEffects(saved);
}

function clampTrackIndex(index: number, count: number): number {
  if (!Number.isFinite(index) || count <= 0) {
    return 0;
  }
  return Math.min(Math.max(0, Math.floor(index)), count - 1);
}

export interface PlayCardOptions {
  openStage?: boolean;
  source?: PlaybackSource;
}

export interface PlayerState {
  currentTrack: Track | null;
  currentCardId: string | null;
  playbackSource: PlaybackSource;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playMode: PlayMode;
  quality: AudioQuality;
  stageBackdropStyle: StageBackdropStyle;
  audioEffects: AudioEffectsConfig;
  lyricsOpen: boolean;
  vinylMode: boolean;
  statusMessage: string | null;
  playCardInPlace: (card: AlbumCard, trackIndex?: number, options?: PlayCardOptions) => void;
  playTrack: (
    track: Track,
    queue?: Track[],
    cardId?: string | null,
    source?: PlaybackSource,
  ) => void;
  replaceQueuePreservingCurrent: (
    tracks: Track[],
    source: PlaybackSource,
    cardId?: string | null,
  ) => void;
  togglePlay: () => void;
  setIsPlaying: (v: boolean) => void;
  setProgress: (currentTime: number, duration: number) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  cyclePlayMode: () => void;
  setQuality: (q: AudioQuality) => void;
  setStageBackdropStyle: (style: StageBackdropStyle) => void;
  toggleStageBackdropStyle: () => void;
  updateAudioEffects: (patch: Partial<AudioEffectsConfig>) => void;
  setEqPreset: (preset: EqPresetId) => void;
  setEqBand: (bandIdx: number, db: number) => void;
  setLyricsOpen: (v: boolean) => void;
  toggleVinylMode: () => void;
  setStatusMessage: (msg: string | null) => void;
}

export const usePlayerStore = create<PlayerState>((set) => ({
  currentTrack: null,
  currentCardId: null,
  playbackSource: 'album',
  queue: [],
  queueIndex: -1,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  playMode: 'sequence',
  quality: loadInitialQuality(),
  stageBackdropStyle: loadInitialBackdropStyle(),
  audioEffects: loadInitialAudioEffects(),
  lyricsOpen: false,
  vinylMode: true,
  statusMessage: null,

  playCardInPlace: (card, trackIndex = 0, options) =>
    set(() => {
      if (!card.tracks || card.tracks.length === 0) {
        return {
          statusMessage: '当前卡片暂无可播放曲目',
          lyricsOpen: false,
        };
      }

      const safeIndex = clampTrackIndex(trackIndex, card.tracks.length);
      const track = card.tracks[safeIndex];
      const source: PlaybackSource =
        options?.source ?? (card.kind === 'playlist' ? 'playlist' : 'album');
      return {
        currentTrack: track,
        currentCardId: card.id,
        playbackSource: source,
        queue: [...card.tracks],
        queueIndex: safeIndex,
        isPlaying: true,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        lyricsOpen: options?.openStage ?? true,
        statusMessage: null,
      };
    }),

  playTrack: (track, queue, cardId, source) =>
    set((state) => {
      const provided = queue && queue.length > 0 ? [...queue] : [track];
      const existingIdx = provided.findIndex((item) => item.id === track.id);
      const nextQueue = existingIdx >= 0 ? provided : [track, ...provided];
      const queueIndex = existingIdx >= 0 ? existingIdx : 0;

      return {
        currentTrack: track,
        currentCardId: cardId !== undefined ? cardId : state.currentCardId,
        playbackSource: source ?? state.playbackSource,
        queue: nextQueue,
        queueIndex,
        isPlaying: true,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        statusMessage: null,
      };
    }),

  replaceQueuePreservingCurrent: (tracks, source, cardId) =>
    set((state) => {
      if (!tracks || tracks.length === 0) {
        return state;
      }
      const active = state.currentTrack;
      if (!active) {
        return {
          queue: [...tracks],
          queueIndex: 0,
          playbackSource: source,
          currentCardId: cardId !== undefined ? cardId : state.currentCardId,
        };
      }
      const existingIdx = tracks.findIndex((t) => t.id === active.id);
      const nextQueue = existingIdx >= 0 ? [...tracks] : [active, ...tracks];
      const nextIdx = existingIdx >= 0 ? existingIdx : 0;
      return {
        queue: nextQueue,
        queueIndex: nextIdx,
        playbackSource: source,
        currentCardId: cardId !== undefined ? cardId : state.currentCardId,
      };
    }),

  togglePlay: () =>
    set((state) => (state.currentTrack ? { isPlaying: !state.isPlaying } : state)),

  setIsPlaying: (isPlaying) => set({ isPlaying }),

  setProgress: (currentTime, duration) =>
    set((state) => {
      const safeDuration =
        Number.isFinite(duration) && duration >= 0 ? duration : state.duration;
      const rawTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
      const safeTime = safeDuration > 0 ? Math.min(rawTime, safeDuration) : rawTime;
      if (
        Math.abs(safeTime - state.currentTime) < 0.02 &&
        Math.abs(safeDuration - state.duration) < 0.02
      ) {
        return state;
      }
      return {
        currentTime: safeTime,
        duration: safeDuration,
      };
    }),

  nextTrack: () =>
    set((state) => {
      if (state.queue.length === 0) {
        return state;
      }

      if (state.playMode === 'loop-one') {
        return {
          currentTime: 0,
          isPlaying: true,
        };
      }

      let nextIndex: number;
      if (state.playMode === 'shuffle' && state.queue.length > 1) {
        nextIndex = Math.floor(Math.random() * state.queue.length);
        if (nextIndex === state.queueIndex) {
          nextIndex = (nextIndex + 1) % state.queue.length;
        }
      } else {
        nextIndex = (state.queueIndex + 1) % state.queue.length;
      }

      const track = state.queue[nextIndex];
      return {
        queueIndex: nextIndex,
        currentTrack: track,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        isPlaying: true,
        statusMessage: null,
      };
    }),

  prevTrack: () =>
    set((state) => {
      if (state.queue.length === 0) {
        return state;
      }

      if (state.playMode === 'loop-one') {
        return {
          currentTime: 0,
          isPlaying: true,
        };
      }

      const prevIndex =
        state.queueIndex >= 0
          ? (state.queueIndex - 1 + state.queue.length) % state.queue.length
          : 0;
      const track = state.queue[prevIndex];
      return {
        queueIndex: prevIndex,
        currentTrack: track,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        isPlaying: true,
        statusMessage: null,
      };
    }),

  cyclePlayMode: () =>
    set((state) => {
      const idx = PLAY_MODE_ORDER.indexOf(state.playMode);
      return {
        playMode: PLAY_MODE_ORDER[(idx + 1) % PLAY_MODE_ORDER.length],
      };
    }),

  setQuality: (quality) => {
    saveJson(PLAYER_STORAGE_KEYS.quality, quality);
    set({ quality });
  },
  setStageBackdropStyle: (stageBackdropStyle) => {
    saveJson(PLAYER_STORAGE_KEYS.stageBackdropStyle, stageBackdropStyle);
    set({ stageBackdropStyle });
  },
  toggleStageBackdropStyle: () =>
    set((state) => {
      const next: StageBackdropStyle =
        state.stageBackdropStyle === 'ripple' ? 'ambient' : 'ripple';
      saveJson(PLAYER_STORAGE_KEYS.stageBackdropStyle, next);
      return { stageBackdropStyle: next };
    }),
  updateAudioEffects: (patch) =>
    set((state) => {
      const next = sanitizeAudioEffects({ ...state.audioEffects, ...patch });
      saveJson(PLAYER_STORAGE_KEYS.audioEffects, next);
      return { audioEffects: next };
    }),
  setEqPreset: (preset) =>
    set((state) => {
      const found = EQ_PRESETS.find((item) => item.id === preset);
      const nextBands: [number, number, number, number, number] = found
        ? [...found.bands]
        : [...state.audioEffects.eqBands];
      const next = sanitizeAudioEffects({
        ...state.audioEffects,
        eqPreset: preset,
        eqBands: nextBands,
      });
      saveJson(PLAYER_STORAGE_KEYS.audioEffects, next);
      return { audioEffects: next };
    }),
  setEqBand: (bandIdx, db) =>
    set((state) => {
      if (bandIdx < 0 || bandIdx > 4) return state;
      const nextBands: [number, number, number, number, number] = [
        ...state.audioEffects.eqBands,
      ];
      nextBands[bandIdx] = db;
      const next = sanitizeAudioEffects({
        ...state.audioEffects,
        eqPreset: 'custom',
        eqBands: nextBands,
      });
      saveJson(PLAYER_STORAGE_KEYS.audioEffects, next);
      return { audioEffects: next };
    }),
  setLyricsOpen: (lyricsOpen) => set({ lyricsOpen }),
  toggleVinylMode: () => set((state) => ({ vinylMode: !state.vinylMode })),
  setStatusMessage: (statusMessage) => set({ statusMessage }),
}));
