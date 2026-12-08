import type { Match, Point } from './blacktop';

// Presentation only. Half-court rules mean BOTH possessions attack the north basket.
export function broadcastTarget(match: Match) {
  const handler = match.players[match.possession];
  const rival = match.players[match.possession === 0 ? 1 : 0];
  const yaw = Math.hypot(handler.x, handler.z + 5.34) < .25 ? 0 : Math.atan2(handler.x, handler.z + 5.34);
  return {
    x: handler.x * .55 + rival.x * .25,
    z: handler.z * .55 + rival.z * .25 - 5.34 * .2,
    yaw,
  };
}

// Exact critically damped spring. Stable at 30/60/120 Hz; no lerp overshoot on a possession swing.
export function damp(value: number, velocity: number, target: number, dt: number, omega = 7) {
  const offset = value - target, decay = Math.exp(-omega * Math.max(0, dt));
  const impulse = velocity + omega * offset;
  return { value: target + (offset + impulse * dt) * decay, velocity: (velocity - omega * impulse * dt) * decay };
}

// Read the rendered camera bearing, including its possession transition. Bots already use court space.
export function cameraMove(stick: Point, bearing: number): Point {
  const length = Math.max(1, Math.hypot(stick.x, stick.z));
  return {
    x: (stick.x * Math.cos(bearing) + stick.z * Math.sin(bearing)) / length,
    z: (-stick.x * Math.sin(bearing) + stick.z * Math.cos(bearing)) / length,
  };
}


export function dampBearing(value: number, velocity: number, target: number, dt: number) {
  const turn = Math.atan2(Math.sin(target - value), Math.cos(target - value));
  return damp(value, velocity, value + turn, dt);
}
