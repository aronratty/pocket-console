import { normalizeStick, type Button } from './input.ts';
import type { Stick } from '@gaming/protocol';

// Two thumbs, one on each half of the screen.
//   Left  drag = move    hold = ZOOM    tap = UTILITY
//   Right drag = look    tap = SHOOT    double tap = SUPER
//   Both thumbs down together = DUAL
// Everything the phone reports is a gesture name; what a game does with it is configured on the console.
export const defaultGestureConfig = {
  holdMs: 350,       // still finger this long = hold
  tapMs: 220,        // lift sooner than this without moving = tap
  doubleTapMs: 240,  // second right tap must start within this window of the first lift
  dualConfirmMs: 90, // both thumbs must stay put this long (or lift together) to count as DUAL
  moveSlop: 12,      // px a thumb may drift before it counts as a drag
  stickRadius: 64,   // px of travel for full stick deflection
};
export type GestureConfig = typeof defaultGestureConfig;
// Live values. The settings panel changes these in place, so a running engine picks them up on the next touch.
export const gestureConfig: GestureConfig = { ...defaultGestureConfig };

export type Side = 'left' | 'right';
export type Sink = {
  setLeft(value: Stick): void; setRight(value: Stick): void;
  setHeld(button: Button, on: boolean): void; pulse(button: Button): void;
};
export type Thumb = { id: number; side: Side; ox: number; oy: number; x: number; y: number; t0: number; dragging: boolean; held: boolean; dual: boolean; superCandidate: boolean };
const zero: Stick = { x: 0, y: 0 };

export function createGestures(sink: Sink, onFeedback: (side: Side, label: string) => void = () => {}, config: GestureConfig = gestureConfig) {
  const thumbs: Record<Side, Thumb | null> = { left: null, right: null };
  let lastRightTap = -Infinity;
  let dualOn = false;
  let candidate: { since: number } | null = null; // two thumbs landed together; DUAL unless one starts dragging
  const holdButton = (side: Side): Button => (side === 'left' ? 'ZOOM' : 'SUPER');
  const setStick = (side: Side, value: Stick) => (side === 'left' ? sink.setLeft(value) : sink.setRight(value));
  const pending = (t: Thumb) => !t.dragging && !t.held && !t.dual;
  function commitDual() {
    candidate = null; lastRightTap = -Infinity; dualOn = true;
    for (const t of [thumbs.left, thumbs.right]) if (t) t.dual = true;
    sink.setHeld('DUAL', true); sink.pulse('DUAL'); onFeedback('left', 'BOTH'); onFeedback('right', 'BOTH');
  }
  function refreshStick(thumb: Thumb) {
    // A resting thumb sends nothing, so a tap or hold never nudges the character.
    if (!thumb.dragging && !thumb.held && !thumb.dual) return setStick(thumb.side, zero);
    setStick(thumb.side, normalizeStick(thumb.x - thumb.ox, thumb.y - thumb.oy, config.stickRadius));
  }
  function endDualIfIdle() { if (dualOn && !thumbs.left?.dual && !thumbs.right?.dual) { dualOn = false; sink.setHeld('DUAL', false); } }
  return {
    down(id: number, x: number, y: number, t: number, surfaceWidth: number) {
      const side: Side = x < surfaceWidth / 2 ? 'left' : 'right';
      if (thumbs[side]) return false; // one thumb per side; extra fingers are ignored
      const thumb: Thumb = { id, side, ox: x, oy: y, x, y, t0: t, dragging: false, held: false, dual: false, superCandidate: false };
      thumbs[side] = thumb;
      const other = thumbs[side === 'left' ? 'right' : 'left'];
      if (other && pending(other) && t - other.t0 < config.holdMs) {
        candidate = { since: t }; lastRightTap = -Infinity;
      }
      // A second short tap upgrades the two-tap sequence to SUPER.
      if (side === 'right' && !candidate && t - lastRightTap <= config.doubleTapMs) {
        thumb.superCandidate = true; lastRightTap = -Infinity;
      }
      return true;
    },
    move(id: number, x: number, y: number) {
      const thumb = thumbs.left?.id === id ? thumbs.left : thumbs.right?.id === id ? thumbs.right : null;
      if (!thumb) return;
      thumb.x = x; thumb.y = y;
      if (!thumb.dragging && Math.hypot(x - thumb.ox, y - thumb.oy) > config.moveSlop) {
        thumb.dragging = true; candidate = null; // moving both thumbs at once is play, not a combo
        if (thumb.side === 'right') { lastRightTap = -Infinity; thumb.superCandidate = false; } // looking around is not a tap
      }
      refreshStick(thumb);
    },
    up(id: number, t: number) {
      const thumb = thumbs.left?.id === id ? thumbs.left : thumbs.right?.id === id ? thumbs.right : null;
      if (!thumb) return;
      if (candidate && !thumb.dragging) commitDual(); else candidate = null;
      thumbs[thumb.side] = null; setStick(thumb.side, zero);
      if (thumb.dual) return endDualIfIdle();
      if (thumb.held) { sink.setHeld(holdButton(thumb.side), false); return; }
      if (thumb.superCandidate) {
        if (!thumb.dragging && t - thumb.t0 < config.tapMs) { sink.pulse('SUPER'); onFeedback('right', 'SUPER'); }
        return;
      }
      if (thumb.dragging || t - thumb.t0 >= config.tapMs) return;
      if (thumb.side === 'left') { sink.pulse('UTILITY'); onFeedback('left', 'TAP'); return; }
      lastRightTap = t; sink.pulse('SHOOT'); onFeedback('right', 'SHOOT');
    },
    // Drives holds from a clock instead of setTimeout, so it behaves identically in tests and on a phone.
    tick(t: number) {
      if (candidate && t - candidate.since >= config.dualConfirmMs) commitDual();
      if (candidate) return; // zoom and super wait until we know whether this is a two-thumb press
      for (const thumb of [thumbs.left]) {
        if (thumb && pending(thumb) && t - thumb.t0 >= config.holdMs) {
          thumb.held = true; sink.setHeld(holdButton(thumb.side), true); onFeedback(thumb.side, holdButton(thumb.side));
        }
      }
    },
    cancel() {
      thumbs.left = thumbs.right = null; lastRightTap = -Infinity; dualOn = false; candidate = null;
      sink.setLeft(zero); sink.setRight(zero);
      for (const b of ['ZOOM', 'SUPER', 'DUAL'] as const) sink.setHeld(b, false);
    },
    thumbs: () => thumbs,
  };
}
export type Gestures = ReturnType<typeof createGestures>;
