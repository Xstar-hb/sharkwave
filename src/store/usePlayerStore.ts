import { isStageBackdrop, stageBackdrops } from '../types/music';
import { create } from 'zustand';
import {
  DEFAULT_AUDIO_EFFECTS,
  clampCrossfadeSec,
  clampEqBandDb,
  getEqPresetBands,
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
  StagePlayerTheme,
  Track,
} from '../types/music';

const PLAY_MODE_ORDER: PlayMode[] = ['sequence', 'loop-one', 'shuffle'];
export const PLAY_HISTORY_LIMIT = 50;
const QUALITY_STORAGE_KEY = 'sharkwave:audioQuality';
const BACKDROP_STORAGE_KEY = 'sharkwave:stageBackdropStyle';
const PLAYER_THEME_STORAGE_KEY = 'sharkwave_stage_player_theme_v1';
const EFFECTS_STORAGE_KEY = 'sharkwave:audioEffects';
const LYRIC_PREFS_STORAGE_KEY = 'sharkwave:lyricPrefs';

export type SleepTimerMode = 'off' | 'duration' | 'end-of-album';

interface LyricPrefs {
  showLyricTranslation: boolean;
  lyricOffsetSec: number;
}

function clampLyricOffset(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.max(-5, Math.min(5, Math.round(sec * 2) / 2));
}

function loadInitialLyricPrefs(): LyricPrefs {
  const saved = loadJson<Partial<LyricPrefs> | null>(LYRIC_PREFS_STORAGE_KEY, null);
  return {
    showLyricTranslation: saved?.showLyricTranslation !== false,
    lyricOffsetSec: clampLyricOffset(saved?.lyricOffsetSec ?? 0),
  };
}

function clampTrackIndex(index: number, count: number): number {
  if (!Number.isFinite(index) || count <= 0) {
    return 0;
  }
  return Math.min(Math.max(0, Math.floor(index)), count - 1);
}

type PlayerHistoryFields = Pick<
  PlayerState,
  'playHistory' | 'playHistoryIndex' | 'playHistoryContextKey'
>;

interface PlayHistorySnapshot {
  ids: string[];
  index: number;
}

function buildHistoryContextKey(queue: Track[], playMode: PlayMode): string {
  return `${playMode}\u0001${queue.map((track) => track.id).join('\u0001')}`;
}

function readHistory(state: PlayerState, contextKey: string): PlayHistorySnapshot {
  const storedIds = Array.isArray(state.playHistory) ? state.playHistory : [];
  const storedIndex = state.playHistoryIndex;
  if (state.playHistoryContextKey !== contextKey) {
    return { ids: [], index: -1 };
  }
  if (
    storedIds.length === 0 ||
    !Number.isInteger(storedIndex) ||
    storedIndex < 0 ||
    storedIndex >= storedIds.length
  ) {
    return { ids: [], index: -1 };
  }
  const currentId = state.currentTrack?.id;
  if (currentId && storedIds[storedIndex] !== currentId) {
    const foundIndex = storedIds.lastIndexOf(currentId);
    if (foundIndex >= 0) {
      return { ids: storedIds.slice(0, foundIndex + 1), index: foundIndex };
    }
    return { ids: [], index: -1 };
  }
  return { ids: [...storedIds], index: storedIndex };
}

function recordHistoryPlay(
  previous: PlayHistorySnapshot,
  previousTrackId: string | null | undefined,
  nextTrackId: string,
  queue: Track[],
  allowSeedPrevious = true,
): PlayHistorySnapshot {
  const queueIds = new Set(queue.map((track) => track.id));
  let ids =
    previous.index >= 0 && previous.index < previous.ids.length
      ? previous.ids.slice(0, previous.index + 1)
      : [];
  if (ids.length > 0 && ids[ids.length - 1] !== previousTrackId) {
    ids = [];
  }
  if (
    ids.length === 0 &&
    allowSeedPrevious &&
    previousTrackId &&
    previousTrackId !== nextTrackId &&
    queueIds.has(previousTrackId)
  ) {
    ids.push(previousTrackId);
  }
  if (ids.length === 0 || ids[ids.length - 1] !== nextTrackId) {
    ids.push(nextTrackId);
  }
  if (ids.length > PLAY_HISTORY_LIMIT) {
    ids = ids.slice(ids.length - PLAY_HISTORY_LIMIT);
  }
  return { ids, index: ids.length - 1 };
}

function historyFields(
  contextKey: string,
  history: PlayHistorySnapshot,
): PlayerHistoryFields {
  return {
    playHistory: history.ids,
    playHistoryIndex: history.index,
    playHistoryContextKey: contextKey,
  };
}

function emptyHistoryFields(contextKey: string): PlayerHistoryFields {
  return { playHistory: [], playHistoryIndex: -1, playHistoryContextKey: contextKey };
}

