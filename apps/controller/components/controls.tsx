'use client';
import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import { createGestures, gestureConfig, type Gestures, type Side } from '../lib/gestures';
import type { InputSource } from '../lib/input';

const FLASH_MS = 520;
const names: Record<string, string> = { ZOOM: 'Focus', SUPER: 'Super', SHOOT: 'Shoot', TAP: 'Dash', BOTH: 'Both thumbs' };

// The whole screen is the control. Each half follows its own thumb; there is no fixed button to find.
export function PlaySurface({ input, disabled, haptics, stickRadius }: { input: InputSource; disabled: boolean; haptics: boolean; stickRadius: number }) {
  const hapticsRef = useRef(haptics); hapticsRef.current = haptics;
  const surface = useRef<HTMLDivElement>(null);
  const gestures = useRef<Gestures | null>(null);
  const flash = useRef<Record<Side, { label: string; until: number }>>({ left: { label: '', until: 0 }, right: { label: '', until: 0 } });
  const parts = useRef<Record<Side, { zone: HTMLElement | null; stick: HTMLElement | null; knob: HTMLElement | null; label: HTMLElement | null }>>({
    left: { zone: null, stick: null, knob: null, label: null }, right: { zone: null, stick: null, knob: null, label: null },
  });

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    // Safari can start its native edit callout before the long press reaches the game.
    const suppressNativeEdit = (event: Event) => { if (event.cancelable) event.preventDefault(); };
    element.addEventListener('touchstart', suppressNativeEdit, { passive: false });
    element.addEventListener('selectstart', suppressNativeEdit);
    return () => {
      element.removeEventListener('touchstart', suppressNativeEdit);
      element.removeEventListener('selectstart', suppressNativeEdit);
    };
  }, []);

  useEffect(() => {
    const engine = createGestures(input, (side, label) => {
      flash.current[side] = { label, until: performance.now() + FLASH_MS };
      if (hapticsRef.current && (label !== 'BOTH' || side === 'left')) navigator.vibrate?.(label === 'ZOOM' || label === 'SUPER' ? 24 : 12);
    });
    gestures.current = engine;
    let frame = 0;
    function render(now: number) {
      engine.tick(now);
      for (const side of ['left', 'right'] as const) {
        const el = parts.current[side], thumb = engine.thumbs()[side];
        if (!el.stick || !el.knob || !el.label || !el.zone) continue;
        const flashing = flash.current[side].until > now ? flash.current[side].label : '';
        const state = thumb?.held ? (side === 'left' ? 'ZOOM' : 'SUPER') : flashing || (thumb?.dragging ? (side === 'left' ? 'MOVE' : 'LOOK') : '');
        el.label.textContent = names[state] ?? (state === 'MOVE' ? 'Move' : state === 'LOOK' ? 'Aim' : '');
        el.zone.dataset.state = thumb ? 'down' : flashing ? 'flash' : 'idle';
        el.zone.dataset.gesture = state;
        if (thumb) {
          const r = gestureConfig.stickRadius;
          const dx = thumb.x - thumb.ox, dy = thumb.y - thumb.oy, d = Math.hypot(dx, dy) || 1, k = Math.min(d, r) / d;
          const zone = el.zone.getBoundingClientRect(); // the stick lives inside its zone, so position it relative to the zone
          el.stick.style.transform = `translate(${thumb.ox - zone.left}px, ${thumb.oy - zone.top}px)`;
          el.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        }
      }
      frame = requestAnimationFrame(render);
    }
    frame = requestAnimationFrame(render);
    const release = () => { engine.cancel(); input.reset(); };
    const hidden = () => { if (document.hidden) release(); };
    window.addEventListener('blur', release); document.addEventListener('visibilitychange', hidden);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('blur', release); document.removeEventListener('visibilitychange', hidden); engine.cancel(); };
  }, [input]);
  useEffect(() => { if (disabled) { gestures.current?.cancel(); input.reset(); } }, [disabled, input]);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (disabled) return;
    e.preventDefault();
    // The surface fills the viewport, so client coordinates are surface coordinates.
    if (gestures.current?.down(e.pointerId, e.clientX, e.clientY, performance.now(), e.currentTarget.getBoundingClientRect().width)) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic or already-ended pointer */ }
    }
  }
  function move(e: PointerEvent<HTMLDivElement>) { e.preventDefault(); gestures.current?.move(e.pointerId, e.clientX, e.clientY); }
  function up(e: PointerEvent<HTMLDivElement>) { gestures.current?.up(e.pointerId, performance.now()); }
  function cancel(e: PointerEvent<HTMLDivElement>) { gestures.current?.up(e.pointerId, Number.POSITIVE_INFINITY); }

  const zone = (side: Side) => (
    <div className={`zone zone-${side}`} data-state="idle" ref={el => { parts.current[side].zone = el; }}>
      <div className="zone-rest" aria-hidden="true"><span className="rest-ring" /><span className="rest-glyph">{side === 'left' ? 'L' : 'R'}</span></div>
      <ul className="zone-hints">
        {side === 'left'
          ? <><li><b>Drag</b> move</li><li><b>Hold</b> focus</li><li><b>Tap</b> dash</li></>
          : <><li><b>Drag</b> aim, let go to fire</li><li><b>Tap</b> shoot</li><li><b>Double tap</b> super</li></>}
      </ul>
      <div className="stick" ref={el => { parts.current[side].stick = el; }}><span className="stick-base" /><span className="stick-knob" ref={el => { parts.current[side].knob = el; }} /></div>
      <span className="zone-label" ref={el => { parts.current[side].label = el; }} />
    </div>
  );
  return (
    <div className={`surface ${disabled ? 'disabled' : ''}`} ref={surface} style={{ '--r': `${stickRadius}px` } as CSSProperties} data-testid="play-surface" role="application" aria-label="Controller. Left thumb moves, right thumb aims."
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel}>
      {zone('left')}{zone('right')}
      <div className="both-hint" aria-hidden="true">Both thumbs at once</div>
    </div>
  );
}
