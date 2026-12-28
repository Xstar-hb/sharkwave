import { create } from 'zustand';
import type { AlbumCard, AudioQuality, PlayMode, Track } from '../types/music';

const PLAY_MODE_ORDER: PlayMode[] = ['sequence', 'loop-one', 'shuffle'];

function clampTrackIndex(index: number, count: number): number {
  if (!Number.isFinite(index) || count <= 0) {
    return 0;
  }
  return Math.min(Math.max(0, Math.floor(index)), count - 1);
}

export interface PlayerState {
  currentTrack: Track | null;
  currentCardId: string | null;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playMode: PlayMode;
  quality: AudioQuality;
  lyricsOpen: boolean;
  vinylMode: boolean;
  statusMessage: string | null;
  playCardInPlace: (card: AlbumCard, trackIndex?: number) => void;
  playTrack: (track: Track, queue?: Track[], cardId?: string | null) => void;
  togglePlay: () => void;
  setIsPlaying: (v: boolean) => void;
  setProgress: (currentTime: number, duration: number) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  cyclePlayMode: () => void;
  setQuality: (q: AudioQuality) => void;
  setLyricsOpen: (v: boolean) => void;
  toggleVinylMode: () => void;
  setStatusMessage: (msg: string | null) => void;
}

export const usePlayerStore = create<PlayerState>((set) => ({
  currentTrack: null,
  currentCardId: null,
  queue: [],
  queueIndex: -1,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  playMode: 'sequence',
  quality: 'high',
  lyricsOpen: false,
  vinylMode: true,
  statusMessage: null,

  playCardInPlace: (card, trackIndex = 0) =>
    set(() => {
      if (!card.tracks || card.tracks.length === 0) {
        return {
          statusMessage: '当前卡片暂无可播放曲目',
          lyricsOpen: false,
        };
      }

      const safeIndex = clampTrackIndex(trackIndex, card.tracks.length);
      const track = card.tracks[safeIndex];
      return {
        currentTrack: track,
        currentCardId: card.id,
        queue: [...card.tracks],
        queueIndex: safeIndex,
        isPlaying: true,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        lyricsOpen: false,
        statusMessage: null,
      };
    }),

  playTrack: (track, queue, cardId) =>
    set((state) => {
      const provided = queue && queue.length > 0 ? [...queue] : [track];
      const existingIdx = provided.findIndex((item) => item.id === track.id);
      const nextQueue = existingIdx >= 0 ? provided : [track, ...provided];
      const queueIndex = existingIdx >= 0 ? existingIdx : 0;

      return {
        currentTrack: track,
        currentCardId: cardId !== undefined ? cardId : state.currentCardId,
        queue: nextQueue,
        queueIndex,
        isPlaying: true,
        currentTime: 0,
        duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
        statusMessage: null,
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

  setQuality: (quality) => set({ quality }),
  setLyricsOpen: (lyricsOpen) => set({ lyricsOpen }),
  toggleVinylMode: () => set((state) => ({ vinylMode: !state.vinylMode })),
  setStatusMessage: (statusMessage) => set({ statusMessage }),
}));
