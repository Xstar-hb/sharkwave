import { audioEngine } from './audioEngine';

type Listener = (bands?: number[]) => void;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

// One request per sample even when the shelf light and capsule are both visible.
// Discard replies from an earlier playback session, including rapid pause/resume.
async function poll(session: number) {
  let bands: number[] | undefined;
  try {
    bands = (await audioEngine.readSpectrum(true)).bands;
  } catch {
    // A temporarily unavailable native meter should not interrupt playback.
  }
  if (session !== generation) return;
  for (const listener of listeners) listener(bands);
  if (session === generation) timer = setTimeout(poll, bands ? 36 : 350, session);
}

export function watchSpectrum(listener: Listener) {
  listeners.add(listener);
  if (listeners.size === 1) void poll(++generation);
  return () => {
    if (listeners.delete(listener) && listeners.size === 0) {
      generation++;
      clearTimeout(timer);
    }
  };
}