function loadInitialQuality(): AudioQuality {
  const saved = loadJson<string>(QUALITY_STORAGE_KEY, 'high');
  return saved === 'low' || saved === 'standard' || saved === 'high' || saved === 'super'
    ? saved
    : 'high';
}

function loadInitialBackdropStyle(): StageBackdropStyle {
  const saved = loadJson<string>(BACKDROP_STORAGE_KEY, 'ambient');
  return isStageBackdrop(saved) ? saved : 'ambient';
}

function loadInitialPlayerTheme(): StagePlayerTheme {
  const saved = loadJson<string>(PLAYER_THEME_STORAGE_KEY, 'classic');
  return saved === 'walnut' ? 'walnut' : 'classic';
}

function loadInitialEffects(): AudioEffectsConfig {
  const saved = loadJson<Partial<AudioEffectsConfig> | null>(EFFECTS_STORAGE_KEY, null);
  return saved ? sanitizeAudioEffects(saved) : { ...DEFAULT_AUDIO_EFFECTS, eqBands: [0, 0, 0, 0, 0] };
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
  playHistory: string[];
  playHistoryIndex: number;
  playHistoryContextKey: string;
  quality: AudioQuality;
  stageBackdropStyle: StageBackdropStyle;
  stagePlayerTheme: StagePlayerTheme;
  audioEffects: AudioEffectsConfig;
  lyricsOpen: boolean;
  vinylMode: boolean;
  showLyricTranslation: boolean;
  lyricOffsetSec: number;
  sleepTimerMode: SleepTimerMode;
  sleepTimerEndAt: number | null;
  statusMessage: string | null;
  playCardInPlace: (card: AlbumCard, trackIndex?: number, opts?: PlayCardOptions) => void;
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
  setStagePlayerTheme: (theme: StagePlayerTheme) => void;
  updateAudioEffects: (patch: Partial<AudioEffectsConfig>) => void;
  setEqPreset: (preset: EqPresetId) => void;
  setEqBand: (index: number, db: number) => void;
  setLyricsOpen: (v: boolean) => void;
  toggleVinylMode: () => void;
  toggleLyricTranslation: () => void;
  adjustLyricOffset: (deltaSec: number) => void;
  resetLyricOffset: () => void;
  setSleepTimer: (mode: SleepTimerMode, minutes?: number) => void;
  clearSleepTimer: () => void;
  setStatusMessage: (msg: string | null) => void;
}

