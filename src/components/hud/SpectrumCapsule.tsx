import { SlidersHorizontal } from 'lucide-react';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import { usePrefersReducedMotion } from '../../lib/motionPreference';
import { buildTopHudTabTint } from '../../lib/topHudAccent';

interface Props {
  trackId?: string;
  color: string;
  playing: boolean;
  visible: boolean;
  onOpen: () => void;
}

// The stationary outline identifies the control when PCM isn't available.
const idle = [3, 5, 9, 6, 13, 19, 11, 6, 10, 16, 12, 6, 9, 5, 3, 2];

export const SpectrumCapsule = memo(function SpectrumCapsule({
  trackId, color, playing, visible, onOpen,
}: Props) {
  const reduced = usePrefersReducedMotion();
  const bars = useRef<HTMLSpanElement>(null);
  const [rate, setRate] = useState(0);
  const [foreground, setForeground] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setForeground(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  useEffect(() => {
    setRate(0);
    const strip = bars.current;
    if (!strip || !visible || !foreground || !trackId || !playing) return;
    const nodes = Array.from(strip.children) as HTMLElement[];
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let lastRate = 0;
    const tick = async () => {
      try {
        const frame = await audioEngine.readSpectrum(!reduced);
        if (stopped) return;
        if (frame.sampleRate && frame.sampleRate !== lastRate) {
          lastRate = frame.sampleRate;
          setRate(lastRate);
        }
        if (!reduced) {
          const levels = frame.bands;
          nodes.forEach((node, i) => {
            const strength = Math.min(1, Math.max(0, (levels?.[i] ?? 0) / 100));
            node.style.transform = levels ? 'scaleY(' + (0.09 + strength * 0.91) + ')' : '';
          });
        }
      } catch {
        // An older bridge may not support metering. Playback stays independent.
        return;
      }
      if (!stopped && !reduced) timer = setTimeout(tick, 42);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      nodes.forEach(node => { node.style.transform = ''; });
    };
  }, [playing, visible, trackId, foreground, reduced]);

  const label = rate > 0 ? Number((rate / 1000).toFixed(1)) + ' kHz' : '音效';
  return (
    <button type="button" className="spectrum-capsule bottom-hud-index"
      data-testid="spectrum-capsule" data-live={playing && visible && foreground}
      style={{ '--wave-rgb': buildTopHudTabTint(color, 'albums').rgb } as CSSProperties}
      aria-label={rate ? '打开音效设置，采样率 ' + label : '打开音效设置'}
      onClick={onOpen}>
      <span className="spectrum-strip" ref={bars} aria-hidden="true">
        {idle.map((h, i) => <i key={i} style={{ '--rest': h / 24 } as CSSProperties} />)}
      </span>
      <span className="spectrum-label">{label}</span>
      <SlidersHorizontal aria-hidden="true" size={15} strokeWidth={1.8} />
    </button>
  );
});
