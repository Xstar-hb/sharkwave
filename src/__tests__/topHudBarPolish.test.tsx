import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopHudBar } from '../components/hud/TopHudBar';
import { resetMotionDegradeForTests } from '../lib/motionDegrade';
import { TAB_PRESS_DIP } from '../lib/springPhysics';
import { buildTopHudTabTint } from '../lib/topHudAccent';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard } from '../types/music';

const originalMatchMedia = window.matchMedia;
const originalRaf = window.requestAnimationFrame;
const originalCancelRaf = window.cancelAnimationFrame;

function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) =>
      ({
        matches,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  });
}

function makeHudProps(overrides: Partial<ComponentProps<typeof TopHudBar>> = {}) {
  return {
    activeTab: 'albums',
    wallView: false,
    colorFilter: 'all',
    totalTrackCount: 10,
    cardCount: 3,
    isPlaying: false,
    onTabChange: vi.fn(),
    onToggleWallView: vi.fn(),
    onRandomPick: vi.fn(),
    onColorChange: vi.fn(),
    onOpenSearch: vi.fn(),
    onRefresh: vi.fn(),
    coverColor: '#C8324B',
    ...overrides,
  } satisfies ComponentProps<typeof TopHudBar>;
}

function firePointer(target: Element, type: string) {
  fireEvent(
    target,
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }),
  );
}

function installFrameController() {
  let nextId = 1;
  let now = 0;
  let requests = 0;
  const frames = new Map<number, FrameRequestCallback>();
  Object.defineProperty(window, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: vi.fn((cb: FrameRequestCallback) => {
      requests += 1;
      const id = nextId;
      nextId += 1;
      frames.set(id, cb);
      return id;
    }),
  });
  Object.defineProperty(window, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: vi.fn((id: number) => {
      frames.delete(id);
    }),
  });
  const step = (ms = 16) => {
    now += ms;
    const pending = Array.from(frames.values());
    frames.clear();
    act(() => {
      for (const cb of pending) {
        cb(now);
      }
    });
  };
  const runFrames = (maxFrames = 300, ms = 16) => {
    let count = 0;
    while (frames.size > 0 && count < maxFrames) {
      step(ms);
      count += 1;
    }
    return count;
  };
  const restore = () => {
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: originalRaf,
    });
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: originalCancelRaf,
    });
  };
  return {
    step,
    runFrames,
    restore,
    pendingCount: () => frames.size,
    requestCount: () => requests,
  };
}

const coverAlbum: AlbumCard = {
  id: 'hud-cover-album',
  title: '封面专辑',
  subtitle: '测试',
  artwork: '',
  dominantColor: '#16A36E',
  colorBucket: 'emerald',
  platform: 'demo',
  kind: 'album',
  tracks: [],
};

function restoreGlobals() {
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
  Object.defineProperty(window, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: originalRaf,
  });
  Object.defineProperty(window, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: originalCancelRaf,
  });
}

