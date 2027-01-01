import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { audioEngine } from '../audio/audioEngine';
import { AmbientBackdrop } from '../components/stage/AmbientBackdrop';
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

it('shares one spectrum read between the shelf and capsule and stops when hidden', async () => {
  vi.useFakeTimers();
  const read = vi.spyOn(audioEngine, 'readSpectrum').mockResolvedValue({ bands: Array(16).fill(90) });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  render(<>
    <AmbientBackdrop dominantColor="#cdb654" isPlaying />
    <SpectrumCapsule color="#cdb654" trackId="local:1" playing visible />
  </>);
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
  expect(read).toHaveBeenCalledTimes(1);
  const light = screen.getByTestId('ambient-spotlight-layer-0').parentElement!;
  expect(light.style.transform).toMatch(/^scale\(1\./);
  expect(screen.getByTestId('spectrum-capsule').querySelector('i')?.style.transform).toContain('scaleY');
  hidden.mockReturnValue(true);
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(read).toHaveBeenCalledTimes(1);
  expect(light.style.transform).toBe('');
});
