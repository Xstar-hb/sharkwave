import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueueDrawer } from '../components/drawers/QueueDrawer';
import { markMotionDegraded, resetMotionDegradeForTests } from '../lib/motionDegrade';
import {
  QUEUE_REVEAL_DURATION_MS,
  QUEUE_REVEAL_VIEW_ID,
  getQueueRevealTotalDurationMs,
  hasPlayedQueueReveal,
  resetQueueRevealForTests,
} from '../lib/queueReveal';
import type { AlbumCard, Track } from '../types/music';

const originalMatchMedia = window.matchMedia;

function installControllableMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: (_event: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_event: string, listener: () => void) => {
      listeners.delete(listener);
    },
    addListener: (listener: () => void) => {
      listeners.add(listener);
    },
    removeListener: (listener: () => void) => {
      listeners.delete(listener);
    },
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: () => query,
  });
  return {
    setMatches(next: boolean) {
      matches = next;
      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
  };
}

const tracks: Track[] = Array.from({ length: 12 }, (_, index) => ({
  id: `reveal-track-${index}`,
  title: `队列曲目 ${index + 1}`,
  artist: '队列歌手',
  album: '队列专辑',
  artwork: '',
  duration: 180 + index,
  platform: 'netease',
}));

const baseCard: AlbumCard = {
  id: 'reveal-card-base',
  title: '待播歌单',
  subtitle: '12 首',
  artwork: '',
  dominantColor: '#0E78A8',
  colorBucket: 'ocean',
  platform: 'netease',
  kind: 'playlist',
  tracks,
};

function makeQueueProps(
  overrides: Partial<ComponentProps<typeof QueueDrawer>> = {},
): ComponentProps<typeof QueueDrawer> {
  return {
    open: true,
    card: baseCard,
    queue: tracks,
    currentTrack: tracks[0],
    isPlaying: false,
    onClose: vi.fn(),
    onSelectTrack: vi.fn(),
    onResyncedPlaylist: vi.fn(),
    onStatusMessage: vi.fn(),
    ...overrides,
  };
}

