import { act, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useListEntrance } from '../lib/useListEntrance';
import { resetQueueRevealForTests } from '../lib/queueReveal';
import * as preference from '../lib/motionPreference';

function TestList() {
  const ref = useListEntrance('test-list');
  return <ul ref={ref}>{Array.from({ length: 30 }, (_, i) => <li key={i}>{i}</li>)}</ul>;
}

describe('list entrance', () => {
  it('only animates the first nine once, cancels on exit and respects reduced motion', async () => {
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
    const reduced = vi.spyOn(preference, 'usePrefersReducedMotion').mockReturnValue(false);
    try {
      resetQueueRevealForTests();
      const first = render(<StrictMode><TestList /></StrictMode>);
      await act(async () => {});
      expect(animate).toHaveBeenCalledTimes(9);
      first.unmount();
      expect(cancel).toHaveBeenCalledTimes(9);
      const second = render(<TestList />);
      await act(async () => {});
      second.unmount();
      expect(animate).toHaveBeenCalledTimes(9);
      resetQueueRevealForTests();
      reduced.mockReturnValue(true);
      const third = render(<TestList />);
      await act(async () => {});
      third.unmount();
      expect(animate).toHaveBeenCalledTimes(9);
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'animate', original);
      else Reflect.deleteProperty(Element.prototype, 'animate');
      reduced.mockRestore();
      resetQueueRevealForTests();
    }
  });
});
