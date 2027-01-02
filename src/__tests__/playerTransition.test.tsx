import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { usePlayerTransition } from '../components/lyrics/usePlayerTransition';

function Stage({ close }: { close: () => void }) {
  const { stageRef, dismiss } = usePlayerTransition(true);
  return <section ref={stageRef}>
    <div data-backdrop-style="ripple" />
    <div data-vinyl-mode="false" />
    <button onClick={() => dismiss(close)}>Back</button>
  </section>;
}

it('uses compositor-only WAAPI animations without JS rAF seeking and closes cleanly via timeout fallback', () => {
  vi.useFakeTimers();
  const recorded: { frames: Keyframe[]; options: KeyframeAnimationOptions }[] = [];
  const animations: Animation[] = [];
  const previous = HTMLElement.prototype.animate;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 200));
  HTMLElement.prototype.animate = function (keys, options) {
    recorded.push({ frames: keys as Keyframe[], options: options as KeyframeAnimationOptions });
    const { duration, delay } = options as KeyframeAnimationOptions;
    const effect = {
      playState: 'running',
      finished: new Promise(() => {}),
      cancel: vi.fn(),
      effect: { getComputedTiming: () => ({ endTime: Number(duration) + Number(delay) }) },
    } as unknown as Animation;
    animations.push(effect);
    return effect;
  };
  try {
    const close = vi.fn();
    const page = render(<Stage close={close} />);
    expect(recorded.length).toBeGreaterThanOrEqual(2);
    // Never animate backgroundColor on the full-screen stage (causes Android WebView repaints/flashes)
    for (const call of recorded) {
      for (const frame of call.frames) {
        expect(frame).not.toHaveProperty('backgroundColor');
      }
    }

    fireEvent.click(screen.getByText('Back'));
    // Re-entrant dismiss call is ignored
    fireEvent.click(screen.getByText('Back'));
    expect(close).not.toHaveBeenCalled();

    // Even if WebView never resolves animation.finished, the safety timeout closes cleanly
    vi.advanceTimersByTime(1000);
    expect(close).toHaveBeenCalledTimes(1);

    page.unmount();
    expect(animations.every(effect => vi.mocked(effect.cancel).mock.calls.length >= 1)).toBe(true);
  } finally {
    vi.useRealTimers();
    if (previous) HTMLElement.prototype.animate = previous;
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    rect.mockRestore();
  }
});

function Wall() {
  const [open, setOpen] = useState(false);
  const { stageRef, capture } = usePlayerTransition(open, 'detail');
  return <div onClickCapture={capture}>
    <div className="album-wall-row-left">
      <button onClick={() => setOpen(true)}><img src="/thumb.jpg" alt="Tile" /></button>
    </div>
    {open && <section ref={stageRef}>
      <div data-album-sleeve="" data-testid="moving-art"><img src="/pending.jpg" alt="" /></div>
    </section>}
  </div>;
}

it('keeps the painted wall thumbnail behind a pending larger cover', () => {
  render(<Wall />);
  const tile = screen.getByAltText('Tile');
  Object.defineProperty(tile, 'naturalWidth', { value: 220 });
  fireEvent.click(tile);
  expect(screen.getByTestId('moving-art').style.backgroundImage).toContain('thumb.jpg');
});
