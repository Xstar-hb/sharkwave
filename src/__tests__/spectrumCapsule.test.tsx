import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { audioEngine } from '../audio/audioEngine';
import { SpectrumCapsule } from '../components/hud/SpectrumCapsule';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('shows only decorative bars and stops sampling on pause', async () => {
  vi.useFakeTimers();
  const read = vi.spyOn(audioEngine, 'readSpectrum').mockResolvedValue({
    bands: Array(16).fill(100), sampleRate: 44100,
  });
  const props = { color: '#eabe3d', trackId: 'local:1', playing: true, visible: true };
  const { rerender } = render(<SpectrumCapsule {...props} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(45); });
  const button = screen.getByTestId('spectrum-capsule');
  expect(button).toHaveAttribute('aria-hidden', 'true');
  expect(button.closest('button')).toBeNull();
  expect(button.textContent).toBe('');
  expect(button.querySelectorAll('i')).toHaveLength(16);
  expect(button.querySelector('i')?.style.transform).toBe('scaleY(1)');
  rerender(<SpectrumCapsule {...props} playing={false} />);
  const count = read.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(read).toHaveBeenCalledTimes(count);
  expect(button.querySelector('i')?.style.transform).toBe('');
  expect(button.textContent).toBe('');
});

it('discards a late response after the capsule is obscured', async () => {
  let finish!: (value: { bands: number[] }) => void;
  vi.spyOn(audioEngine, 'readSpectrum').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const props = { color: '#445566', trackId: 'a', playing: true };
  const { rerender } = render(<SpectrumCapsule {...props} visible />);
  rerender(<SpectrumCapsule {...props} visible={false} />);
  await act(async () => { finish({ bands: Array(16).fill(99) }); });
  expect(screen.getByTestId('spectrum-capsule').querySelector('i')?.style.transform).toBe('');
});