describe('QueueDrawer one-shot first-screen reveal', () => {
  beforeEach(() => {
    resetQueueRevealForTests();
    resetMotionDegradeForTests();
  });

  afterEach(() => {
    cleanup();
    resetQueueRevealForTests();
    resetMotionDegradeForTests();
    if (originalMatchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    } else {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: undefined,
      });
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reveals first-screen rows with staggered shortened delays and stays interactive', () => {
    const props = makeQueueProps();
    render(<QueueDrawer {...props} />);

    for (let index = 0; index <= 8; index += 1) {
      const row = screen.getByTestId(`queue-row-${index}`);
      expect(row).toHaveClass('queue-row-reveal');
      expect(row).toHaveAttribute('data-queue-reveal', 'active');
      expect(row.style.getPropertyValue('--queue-row-delay')).toBe(
        `${32 + 46 * index}ms`,
      );
      expect(row.style.getPropertyValue('--queue-row-duration')).toBe(
        `${QUEUE_REVEAL_DURATION_MS}ms`,
      );
      expect(row.style.getPropertyValue('--queue-row-y')).toBe('24px');
    }
    const beyondFirstScreen = screen.getByTestId('queue-row-9');
    expect(beyondFirstScreen).not.toHaveClass('queue-row-reveal');
    expect(beyondFirstScreen).toHaveAttribute('data-queue-reveal', 'none');

    fireEvent.click(within(screen.getByTestId('queue-row-0')).getByRole('button'));
    expect(props.onSelectTrack).toHaveBeenCalledWith(tracks[0], tracks, 0);
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);
  });

  it('does not consume empty/loading views and reveals once when real tracks arrive', () => {
    const emptyCard: AlbumCard = { ...baseCard, id: 'reveal-card-loading', tracks: [] };
    const props = makeQueueProps({ card: emptyCard, queue: [], currentTrack: null });
    const view = render(<QueueDrawer {...props} />);
    expect(screen.getByText('当前队列为空，点击封面开始播放')).toBeInTheDocument();
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(false);

    view.rerender(<QueueDrawer {...props} card={{ ...emptyCard, tracks }} queue={tracks} />);
    expect(screen.getByTestId('queue-row-0')).toHaveClass('queue-row-reveal');
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);

    view.rerender(<QueueDrawer {...props} open={false} card={{ ...emptyCard, tracks }} queue={tracks} />);
    view.rerender(<QueueDrawer {...props} open={true} card={{ ...emptyCard, tracks }} queue={tracks} />);
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
  });

  it('triggers once for the stable queue-drawer view across card, first-track, reorder and refresh changes', () => {
    const cardA: AlbumCard = { ...baseCard, id: 'stable-card-a' };
    const cardB: AlbumCard = {
      ...baseCard,
      id: 'stable-card-b',
      title: '另一张歌单',
      tracks: [tracks[5], ...tracks.filter((track) => track.id !== tracks[5].id)],
    };
    const view = render(<QueueDrawer {...makeQueueProps({ card: cardA })} />);
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'active');
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);

    // Switching cards mid-stagger never replays.
    view.rerender(<QueueDrawer {...makeQueueProps({ card: cardB, queue: cardB.tracks })} />);
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');

    // Card-less queue reorder (different first track) never replays.
    view.rerender(
      <QueueDrawer {...makeQueueProps({ card: null, queue: [...tracks].reverse() })} />,
    );
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');

    view.rerender(
      <QueueDrawer
        {...makeQueueProps({
          card: null,
          queue: [tracks[7], ...tracks.filter((track) => track.id !== tracks[7].id)],
        })}
      />,
    );
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');

    // Refresh of the original card with fresh arrays/title never replays.
    view.rerender(
      <QueueDrawer
        {...makeQueueProps({
          card: { ...cardA, title: '刷新后的歌单' },
          queue: [...tracks],
          currentTrack: tracks[2],
        })}
      />,
    );
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);
  });

  it('reveals a card-less queue once and never replays on first-track reorder or remount', () => {
    const props = makeQueueProps({ card: null, queue: tracks });
    const view = render(<QueueDrawer {...props} />);
    expect(screen.getByTestId('queue-row-0')).toHaveClass('queue-row-reveal');

    view.rerender(<QueueDrawer {...props} queue={[...tracks].reverse()} />);
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    view.unmount();

    const remount = render(
      <QueueDrawer
        {...makeQueueProps({
          card: null,
          queue: [tracks[4], ...tracks.filter((track) => track.id !== tracks[4].id)],
        })}
      />,
    );
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    remount.unmount();
  });

  it('never replays on quick close/reopen, remount, rotation or refresh', () => {
    const props = makeQueueProps({ card: { ...baseCard, id: 'replay-card' } });
    const view = render(<QueueDrawer {...props} />);
    const rowBefore = screen.getByTestId('queue-row-0');
    expect(rowBefore).toHaveClass('queue-row-reveal');

    act(() => {
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('orientationchange'));
    });
    view.rerender(
      <QueueDrawer
        {...props}
        card={{ ...props.card!, title: '刷新后的标题' }}
        queue={[...tracks]}
        currentTrack={tracks[1]}
      />,
    );
    expect(screen.getByTestId('queue-row-0')).toBe(rowBefore);
    expect(rowBefore).toHaveClass('queue-row-reveal');

    view.rerender(<QueueDrawer {...props} open={false} />);
    view.rerender(<QueueDrawer {...props} open={true} />);
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    view.unmount();

    const remount = render(<QueueDrawer {...props} />);
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    remount.unmount();
  });

  it('StrictMode first open reveals once and remount does not replay', () => {
    const props = makeQueueProps({ card: { ...baseCard, id: 'strict-card' } });
    const first = render(
      <StrictMode>
        <QueueDrawer {...props} />
      </StrictMode>,
    );
    expect(screen.getByTestId('queue-row-0')).toHaveClass('queue-row-reveal');
    first.unmount();

    const second = render(
      <StrictMode>
        <QueueDrawer {...props} />
      </StrictMode>,
    );
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    second.unmount();
  });

  it('handles rapid view switching and click boundaries without replay', () => {
    const cardA: AlbumCard = { ...baseCard, id: 'rapid-card-a' };
    const cardB: AlbumCard = { ...baseCard, id: 'rapid-card-b' };
    const propsA = makeQueueProps({ card: cardA });
    const view = render(<QueueDrawer {...propsA} />);
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'active');

    // Switch views mid-stagger: stable queue-drawer view is already consumed.
    view.rerender(<QueueDrawer {...makeQueueProps({ card: cardB })} />);
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');

    // Swift close/reopen and switching back never replay; clicks keep working.
    view.rerender(<QueueDrawer {...makeQueueProps({ card: cardB })} open={false} />);
    view.rerender(<QueueDrawer {...makeQueueProps({ card: cardB })} open={true} />);
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');
    view.rerender(<QueueDrawer {...propsA} />);
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');

    fireEvent.click(within(screen.getByTestId('queue-row-1')).getByRole('button'));
    expect(propsA.onSelectTrack).toHaveBeenCalledWith(tracks[1], tracks, 1);
  });

  it('releases the animation class after the stagger window so later refreshes stay quiet', () => {
    vi.useFakeTimers();
    const props = makeQueueProps({ card: { ...baseCard, id: 'reveal-card-timer' } });
    const view = render(<QueueDrawer {...props} />);
    expect(screen.getByTestId('queue-row-0')).toHaveClass('queue-row-reveal');

    act(() => {
      vi.advanceTimersByTime(getQueueRevealTotalDurationMs() + 100);
    });
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');

    view.rerender(
      <QueueDrawer
        {...props}
        card={{ ...baseCard, id: 'reveal-card-timer', title: '刷新后的标题' }}
        queue={[...tracks]}
      />,
    );
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
  });

  it('displays first actual content directly under reduced motion, marks it seen, and never replays on toggle off', () => {
    const media = installControllableMatchMedia(true);
    const emptyCard: AlbumCard = { ...baseCard, id: 'reduced-card', tracks: [] };
    const emptyProps = makeQueueProps({ card: emptyCard, queue: [], currentTrack: null });
    const view = render(<QueueDrawer {...emptyProps} />);
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(false);

    // First actual content under reduced motion: shown immediately and marked seen.
    view.rerender(
      <QueueDrawer {...emptyProps} card={{ ...emptyCard, tracks }} queue={tracks} />,
    );
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);

    // Turning reduced motion off cannot trigger a sudden replay.
    act(() => {
      media.setMatches(false);
    });
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');

    view.rerender(
      <QueueDrawer
        {...emptyProps}
        open={false}
        card={{ ...emptyCard, tracks }}
        queue={tracks}
      />,
    );
    view.rerender(
      <QueueDrawer
        {...emptyProps}
        open={true}
        card={{ ...emptyCard, tracks }}
        queue={tracks}
      />,
    );
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
  });

  it('treats degraded session motion as reduced motion for the one-shot reveal', () => {
    markMotionDegraded();
    render(<QueueDrawer {...makeQueueProps({ card: { ...baseCard, id: 'degraded-card' } })} />);
    expect(screen.getByTestId('queue-row-0')).not.toHaveClass('queue-row-reveal');
    expect(screen.getByTestId('queue-row-0')).toHaveAttribute('data-queue-reveal', 'none');
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);
  });
});
