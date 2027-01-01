import { useEffect, useRef, useState } from 'react';
import { watchSpectrum } from '../audio/spectrumMeter';
import { MusicEnvelope } from './musicEnvelope';
import { usePrefersReducedMotion } from './motionPreference';

export function useForeground() {
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  return visible;
}

// Only animate the existing light layer. Leave the artwork, lyrics and clock untouched.
export function useMusicGlow(playing: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const foreground = useForeground();
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    const layer = ref.current;
    if (!layer || !playing || !foreground || reduced) return;
    const envelope = new MusicEnvelope();
    let last = performance.now();
    const stop = watchSpectrum(bands => {
      const now = performance.now();
      envelope.sample(bands);
      envelope.advance(Math.max(0.036, (now - last) / 1000));
      last = now;
      layer.style.transform = bands ? 'scale(' + (1 + 0.12 * envelope.bass) + ')' : '';
      layer.style.opacity = bands ? String(0.82 + 0.18 * envelope.treble) : '';
    });
    return () => {
      stop();
      layer.style.transform = '';
      layer.style.opacity = '';
    };
  }, [playing, foreground, reduced]);
  return ref;
}
