import { memo, useEffect, useRef, type CSSProperties } from 'react';
import { watchSpectrum } from '../../audio/spectrumMeter';
import { useForeground } from '../../lib/useMusicGlow';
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
  const foreground = useForeground();
  useEffect(() => {
    const strip = bars.current;
    if (!strip || reduced || !visible || !foreground || !trackId || !playing) return;
    const nodes = Array.from(strip.children) as HTMLElement[];
    const stop = watchSpectrum(bands => {
      nodes.forEach((node, i) => {
        const strength = Math.min(1, Math.max(0, (bands?.[i] ?? 0) / 100));
        node.style.transform = bands ? 'scaleY(' + (0.09 + strength * 0.91) + ')' : '';
      });
    });
    return () => {
      stop();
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
