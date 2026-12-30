import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  TAB_INDICATOR_SPRING_CONFIG,
  TAB_PRESS_DIP,
  TAB_SELECTED_SCALE,
  TAB_SPRING_CONFIG,
  TAB_UNSELECTED_SCALE,
  createSpringState,
  getTabScaleTarget,
  stepSpring,
} from '../lib/springPhysics';
import {
  SLOW_FRAME_STREAK_LIMIT,
  SLOW_FRAME_THRESHOLD_MS,
  createSlowFrameTracker,
  isMotionDegraded,
  markMotionDegraded,
  resetMotionDegradeForTests,
} from '../lib/motionDegrade';
import {
  TOP_HUD_FALLBACK_COVER_COLOR,
  buildTopHudTabTint,
  normalizeCoverHex,
} from '../lib/topHudAccent';
import {
  QUEUE_REVEAL_BASE_DELAY_MS,
  QUEUE_REVEAL_DURATION_MS,
  QUEUE_REVEAL_FIRST_SCREEN_ROWS,
  QUEUE_REVEAL_MAX_INDEX,
  QUEUE_REVEAL_STAGGER_MS,
  QUEUE_REVEAL_VIEW_ID,
  claimQueueReveal,
  getQueueRevealDelayMs,
  getQueueRevealTotalDurationMs,
  hasPlayedQueueReveal,
  resetQueueRevealForTests,
} from '../lib/queueReveal';

describe('TopHud spring constants and interruptible physics', () => {
  it('uses measured selected/unselected scales and damping/stiffness values', () => {
    expect(TAB_SELECTED_SCALE).toBe(1);
    expect(TAB_UNSELECTED_SCALE).toBe(0.92);
    expect(TAB_SPRING_CONFIG.stiffness).toBe(420);
    expect(TAB_SPRING_CONFIG.dampingRatio).toBe(0.6);
    expect(TAB_INDICATOR_SPRING_CONFIG.stiffness).toBe(420);
    expect(TAB_INDICATOR_SPRING_CONFIG.dampingRatio).toBe(0.74);
    expect(getTabScaleTarget(true, false)).toBe(1);
    expect(getTabScaleTarget(false, false)).toBe(0.92);
    expect(getTabScaleTarget(true, true)).toBeCloseTo(1 * TAB_PRESS_DIP, 5);
    expect(getTabScaleTarget(false, true)).toBeCloseTo(0.92 * TAB_PRESS_DIP, 5);
  });

  it('overshoots with damping ratio 0.6 and settles on the target', () => {
    let state = createSpringState(TAB_UNSELECTED_SCALE, 0);
    let peak = state.value;
    let settledAtFrame = -1;
    for (let frame = 0; frame < 240; frame += 1) {
      const next = stepSpring(state, TAB_SELECTED_SCALE, 1 / 60, TAB_SPRING_CONFIG);
      state = { value: next.value, velocity: next.velocity };
      peak = Math.max(peak, state.value);
      if (next.settled) {
        settledAtFrame = frame;
        break;
      }
    }
    expect(peak).toBeGreaterThan(TAB_SELECTED_SCALE + 0.005);
    expect(peak).toBeLessThan(TAB_SELECTED_SCALE + 0.12);
    expect(state.value).toBeCloseTo(TAB_SELECTED_SCALE, 3);
    expect(settledAtFrame).toBeGreaterThanOrEqual(0);
    expect(settledAtFrame).toBeLessThan(120);
  });

  it('retargets mid-flight without resetting position or velocity (interruptible)', () => {
    let state = createSpringState(TAB_UNSELECTED_SCALE, 0);
    for (let frame = 0; frame < 5; frame += 1) {
      const next = stepSpring(state, TAB_SELECTED_SCALE, 1 / 60, TAB_SPRING_CONFIG);
      state = { value: next.value, velocity: next.velocity };
    }
    const beforeValue = state.value;
    const beforeVelocity = state.velocity;
    expect(beforeValue).toBeGreaterThan(TAB_UNSELECTED_SCALE);
    expect(beforeVelocity).toBeGreaterThan(0);

    // Press/interrupt retargets to the unselected scale while still rising.
    const interrupted = stepSpring(state, TAB_UNSELECTED_SCALE, 1 / 60, TAB_SPRING_CONFIG);
    expect(interrupted.value).toBeGreaterThan(TAB_UNSELECTED_SCALE);
    expect(Math.abs(interrupted.value - beforeValue)).toBeLessThan(0.08);
    expect(interrupted.velocity).toBeLessThan(beforeVelocity);
    expect(interrupted.settled).toBe(false);

    let current = { value: interrupted.value, velocity: interrupted.velocity };
    for (let frame = 0; frame < 240; frame += 1) {
      const next = stepSpring(current, TAB_UNSELECTED_SCALE, 1 / 60, TAB_SPRING_CONFIG);
      current = { value: next.value, velocity: next.velocity };
      if (next.settled) break;
    }
    expect(current.value).toBeCloseTo(TAB_UNSELECTED_SCALE, 3);
  });

  it('slider spring (0.74 / 420) settles with less overshoot than the 0.6 tab spring', () => {
    const simulateOvershoot = (config: typeof TAB_SPRING_CONFIG) => {
      let state = createSpringState(0, 0);
      let peak = 0;
      for (let frame = 0; frame < 240; frame += 1) {
        const next = stepSpring(state, 1, 1 / 60, config);
        state = { value: next.value, velocity: next.velocity };
        peak = Math.max(peak, state.value);
        if (next.settled) break;
      }
      return { peak, final: state.value };
    };
    const tab = simulateOvershoot(TAB_SPRING_CONFIG);
    const slider = simulateOvershoot(TAB_INDICATOR_SPRING_CONFIG);
    expect(slider.peak).toBeGreaterThan(1);
    expect(slider.peak).toBeLessThan(tab.peak);
    expect(slider.final).toBeCloseTo(1, 3);
  });

  it('handles critical damping and zero dt safely', () => {
    const critical = { ...TAB_SPRING_CONFIG, dampingRatio: 1 };
    let state = createSpringState(0, 0);
    for (let frame = 0; frame < 240; frame += 1) {
      const next = stepSpring(state, 1, 1 / 60, critical);
      state = { value: next.value, velocity: next.velocity };
      if (next.settled) break;
    }
    expect(state.value).toBeCloseTo(1, 3);

    const zero = stepSpring(createSpringState(0.5, 0), 1, 0, TAB_SPRING_CONFIG);
    expect(zero.value).toBe(0.5);
    expect(zero.settled).toBe(false);
  });
});

