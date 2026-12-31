import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { audioEngine } from '../audio/audioEngine';
import { SpectrumCapsule } from '../components/hud/SpectrumCapsule';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('shows measured data, opens settings and stops sampling on pause', async () => {
  vi.useFakeTimers();
  const read = vi.spyOn(audioEngine, 'readSpectrum').mockResolvedValue({
    bands: Array(16).fill(100), sampleRate: 44100,
  });
  const props = { color: '#eabe3d', trackId: 'local:1', playing: true, visible: true, onOpen: vi.fn() };
  const { rerender } = render(<SpectrumCapsule {...props} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(45); });
  const button = screen.getByTestId('spectrum-capsule');
  expect(button).toHaveTextContent('44.1 kHz');
  expect(button.querySelectorAll('i')).toHaveLength(16);
  expect(button.querySelector('i')?.style.transform).toBe('scaleY(1)');
  fireEvent.click(button);
  expect(props.onOpen).toHaveBeenCalledOnce();
  rerender(<SpectrumCapsule {...props} playing={false} />);
  const count = read.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(read).toHaveBeenCalledTimes(count);
  expect(button.querySelector('i')?.style.transform).toBe('');
  expect(button).toHaveTextContent('音效');
});

it('discards a late response after the capsule is obscured', async () => {
  let finish!: (value: { sampleRate: number }) => void;
  vi.spyOn(audioEngine, 'readSpectrum').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const props = { color: '#445566', trackId: 'a', playing: true, onOpen: vi.fn() };
  const { rerender } = render(<SpectrumCapsule {...props} visible />);
  rerender(<SpectrumCapsule {...props} visible={false} />);
  await act(async () => { finish({ sampleRate: 48000 }); });
  expect(screen.getByTestId('spectrum-capsule')).toHaveTextContent('音效');
});
