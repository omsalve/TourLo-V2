// Motion helpers shared by the scene. A critically damped spring starts from rest and settles without
// overshoot, so every transition eases in and out, and stays smooth when the target changes mid-way.

export type Spring = { value: number; velocity: number };
export const spring = (value: number): Spring => ({ value, velocity: 0 });

/** Moves s.value toward target; smoothTime is roughly the time to get there (s). Returns true while moving. */
export function smoothDamp(s: Spring, target: number, smoothTime: number, dt: number) {
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = s.value - target;
  const temp = (s.velocity + omega * change) * dt;
  s.velocity = (s.velocity - omega * temp) * exp;
  s.value = target + (change + temp) * exp;
  if (Math.abs(s.value - target) < 1e-4 && Math.abs(s.velocity) < 1e-4) { s.value = target; s.velocity = 0; return false; }
  return true;
}

export const easeInOutCubic = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
export const easeOutCubic = (u: number) => 1 - Math.pow(1 - u, 3);
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