describe('TopHudBar four-category spring & local glass', () => {
  beforeEach(() => {
    resetMotionDegradeForTests();
    useLibraryStore.setState({
      albums: [],
      playlists: [],
      exploreCards: [],
      plugins: [],
      activeTab: 'albums',
      wallView: false,
      sourceScope: 'all',
      colorFilter: 'all',
      activeIndex: 0,
    });
    usePlayerStore.setState({
      currentTrack: null,
      currentCardId: null,
    });
  });

  afterEach(() => {
    cleanup();
    resetMotionDegradeForTests();
    restoreGlobals();
    vi.restoreAllMocks();
  });

  it('renders four tabs with 1 / 0.92 scales, moving tinted glass and cover-derived tint', () => {
    setReducedMotion(true);
    const props = makeHudProps();
    const view = render(<TopHudBar {...props} />);

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['专辑', '歌单', '色盘', '探索']);
    expect(screen.getByTestId('top-hud-tab-albums').style.transform).toBe('scale(1.0000)');
    expect(screen.getByTestId('top-hud-tab-playlists').style.transform).toBe('scale(0.9200)');
    expect(screen.getByTestId('top-hud-tab-palette').style.transform).toBe('scale(0.9200)');
    expect(screen.getByTestId('top-hud-tab-explore').style.transform).toBe('scale(0.9200)');

    const tablist = screen.getByTestId('top-hud-tabs');
    expect(tablist).toHaveAttribute('data-active-index', '0');
    expect(tablist).toHaveAttribute('data-motion-degraded', 'false');
    expect(tablist.style.getPropertyValue('--tab-spring-x')).toBe('0.0000');
    const albumsTint = tablist.style.getPropertyValue('--tab-tint-rgb');
    expect(albumsTint).toMatch(/^\d+, \d+, \d+$/);
    const indicator = screen.getByTestId('top-hud-tab-indicator');
    expect(indicator).toHaveClass('top-hud-tab-indicator');
    expect(indicator).toHaveAttribute('data-spring-x', '0.0000');

    fireEvent.click(screen.getByTestId('top-hud-tab-palette'));
    expect(props.onTabChange).toHaveBeenCalledWith('palette');

    view.rerender(<TopHudBar {...props} activeTab="palette" />);
    expect(screen.getByTestId('top-hud-tab-palette')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('top-hud-tab-palette').style.transform).toBe('scale(1.0000)');
    expect(screen.getByTestId('top-hud-tab-albums').style.transform).toBe('scale(0.9200)');
    expect(screen.getByTestId('top-hud-tabs')).toHaveAttribute('data-active-index', '2');
    expect(screen.getByTestId('top-hud-tabs').style.getPropertyValue('--tab-spring-x')).toBe(
      '2.0000',
    );
    const paletteTint = screen
      .getByTestId('top-hud-tabs')
      .style.getPropertyValue('--tab-tint-rgb');
    expect(paletteTint).not.toBe(albumsTint);

    view.rerender(<TopHudBar {...props} activeTab="palette" coverColor="#0E78A8" />);
    expect(
      screen.getByTestId('top-hud-tabs').style.getPropertyValue('--tab-tint-rgb'),
    ).not.toBe(paletteTint);
    // TopHudBar only reflects props/stores; it never writes stage or filter state.
    expect(useLibraryStore.getState().activeTab).toBe('albums');
    expect(useLibraryStore.getState().colorFilter).toBe('all');
  });

  it('reuses the active cover color from the library without disturbing the stage', () => {
    setReducedMotion(true);
    useLibraryStore.setState({
      albums: [coverAlbum],
      activeTab: 'albums',
      activeIndex: 0,
      colorFilter: 'all',
    });
    const props = makeHudProps({ coverColor: undefined });
    render(<TopHudBar {...props} />);
    expect(screen.getByTestId('top-hud-tabs').style.getPropertyValue('--tab-tint-rgb')).toBe(
      buildTopHudTabTint('#16A36E', 'albums').rgb,
    );
    expect(useLibraryStore.getState()).toMatchObject({
      activeTab: 'albums',
      colorFilter: 'all',
      activeIndex: 0,
    });
  });

  it('applies interruptible press dips and releases (snapped under reduced motion)', () => {
    setReducedMotion(true);
    render(<TopHudBar {...makeHudProps()} />);
    const selected = screen.getByTestId('top-hud-tab-albums');

    firePointer(selected, 'pointerdown');
    expect(selected).toHaveAttribute('data-pressed', 'true');
    expect(selected.style.transform).toBe(`scale(${(1 * TAB_PRESS_DIP).toFixed(4)})`);
    firePointer(selected, 'pointerup');
    expect(selected).toHaveAttribute('data-pressed', 'false');
    expect(selected.style.transform).toBe('scale(1.0000)');

    firePointer(selected, 'pointerdown');
    firePointer(selected, 'pointercancel');
    expect(selected).toHaveAttribute('data-pressed', 'false');
    expect(selected.style.transform).toBe('scale(1.0000)');
  });

  it('drives press spring and indicator spring through interruptible RAF retargeting', () => {
    setReducedMotion(false);
    const frames = installFrameController();
    try {
      const props = makeHudProps();
      const view = render(<TopHudBar {...props} />);
      const selected = screen.getByTestId('top-hud-tab-albums');
      expect(selected.style.transform).toBe('scale(1.0000)');

      // Press selected tab: starts moving toward 0.92; interrupt release mid-flight.
      firePointer(selected, 'pointerdown');
      expect(frames.pendingCount()).toBeGreaterThan(0);
      frames.step(16);
      const dipped = Number.parseFloat(selected.style.transform.replace(/[^\d.]/g, ''));
      expect(dipped).toBeLessThan(1);
      expect(dipped).toBeGreaterThanOrEqual(0.92);

      // Release retargets to 1 without snapping/jumping.
      firePointer(selected, 'pointerup');
      expect(Number.parseFloat(selected.style.transform.replace(/[^\d.]/g, ''))).toBeCloseTo(
        dipped,
        3,
      );
      frames.runFrames(240);
      expect(selected.style.transform).toBe('scale(1.0000)');
      expect(frames.pendingCount()).toBe(0);

      // Indicator spring: retarget album → palette (0 → 2), then interrupt to explore (3).
      view.rerender(<TopHudBar {...props} activeTab="palette" />);
      frames.step(16);
      frames.step(16);
      frames.step(16);
      const tablist = screen.getByTestId('top-hud-tabs');
      const beforeInterrupt = Number.parseFloat(
        tablist.style.getPropertyValue('--tab-spring-x'),
      );
      expect(beforeInterrupt).toBeGreaterThan(0);
      expect(beforeInterrupt).toBeLessThan(2);

      view.rerender(<TopHudBar {...props} activeTab="explore" />);
      frames.step(16);
      const afterInterrupt = Number.parseFloat(
        tablist.style.getPropertyValue('--tab-spring-x'),
      );
      expect(afterInterrupt).toBeGreaterThan(beforeInterrupt);
      expect(afterInterrupt).toBeLessThan(3);
      expect(afterInterrupt - beforeInterrupt).toBeLessThan(1);

      frames.runFrames(300);
      expect(tablist.style.getPropertyValue('--tab-spring-x')).toBe('3.0000');
      expect(frames.pendingCount()).toBe(0);
    } finally {
      frames.restore();
    }
  });

  it('does not degrade on normal ~35ms frames across four category switches', () => {
    setReducedMotion(false);
    const frames = installFrameController();
    try {
      const props = makeHudProps();
      const view = render(<TopHudBar {...props} />);
      const tablist = screen.getByTestId('top-hud-tabs');
      const sequence = ['playlists', 'palette', 'explore', 'albums'] as const;
      let nextSwitch = 0;
      for (let frame = 0; frame < 37; frame += 1) {
        if (frame % 9 === 0 && nextSwitch < sequence.length) {
          view.rerender(<TopHudBar {...props} activeTab={sequence[nextSwitch]} />);
          nextSwitch += 1;
        }
        frames.step(35);
      }
      expect(tablist).toHaveAttribute('data-motion-degraded', 'false');
      frames.runFrames(200, 16);
      expect(tablist).toHaveAttribute('data-motion-degraded', 'false');
      expect(frames.pendingCount()).toBe(0);
      expect(tablist.style.getPropertyValue('--tab-spring-x')).toBe('0.0000');
    } finally {
      frames.restore();
    }
  });

  it('degrades on sustained slow frames, snaps without tail/residue and reduces later motion', () => {
    setReducedMotion(false);
    const frames = installFrameController();
    try {
      const props = makeHudProps();
      const view = render(<TopHudBar {...props} />);
      const tablist = screen.getByTestId('top-hud-tabs');
      const sequence = ['playlists', 'palette', 'explore', 'albums'] as const;

      // Simulated 6x slowdown (~185ms/frame) across rapid category switches.
      for (const tab of sequence) {
        view.rerender(<TopHudBar {...props} activeTab={tab} />);
        frames.step(185);
      }

      expect(tablist).toHaveAttribute('data-motion-degraded', 'true');
      expect(frames.pendingCount()).toBe(0);
      expect(tablist.style.getPropertyValue('--tab-spring-x')).toBe('0.0000');
      expect(screen.getByTestId('top-hud-tab-albums').style.transform).toBe('scale(1.0000)');
      expect(screen.getByTestId('top-hud-tab-explore').style.transform).toBe('scale(0.9200)');

      // No slow-frame tail: further slow ticks schedule no callbacks and mutate nothing.
      const requestsAtDegrade = frames.requestCount();
      expect(requestsAtDegrade).toBeLessThan(21);
      for (let extra = 0; extra < 4; extra += 1) {
        frames.step(185);
      }
      expect(frames.requestCount()).toBe(requestsAtDegrade);
      expect(frames.pendingCount()).toBe(0);
      expect(tablist.style.getPropertyValue('--tab-spring-x')).toBe('0.0000');

      // Subsequent category switch snaps immediately with zero RAF requests.
      view.rerender(<TopHudBar {...props} activeTab="palette" />);
      expect(frames.requestCount()).toBe(requestsAtDegrade);
      expect(frames.pendingCount()).toBe(0);
      expect(tablist.style.getPropertyValue('--tab-spring-x')).toBe('2.0000');
      expect(screen.getByTestId('top-hud-tab-palette').style.transform).toBe('scale(1.0000)');
      expect(screen.getByTestId('top-hud-tab-albums').style.transform).toBe('scale(0.9200)');

      // Press feedback also snaps without scheduling spring frames.
      const paletteTab = screen.getByTestId('top-hud-tab-palette');
      firePointer(paletteTab, 'pointerdown');
      expect(frames.requestCount()).toBe(requestsAtDegrade);
      expect(paletteTab.style.transform).toBe(`scale(${(1 * TAB_PRESS_DIP).toFixed(4)})`);
      firePointer(paletteTab, 'pointerup');
      expect(paletteTab.style.transform).toBe('scale(1.0000)');
    } finally {
      frames.restore();
    }
  });

  it('does not call store.getVisibleCards on spring frames; recomputes only when library slices change', () => {
    setReducedMotion(false);
    const frames = installFrameController();
    const originalGetVisibleCards = useLibraryStore.getState().getVisibleCards;
    const getVisibleCardsSpy = vi.fn(() => originalGetVisibleCards());
    useLibraryStore.setState({
      albums: [coverAlbum],
      playlists: [],
      exploreCards: [],
      plugins: [],
      activeTab: 'albums',
      sourceScope: 'all',
      colorFilter: 'all',
      activeIndex: 0,
      getVisibleCards: getVisibleCardsSpy,
    });
    try {
      const props = makeHudProps({ coverColor: undefined });
      const view = render(<TopHudBar {...props} />);
      expect(getVisibleCardsSpy).toHaveBeenCalled();
      getVisibleCardsSpy.mockClear();

      // Spring frames re-render TopHudBar while library slices stay unchanged.
      view.rerender(<TopHudBar {...props} activeTab="palette" />);
      frames.step(16);
      frames.step(16);
      frames.step(16);
      expect(getVisibleCardsSpy).not.toHaveBeenCalled();

      // A real library slice change recomputes once and updates the cover tint.
      act(() => {
        useLibraryStore.setState({
          albums: [{ ...coverAlbum, id: 'hud-cover-album-next', dominantColor: '#7C3AED' }],
        });
      });
      expect(getVisibleCardsSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('top-hud-tabs').style.getPropertyValue('--tab-tint-rgb')).toBe(
        buildTopHudTabTint('#7C3AED', 'palette').rgb,
      );
    } finally {
      cleanup();
      useLibraryStore.setState({ getVisibleCards: originalGetVisibleCards });
      frames.restore();
    }
  });
});
