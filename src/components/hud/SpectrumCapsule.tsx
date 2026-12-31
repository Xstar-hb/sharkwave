import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import { usePrefersReducedMotion } from '../../lib/motionPreference';
import { buildTopHudTabTint } from '../../lib/topHudAccent';

interface Props {
  trackId?: string;
  color: string;
  playing: boolean;
  visible: boolean;
}

// Keep the resting waveform when playback is paused or metering is unavailable.
const idle = [3, 5, 9, 6, 13, 19, 11, 6, 10, 16, 12, 6, 9, 5, 3, 2];

export const SpectrumCapsule = memo(function SpectrumCapsule({
  trackId, color, playing, visible,
}: Props) {
  const reduced = usePrefersReducedMotion();
  const bars = useRef<HTMLSpanElement>(null);
  const [foreground, setForeground] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setForeground(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  useEffect(() => {
    const strip = bars.current;
    if (!strip || reduced || !visible || !foreground || !trackId || !playing) return;
    const nodes = Array.from(strip.children) as HTMLElement[];
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const { bands } = await audioEngine.readSpectrum(true);
        if (stopped) return;
        nodes.forEach((node, i) => {
          const strength = Math.min(1, Math.max(0, (bands?.[i] ?? 0) / 100));
          node.style.transform = bands ? 'scaleY(' + (0.09 + strength * 0.91) + ')' : '';
        });
      } catch {
        // An older bridge may not support metering. Playback stays independent.
        return;
      }
      if (!stopped) timer = setTimeout(tick, 42);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      nodes.forEach(node => { node.style.transform = ''; });
    };
  }, [playing, visible, trackId, foreground, reduced]);

  return (
    <div className="spectrum-capsule bottom-hud-index" aria-hidden="true"
      data-testid="spectrum-capsule" data-live={playing && visible && foreground && !reduced}
      style={{ '--wave-rgb': buildTopHudTabTint(color, 'albums').rgb } as CSSProperties}>
      <span className="spectrum-strip" ref={bars}>
        {idle.map((h, i) => <i key={i} style={{ '--rest': h / 24 } as CSSProperties} />)}
      </span>
    </div>
  );
});
