import type { ControllerInput, Stick } from '@gaming/protocol';

export type Button = ControllerInput['buttons'][number];
// Wire order, so frames are stable and easy to read in logs.
const order: Button[] = ['UTILITY', 'SHOOT', 'ZOOM', 'SUPER', 'DUAL'];
// A one-shot action stays in the frames this long so the console cannot miss it between two animation frames.
export const PULSE_MS = 120;

const neutral = (): Stick => ({ x: 0, y: 0 });

// Game-agnostic input. Neither the UI nor the transport knows what a gesture does in a game.
export function createInput(now: () => number = () => performance.now()) {
  let left = neutral(), right = neutral(), sequence = 0;
  const held = new Set<Button>();
  const pulses = new Map<Button, number>();
  return {
    setLeft(value: Stick) { left = value; },
    setRight(value: Stick) { right = value; },
    setHeld(button: Button, on: boolean) { if (on) held.add(button); else held.delete(button); },
    pulse(button: Button) { pulses.set(button, now() + PULSE_MS); },
    reset() { left = neutral(); right = neutral(); held.clear(); pulses.clear(); },
    frame(): ControllerInput {
      const t = now();
      for (const [button, until] of pulses) if (until <= t) pulses.delete(button);
      return { type: 'CONTROLLER_INPUT', sequence: sequence++, leftStick: { ...left }, rightStick: { ...right }, buttons: order.filter(b => held.has(b) || pulses.has(b)) };
    },
  };
}
export type InputSource = ReturnType<typeof createInput>;
export function normalizeStick(dx: number, dy: number, radius: number): Stick {
  const magnitude = Math.hypot(dx, dy);
  if (magnitude < radius * 0.08) return { x: 0, y: 0 };
  const scale = Math.min(magnitude, radius) / magnitude / radius;
  return { x: dx * scale, y: dy * scale };
}