describe('TopHud local glass tint from cover color', () => {
  it('normalizes invalid covers to the shared fallback and derives distinct tab tints', () => {
    expect(normalizeCoverHex('#abc')).toBe('#AABBCC');
    expect(normalizeCoverHex('not-a-color')).toBe(TOP_HUD_FALLBACK_COVER_COLOR);
    expect(normalizeCoverHex(undefined)).toBe(TOP_HUD_FALLBACK_COVER_COLOR);

    const tabs = ['albums', 'playlists', 'palette', 'explore'] as const;
    const tints = tabs.map((tab) => buildTopHudTabTint('#0E78A8', tab));
    expect(new Set(tints.map((tint) => tint.rgb)).size).toBe(4);
    for (const tint of tints) {
      expect(tint.rgb).toMatch(/^\d+, \d+, \d+$/);
      expect(tint.hex).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(buildTopHudTabTint('#C8324B', 'albums').rgb).not.toBe(
      buildTopHudTabTint('#0E78A8', 'albums').rgb,
    );
    expect(buildTopHudTabTint('#3A3E47', 'albums').rgb).toMatch(/^\d+, \d+, \d+$/);
  });
});

describe('Sustained slow-frame motion degradation', () => {
  beforeEach(() => {
    resetMotionDegradeForTests();
  });

  afterEach(() => {
    resetMotionDegradeForTests();
  });

  it('ignores normal 35ms frames and non-consecutive long frames', () => {
    expect(SLOW_FRAME_THRESHOLD_MS).toBe(50);
    expect(SLOW_FRAME_STREAK_LIMIT).toBe(2);
    const tracker = createSlowFrameTracker();
    for (let frame = 0; frame < 37; frame += 1) {
      expect(tracker.record(35)).toBe(false);
    }
    expect(isMotionDegraded()).toBe(false);

    // A single long frame recovers when a healthy frame follows.
    expect(tracker.record(185)).toBe(false);
    expect(tracker.record(35)).toBe(false);
    expect(tracker.record(185)).toBe(false);
    expect(isMotionDegraded()).toBe(false);
  });

  it('degrades on two consecutive long frames and stays sticky for the session', () => {
    const tracker = createSlowFrameTracker();
    expect(tracker.record(185)).toBe(false);
    expect(tracker.record(185)).toBe(true);
    expect(isMotionDegraded()).toBe(true);

    // Other trackers observe the sticky session state without re-triggering.
    const other = createSlowFrameTracker();
    expect(other.record(16)).toBe(false);
    expect(isMotionDegraded()).toBe(true);
    markMotionDegraded();
    expect(isMotionDegraded()).toBe(true);
  });
});

describe('Queue reveal module state and timing', () => {
  beforeEach(() => {
    resetQueueRevealForTests();
  });

  it('uses capped first-screen stagger delays and a shortened duration', () => {
    expect(QUEUE_REVEAL_FIRST_SCREEN_ROWS).toBe(QUEUE_REVEAL_MAX_INDEX + 1);
    expect(QUEUE_REVEAL_FIRST_SCREEN_ROWS).toBe(9);
    expect(getQueueRevealDelayMs(0)).toBe(QUEUE_REVEAL_BASE_DELAY_MS);
    expect(getQueueRevealDelayMs(1)).toBe(QUEUE_REVEAL_BASE_DELAY_MS + QUEUE_REVEAL_STAGGER_MS);
    expect(getQueueRevealDelayMs(8)).toBe(
      QUEUE_REVEAL_BASE_DELAY_MS + QUEUE_REVEAL_STAGGER_MS * 8,
    );
    expect(getQueueRevealDelayMs(20)).toBe(getQueueRevealDelayMs(8));
    expect(getQueueRevealDelayMs(-5)).toBe(QUEUE_REVEAL_BASE_DELAY_MS);
    expect(QUEUE_REVEAL_DURATION_MS).toBeLessThan(460);
    expect(getQueueRevealTotalDurationMs()).toBe(
      getQueueRevealDelayMs(QUEUE_REVEAL_MAX_INDEX) + QUEUE_REVEAL_DURATION_MS,
    );
  });

  it('uses the single stable queue-drawer view id and claims once per page session', () => {
    expect(QUEUE_REVEAL_VIEW_ID).toBe('queue-drawer');
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(false);
    expect(claimQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);
    expect(claimQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(false);
    expect(hasPlayedQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(true);
    // Any other/non-stable key can never cause a replay of the drawer reveal.
    expect(claimQueueReveal(QUEUE_REVEAL_VIEW_ID)).toBe(false);
  });
});
