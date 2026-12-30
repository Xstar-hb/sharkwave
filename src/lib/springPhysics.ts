export interface SpringConfig {
  stiffness: number;
  dampingRatio: number;
  mass?: number;
  restDelta?: number;
  restSpeed?: number;
}

export interface SpringState {
  value: number;
  velocity: number;
}

export interface SpringStepResult extends SpringState {
  settled: boolean;
}

export const TAB_SELECTED_SCALE = 1;
export const TAB_UNSELECTED_SCALE = 0.92;
export const TAB_PRESS_DIP = 0.92;
export const TAB_SPRING_STIFFNESS = 420;
export const TAB_SPRING_DAMPING_RATIO = 0.6;
export const TAB_INDICATOR_SPRING_DAMPING_RATIO = 0.74;

export const TAB_SPRING_CONFIG: SpringConfig = {
  stiffness: TAB_SPRING_STIFFNESS,
  dampingRatio: TAB_SPRING_DAMPING_RATIO,
  mass: 1,
  restDelta: 0.001,
  restSpeed: 0.01,
};

export const TAB_INDICATOR_SPRING_CONFIG: SpringConfig = {
  stiffness: TAB_SPRING_STIFFNESS,
  dampingRatio: TAB_INDICATOR_SPRING_DAMPING_RATIO,
  mass: 1,
  restDelta: 0.0005,
  restSpeed: 0.005,
};

export function createSpringState(value: number, velocity = 0): SpringState {
  return {
    value: Number.isFinite(value) ? value : 0,
    velocity: Number.isFinite(velocity) ? velocity : 0,
  };
}

/**
 * Selected tabs stay at full scale (1); unselected tabs rest at 0.92.
 * Pressing dips the tab further while preserving the selected/unselected ratio.
 */
export function getTabScaleTarget(selected: boolean, pressed: boolean): number {
  const base = selected ? TAB_SELECTED_SCALE : TAB_UNSELECTED_SCALE;
  const target = pressed ? base * TAB_PRESS_DIP : base;
  return Number(target.toFixed(4));
}

/**
 * Exact analytic step for a unit-mass damped spring. Because position and velocity
 * are carried in `state`, changing `target` mid-flight retargets continuously and is
 * fully interruptible (no reset, no jump).
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dtSeconds: number,
  config: SpringConfig,
): SpringStepResult {
  const stiffness =
    Number.isFinite(config.stiffness) && config.stiffness > 0 ? config.stiffness : 0;
  const mass =
    Number.isFinite(config.mass) && (config.mass ?? 0) > 0 ? (config.mass as number) : 1;
  const dampingRatio =
    Number.isFinite(config.dampingRatio) && config.dampingRatio >= 0
      ? config.dampingRatio
      : 0;
  const restDelta = config.restDelta ?? 0.001;
  const restSpeed = config.restSpeed ?? 0.01;
  const displacement = state.value - target;

  if (stiffness === 0 || !Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    const settled = Math.abs(displacement) <= restDelta && Math.abs(state.velocity) <= restSpeed;
    return settled
      ? { value: target, velocity: 0, settled: true }
      : { value: state.value, velocity: state.velocity, settled: false };
  }

  const omega0 = Math.sqrt(stiffness / mass);
  const dt = dtSeconds;
  let nextValue: number;
  let nextVelocity: number;

  if (dampingRatio < 1 - 1e-6) {
    const omegaD = omega0 * Math.sqrt(1 - dampingRatio * dampingRatio);
    const decay = Math.exp(-dampingRatio * omega0 * dt);
    const a = displacement;
    const b = (state.velocity + dampingRatio * omega0 * displacement) / omegaD;
    const cos = Math.cos(omegaD * dt);
    const sin = Math.sin(omegaD * dt);
    nextValue = target + decay * (a * cos + b * sin);
    nextVelocity =
      decay *
      ((-dampingRatio * omega0 * a + b * omegaD) * cos +
        (-dampingRatio * omega0 * b - a * omegaD) * sin);
  } else if (dampingRatio <= 1 + 1e-6) {
    const decay = Math.exp(-omega0 * dt);
    const a = displacement;
    const b = state.velocity + omega0 * displacement;
    nextValue = target + (a + b * dt) * decay;
    nextVelocity = (b - omega0 * (a + b * dt)) * decay;
  } else {
    const root = omega0 * Math.sqrt(dampingRatio * dampingRatio - 1);
    const r1 = -dampingRatio * omega0 + root;
    const r2 = -dampingRatio * omega0 - root;
    const c1 = (state.velocity - r2 * displacement) / (r1 - r2);
    const c2 = displacement - c1;
    const e1 = Math.exp(r1 * dt);
    const e2 = Math.exp(r2 * dt);
    nextValue = target + c1 * e1 + c2 * e2;
    nextVelocity = c1 * r1 * e1 + c2 * r2 * e2;
  }

  if (!Number.isFinite(nextValue) || !Number.isFinite(nextVelocity)) {
    return { value: target, velocity: 0, settled: true };
  }

  if (Math.abs(nextValue - target) <= restDelta && Math.abs(nextVelocity) <= restSpeed) {
    return { value: target, velocity: 0, settled: true };
  }

  return { value: nextValue, velocity: nextVelocity, settled: false };
}
