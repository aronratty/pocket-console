'use client';
import { useEffect, useRef } from 'react';
import { CURSOR_SPEED, playerColors } from '../lib/mapping';
import { scrollAtEdge } from '../lib/carousel';
import type { ConsoleState } from '../lib/use-console';

// The primary controller's thumbs drive one cursor that can reach everything on screen.
// Anything marked data-target is selectable; a left-thumb tap clicks it, both thumbs go home.
export function CursorLayer({ state, onHome, speed }: { state: ConsoleState; onHome: () => void; speed: number }) {
  const speedRef = useRef(speed); speedRef.current = speed;
  const cursor = useRef<HTMLDivElement>(null);
  const position = useRef({ x: 0, y: 0, ready: false });
  const primary = state.controllers.find(c => c.isPrimary && c.connected);
  const primaryRef = useRef(primary); primaryRef.current = primary;
  const home = useRef(onHome); home.current = onHome;
  useEffect(() => {
    let strength = 0;
    let frame = 0, last = performance.now(), hover: Element | null = null, idleSince = last;
    function loop(now: number) {
      const dt = Math.min((now - last) / 1000, 0.05); last = now;
      const me = primaryRef.current, el = cursor.current, pos = position.current;
      if (!pos.ready) { pos.x = window.innerWidth / 2; pos.y = window.innerHeight / 2; pos.ready = true; }
      const input = me ? state.inputs.current.get(me.controllerId) : undefined;
      strength = 0;
      if (input && now - input.receivedAt < 300) {
        // Use whichever thumb is pushed harder; a response curve keeps small nudges precise.
        const l = input.leftStick, r = input.rightStick, s = Math.hypot(l.x, l.y) > Math.hypot(r.x, r.y) ? l : r;
        const m = Math.hypot(s.x, s.y); strength = m;
        if (m > 0) { const px = CURSOR_SPEED * speedRef.current * m ** 1.6 / m; pos.x += s.x * px * dt; pos.y += s.y * px * dt; idleSince = now; }
        pos.x = Math.max(0, Math.min(window.innerWidth - 1, pos.x)); pos.y = Math.max(0, Math.min(window.innerHeight - 1, pos.y));
      }
      // A gentle near-edge attraction at low stick speed; full deflection always escapes.
      if (me && strength > .02 && strength < .62) {
        let nearest: DOMRect | null = null, distance = 23;
        for (const candidate of document.querySelectorAll<HTMLElement>('[data-target]:not(:disabled)')) {
          if (candidate.closest('[inert]')) continue;
          const r = candidate.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          const x = Math.max(r.left + 5, Math.min(r.right - 5, pos.x)), y = Math.max(r.top + 5, Math.min(r.bottom - 5, pos.y));
          const d = Math.hypot(x - pos.x, y - pos.y);
          if (d > 0 && d < distance && candidate.contains(document.elementFromPoint(x,y))) { distance = d; nearest = r; }
        }
        if (nearest) { const pull = 1 - Math.exp(-dt * 9); pos.x += (Math.max(nearest.left + 6, Math.min(nearest.right - 6, pos.x)) - pos.x) * pull; pos.y += (Math.max(nearest.top + 6, Math.min(nearest.bottom - 6, pos.y)) - pos.y) * pull; }
      }
      const underCursor = document.elementFromPoint(pos.x, pos.y);
      const candidate = underCursor?.closest('[data-target]') ?? null;
      const target = candidate?.matches(':disabled') || candidate?.closest('[inert]') ? null : candidate;
      if (me) {
        const rail = document.querySelector<HTMLElement>('[data-edge-scroll]');
        if (rail) {
          const bounds = rail.getBoundingClientRect();
          const insideX = Math.max(bounds.left + 1, Math.min(bounds.right - 1, pos.x));
          if (rail.contains(document.elementFromPoint(insideX, pos.y))) scrollAtEdge(rail, insideX, dt);
        }
      }
      if (target !== hover) { hover?.removeAttribute('data-hover'); target?.setAttribute('data-hover', ''); hover = target; if (target && now - idleSince < 500) window.dispatchEvent(new CustomEvent('pocket-focus', { detail: target })); }
      for (const press of state.presses.current.splice(0)) {
        if (press.controllerId !== me?.controllerId) continue;
        idleSince = now;
        if (press.button === 'UTILITY') {
          el?.classList.remove('click'); void el?.offsetWidth; el?.classList.add('click');
          (hover as HTMLElement | null)?.click();
        }
        if (press.button === 'DUAL') home.current();
      }
      if (el) {
        el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
        el.style.opacity = me ? (now - idleSince > 6000 ? '.35' : '1') : '0';
        el.style.setProperty('--cursor', playerColors[(me?.playerSlot ?? 1) - 1]);
        el.dataset.over = hover ? 'yes' : 'no';
      }
      frame = requestAnimationFrame(loop);
    }
    frame = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(frame); hover?.removeAttribute('data-hover'); };
  }, [state.inputs, state.presses]);
  return <div className="cursor" ref={cursor} aria-hidden="true"><svg viewBox="0 0 28 34" width="28" height="34"><path d="M3 2 L3 26 L9.5 20.5 L14 31 L18.5 29 L14 18.8 L23 18.8 Z" /></svg><i /></div>;
}