const initialLyricPrefs = loadInitialLyricPrefs();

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
  playHistory: [],
  playHistoryIndex: -1,
  playHistoryContextKey: '',
  quality: loadInitialQuality(),
  stageBackdropStyle: loadInitialBackdropStyle(),
  stagePlayerTheme: loadInitialPlayerTheme(),
  audioEffects: loadInitialEffects(),
  lyricsOpen: false,
  vinylMode: true,
  showLyricTranslation: initialLyricPrefs.showLyricTranslation,
  lyricOffsetSec: initialLyricPrefs.lyricOffsetSec,
  sleepTimerMode: 'off',
  sleepTimerEndAt: null,
  statusMessage: null,

  playCardInPlace: (card, trackIndex = 0, opts) =>
    set((state) => {
      if (!card.tracks || card.tracks.length === 0) {
        return {
          statusMessage: '当前卡片暂无可播放曲目',
          lyricsOpen: false,
        };
      }

      const safeIndex = clampTrackIndex(trackIndex, card.tracks.length);
      const track = card.tracks[safeIndex];
      const source: PlaybackSource =
        opts?.source ?? (card.kind === 'playlist' ? 'playlist' : 'album');
      const previousContextKey = buildHistoryContextKey(state.queue, state.playMode);
      const nextContextKey = buildHistoryContextKey(card.tracks, state.playMode);
      const contextChanged = nextContextKey !== previousContextKey;
      const baseHistory = contextChanged
        ? { ids: [], index: -1 }
        : readHistory(state, previousContextKey);
      const nextHistory = recordHistoryPlay(
        baseHistory,
        state.currentTrack?.id,
        track.id,
        card.tracks,
        !contextChanged,
      );
      return {
        currentTrack: track,
        currentCardId: card.id,
        playbackSource: source,
        queue: [...card.tracks],
        queueIndex: safeIndex,
        isPlaying: true,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        lyricsOpen: Boolean(opts?.openStage),
        statusMessage: null,
        ...historyFields(nextContextKey, nextHistory),
      };
    }),

  playTrack: (track, queue, cardId, source) =>
    set((state) => {
      const provided = queue && queue.length > 0 ? [...queue] : [track];
      const existingIdx = provided.findIndex((item) => item.id === track.id);
      const nextQueue = existingIdx >= 0 ? provided : [track, ...provided];
      const queueIndex = existingIdx >= 0 ? existingIdx : 0;
      const previousContextKey = buildHistoryContextKey(state.queue, state.playMode);
      const nextContextKey = buildHistoryContextKey(nextQueue, state.playMode);
      const contextChanged = nextContextKey !== previousContextKey;
      const baseHistory = contextChanged
        ? { ids: [], index: -1 }
        : readHistory(state, previousContextKey);
      const nextHistory = recordHistoryPlay(
        baseHistory,
        state.currentTrack?.id,
        track.id,
        nextQueue,
        !contextChanged,
      );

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
        ...historyFields(nextContextKey, nextHistory),
      };
    }),

  replaceQueuePreservingCurrent: (tracks, source, cardId) =>
    set((state) => {
      if (!tracks || tracks.length === 0) return state;
      const cur = state.currentTrack;
      const previousContextKey = buildHistoryContextKey(state.queue, state.playMode);
      if (!cur) {
        const nextQueue = [...tracks];
        const nextContextKey = buildHistoryContextKey(nextQueue, state.playMode);
        return {
          queue: nextQueue,
          queueIndex: 0,
          playbackSource: source,
          ...emptyHistoryFields(nextContextKey),
        };
      }
      const matchIdx = tracks.findIndex((t) => t.id === cur.id);
      const nextQueue = matchIdx >= 0 ? [...tracks] : [cur, ...tracks];
      const nextIndex = matchIdx >= 0 ? matchIdx : 0;
      const nextContextKey = buildHistoryContextKey(nextQueue, state.playMode);
      const contextChanged = nextContextKey !== previousContextKey;
      const preservedHistory = contextChanged
        ? emptyHistoryFields(nextContextKey)
        : historyFields(nextContextKey, readHistory(state, previousContextKey));
      return {
        queue: nextQueue,
        queueIndex: nextIndex,
        playbackSource: source,
        currentCardId: cardId !== undefined ? cardId : state.currentCardId,
        ...preservedHistory,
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

      const contextKey = buildHistoryContextKey(state.queue, state.playMode);
      const history = readHistory(state, contextKey);
      let nextIndex: number;
      if (state.playMode === 'shuffle' && state.queue.length > 1) {
        const current = state.queueIndex;
        const hasValidCurrent =
          Number.isInteger(current) && current >= 0 && current < state.queue.length;
        if (hasValidCurrent) {
          const candidateCount = state.queue.length - 1;
          const rawOffset = Math.floor(Math.random() * candidateCount);
          const offset = Math.min(candidateCount - 1, Math.max(0, rawOffset));
          nextIndex = offset >= current ? offset + 1 : offset;
        } else {
          const rawIndex = Math.floor(Math.random() * state.queue.length);
          nextIndex = Math.min(state.queue.length - 1, Math.max(0, rawIndex));
        }
      } else {
        nextIndex = (state.queueIndex + 1) % state.queue.length;
      }

      const track = state.queue[nextIndex];
      const previousTrackId = state.currentTrack?.id ?? state.queue[state.queueIndex]?.id;
      const nextHistory = recordHistoryPlay(
        history,
        previousTrackId,
        track.id,
        state.queue,
      );
      return {
        queueIndex: nextIndex,
        currentTrack: track,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        isPlaying: true,
        statusMessage: null,
        ...historyFields(contextKey, nextHistory),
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

      const contextKey = buildHistoryContextKey(state.queue, state.playMode);
      const history = readHistory(state, contextKey);
      if (state.playMode === 'shuffle') {
        let targetIndex = -1;
        let targetHistoryIndex = -1;
        for (let i = history.index - 1; i >= 0; i -= 1) {
          const candidateIndex = state.queue.findIndex((item) => item.id === history.ids[i]);
          if (candidateIndex >= 0) {
            targetIndex = candidateIndex;
            targetHistoryIndex = i;
            break;
          }
        }
        if (targetIndex < 0) {
          return {
            ...historyFields(contextKey, history),
            currentTime: 0,
            isPlaying: true,
            statusMessage: null,
          };
        }
        const trimmedIds = history.ids.slice(0, targetHistoryIndex + 1);
        const track = state.queue[targetIndex];
        return {
          queueIndex: targetIndex,
          currentTrack: track,
          currentTime: 0,
          duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
          isPlaying: true,
          statusMessage: null,
          ...historyFields(contextKey, {
            ids: trimmedIds,
            index: trimmedIds.length - 1,
          }),
        };
      }

      const prevIndex =
        state.queueIndex >= 0
          ? (state.queueIndex - 1 + state.queue.length) % state.queue.length
          : 0;
      const track = state.queue[prevIndex];
      const previousTrackId = state.currentTrack?.id ?? state.queue[state.queueIndex]?.id;
      const nextHistory = recordHistoryPlay(
        history,
        previousTrackId,
        track.id,
        state.queue,
      );
      return {
        queueIndex: prevIndex,
        currentTrack: track,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        isPlaying: true,
        statusMessage: null,
        ...historyFields(contextKey, nextHistory),
      };
    }),

  cyclePlayMode: () =>
    set((state) => {
      const idx = PLAY_MODE_ORDER.indexOf(state.playMode);
      const playMode = PLAY_MODE_ORDER[(idx + 1) % PLAY_MODE_ORDER.length];
      return {
        playMode,
        ...emptyHistoryFields(buildHistoryContextKey(state.queue, playMode)),
      };
    }),

  setQuality: (quality) => {
    saveJson(QUALITY_STORAGE_KEY, quality);
    set({ quality });
  },
  setStageBackdropStyle: (stageBackdropStyle) => {
    saveJson(BACKDROP_STORAGE_KEY, stageBackdropStyle);
    set({ stageBackdropStyle });
  },
  toggleStageBackdropStyle: () =>
    set((state) => {
      const index = stageBackdrops.findIndex(item => item.id === state.stageBackdropStyle);
      const next = stageBackdrops[(index + 1) % stageBackdrops.length].id;
      saveJson(BACKDROP_STORAGE_KEY, next);
      return { stageBackdropStyle: next };
    }),
  setStagePlayerTheme: (stagePlayerTheme) => {
    saveJson(PLAYER_THEME_STORAGE_KEY, stagePlayerTheme);
    set({ stagePlayerTheme });
  },
  updateAudioEffects: (patch) =>
    set((state) => {
      const next = sanitizeAudioEffects({
        ...state.audioEffects,
        ...patch,
        eqBands: patch.eqBands ?? state.audioEffects.eqBands,
        crossfadeSec:
          patch.crossfadeSec !== undefined
            ? clampCrossfadeSec(patch.crossfadeSec)
            : state.audioEffects.crossfadeSec,
      });
      saveJson(EFFECTS_STORAGE_KEY, next);
      return { audioEffects: next };
    }),
  setEqPreset: (preset) =>
    set((state) => {
      const eqBands = getEqPresetBands(preset);
      const next: AudioEffectsConfig = {
        ...state.audioEffects,
        eqEnabled: preset !== 'off',
        eqPreset: preset,
        eqBands,
      };
      saveJson(EFFECTS_STORAGE_KEY, next);
      return { audioEffects: next };
    }),
  setEqBand: (index, db) =>
    set((state) => {
      const nextBands = [...state.audioEffects.eqBands] as [
        number,
        number,
        number,
        number,
        number,
      ];
      if (index >= 0 && index < 5) {
        nextBands[index] = clampEqBandDb(db);
      }
      const next: AudioEffectsConfig = {
        ...state.audioEffects,
        eqEnabled: true,
        eqPreset: 'custom',
        eqBands: nextBands,
      };
      saveJson(EFFECTS_STORAGE_KEY, next);
      return { audioEffects: next };
    }),
  setLyricsOpen: (lyricsOpen) => set({ lyricsOpen }),
  toggleVinylMode: () => set((state) => ({ vinylMode: !state.vinylMode })),
  toggleLyricTranslation: () =>
    set((state) => {
      const showLyricTranslation = !state.showLyricTranslation;
      saveJson(LYRIC_PREFS_STORAGE_KEY, {
        showLyricTranslation,
        lyricOffsetSec: state.lyricOffsetSec,
      });
      return { showLyricTranslation };
    }),
  adjustLyricOffset: (deltaSec) =>
    set((state) => {
      const lyricOffsetSec = clampLyricOffset(state.lyricOffsetSec + deltaSec);
      saveJson(LYRIC_PREFS_STORAGE_KEY, {
        showLyricTranslation: state.showLyricTranslation,
        lyricOffsetSec,
      });
      return { lyricOffsetSec };
    }),
  resetLyricOffset: () =>
    set((state) => {
      saveJson(LYRIC_PREFS_STORAGE_KEY, {
        showLyricTranslation: state.showLyricTranslation,
        lyricOffsetSec: 0,
      });
      return { lyricOffsetSec: 0 };
    }),
  setSleepTimer: (mode, minutes) => {
    if (mode === 'off') {
      set({ sleepTimerMode: 'off', sleepTimerEndAt: null });
      return;
    }
    if (mode === 'end-of-album') {
      set({ sleepTimerMode: 'end-of-album', sleepTimerEndAt: null });
      return;
    }
    const safeMins = Math.max(1, Math.min(240, Math.round(minutes ?? 30)));
    set({
      sleepTimerMode: 'duration',
      sleepTimerEndAt: Date.now() + safeMins * 60_000,
    });
  },
  clearSleepTimer: () => set({ sleepTimerMode: 'off', sleepTimerEndAt: null }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),
}));
