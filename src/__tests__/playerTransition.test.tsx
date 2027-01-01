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
      finish: vi.fn(),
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
    tick(1200);
    expect(animations.some(animation => animation.currentTime === 50)).toBe(true);
    for (let t = 1216; t < 1900; t += 16) tick(t);
    expect(frames.size).toBe(0);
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

    const reverse = render(<Stage close={close} />);
    tick(5000);
    tick(5030);
    fireEvent.click(screen.getByText('Back'));
    tick(5046);
    tick(5062);
    expect(close).toHaveBeenCalledTimes(2);
    reverse.unmount();
    const interrupted = render(<Stage close={close} />);
    expect(frames.size).toBe(1);
    interrupted.unmount();
    expect(frames.size).toBe(0);
    expect(animations.every(effect => vi.mocked(effect.cancel).mock.calls.length === 1)).toBe(true);
  } finally {
    if (previous) HTMLElement.prototype.animate = previous;
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    rect.mockRestore();
    vi.unstubAllGlobals();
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
