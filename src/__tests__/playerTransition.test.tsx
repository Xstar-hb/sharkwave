import { fireEvent, render, screen } from '@testing-library/react';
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

it('keeps the sleeve and backdrop together after an idle gap, then cancels the next frame on unmount', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.set(++id, fn); return id; });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
  const tick = (ms: number) => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(fn => fn(ms));
  };
  const animations: Animation[] = [];
  const previous = HTMLElement.prototype.animate;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 200));
  HTMLElement.prototype.animate = function (_keys, options) {
    const { duration, delay } = options as KeyframeAnimationOptions;
    const effect = {
      currentTime: 0, playState: 'running',
      pause(this: { playState: string }) { this.playState = 'paused'; },
      play(this: { playState: string }) { this.playState = 'finished'; },
      cancel: vi.fn(),
      effect: { getComputedTiming: () => ({ endTime: Number(duration) + Number(delay) }) },
    } as unknown as Animation;
    animations.push(effect);
    return effect;
  };
  try {
    const close = vi.fn();
    const page = render(<Stage close={close} />);
    tick(0);
    tick(16);
    const firstExit = animations.length;
    fireEvent.click(screen.getByText('Back'));
    tick(3100);
    tick(4210);
    const exit = animations.slice(firstExit);
    expect(exit.length).toBeGreaterThanOrEqual(3);
    expect(exit.every(effect => effect.playState === 'paused')).toBe(true);
    expect(exit[0].currentTime).toBeGreaterThan(0);
    expect(exit[0].currentTime as number).toBeLessThanOrEqual(50);
    expect(new Set(exit.map(effect => effect.currentTime)).size).toBe(1);
    fireEvent.click(screen.getByText('Back'));
    expect(close).not.toHaveBeenCalled();
    for (let t = 4226; t < 4800; t += 16) tick(t);
    expect(close).toHaveBeenCalledTimes(1);
    page.unmount();
    expect(frames.size).toBe(0);
    expect(animations.every(effect => vi.mocked(effect.cancel).mock.calls.length === 1)).toBe(true);
  } finally {
    if (previous) HTMLElement.prototype.animate = previous;
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    rect.mockRestore();
    vi.unstubAllGlobals();
  }
});
