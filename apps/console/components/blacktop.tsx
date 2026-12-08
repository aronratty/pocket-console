'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  createMatch, makeBot, SCORE_CAP, SCORE_TO_WIN, SHOT_CLOCK, shotWindow, stepMatch, TEAMS,
  type CourtEvent, type CourtInput, type Match, type Side,
} from '../lib/blacktop';
import { createCourt } from '../lib/blacktop-court';
import type { ConsoleState } from '../lib/use-console';
import { soundOn, setSound, soundContext, unlockSound } from '../lib/system-audio';
import { CursorLayer } from './cursor';

export type BlacktopSeat = { id: string; name: string; bot?: boolean; keyboard?: boolean };
type Phase = 'intro' | 'play' | 'pause' | 'reconnect' | 'finished' | 'error';
type Display = {
  score: Match['score']; clock: number; ball: Side | null; possession: Side; check: boolean;
  shooting: number | null; center: number; window: number; clear: boolean;
  quality: string; notice: string; winner: Side | null; pressure: number; hint: string;
};
const initial: Display = {
  score: [0, 0], clock: SHOT_CLOCK, possession: 0, ball: 0, check: true, shooting: null,
  center: .62, window: .16, clear: false, quality: '', notice: '', winner: null, pressure: 0, hint: '',
};
const gameKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight']);
const theme = (side: Side) => ({ '--hooper': TEAMS[side].color }) as CSSProperties;

function playCue(audio: AudioContext | null, event: CourtEvent | null) {
  if (!audio || audio.state !== 'running' || !event) return;
  const notes = event === 'swish' ? [440, 587, 784] : event === 'rim' ? [175, 114] : event === 'shoot' ? [154] : [258, 195];
  notes.forEach((frequency, index) => {
    const at = audio.currentTime + index * .065;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = event === 'swish' ? 'sine' : 'triangle';
    tone.frequency.setValueAtTime(frequency, at);
    tone.frequency.exponentialRampToValueAtTime(frequency * .77, at + .12);
    volume.gain.setValueAtTime(.0001, at);
    volume.gain.exponentialRampToValueAtTime(event === 'shoot' ? .055 : .17, at + .012);
    volume.gain.exponentialRampToValueAtTime(.0001, at + .15);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + .16);
    tone.onended = () => { tone.disconnect(); volume.disconnect(); };
  });
}

export function Blacktop({
  state, seats, cursorSpeed, onLobby, onHome, onFullscreen, fullscreen, onSystem, systemPanel,
}: {
  onSystem: (panel: 'controllers' | 'settings') => void; systemPanel: boolean;
  state: ConsoleState; seats: [BlacktopSeat, BlacktopSeat]; cursorSpeed: number;
  onLobby: () => void; onHome: () => void; onFullscreen: (trusted: boolean) => void; fullscreen: boolean;
}) {
  const systemPanelRef = useRef(systemPanel); systemPanelRef.current = systemPanel;
  const canvas = useRef<HTMLCanvasElement>(null);
  const meter = useRef<HTMLDivElement>(null);
  const tags = useRef<(HTMLDivElement | null)[]>([]);
  const [display, setDisplay] = useState<Display>(initial);
  const [phase, setPhase] = useState<Phase>('intro');
  const [soundEnabled, setSoundEnabled] = useState(false);
  const audible = useRef(false);
  const actions = useRef<{ pause: () => void; replay: () => void; skip: () => void } | null>(null);
  const roster = useRef(state.controllers);
  roster.current = state.controllers;
  const { inputs, presses } = state;
  const keyboard = !!seats[0].keyboard;
  const missing = seats.filter(seat => !seat.bot && !seat.keyboard && !state.controllers.some(phone => phone.controllerId === seat.id && phone.connected));

  useEffect(() => { const sync = () => { audible.current = soundOn(); setSoundEnabled(soundOn()); }; sync(); window.addEventListener('pocket-sound', sync); return () => window.removeEventListener('pocket-sound', sync); }, []);
  async function toggleSound() {
    await unlockSound(); setSound(!soundOn());
    if (soundOn()) playCue(soundContext(), 'shoot');
  }

  useEffect(() => {
    if (!canvas.current) return;
    let court: ReturnType<typeof createCourt>;
    try { court = createCourt(canvas.current); }
    catch { setPhase('error'); return; }
    const keys = new Set<string>();
    const botInput = makeBot();
    let match = createMatch(), opening: Side = 0, mode: Phase = 'intro';
    let intro = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? .1 : 3.2;
    let streak = [0, 0], lastShooter: Side = 0;
    let last = performance.now(), lastHud = -Infinity, frame = 0, lastEvent = 0;
    let keyAction = false, keySprint = false;

    function coach(window: ReturnType<typeof shotWindow>) {
      const ball = match.ball;
      if (match.check > 0) return '';
      if (ball.kind === 'loose') return 'Loose ball. Grab it';
      if (ball.kind === 'flight') return 'In the air';
      if (seats[match.possession].bot) return 'Tap to steal, or jump to block';
      if (match.mustClear) return 'Dribble back past the arc';
      if (match.shooting !== null) return 'Tap again in the green for a perfect shot';
      const look = window.pressure < .25 ? 'Open look' : window.pressure < .6 ? 'Hand in your face' : 'Heavily contested';
      return `Tap to shoot · ${look}`;
    }
    function publish(now: number) {
      const window = shotWindow(match, match.players[match.possession]);
      setDisplay({
        score: [...match.score], clock: Math.ceil(match.clock), possession: match.possession,
        ball: match.ball.kind === 'held' ? match.ball.side : null, check: match.check > 0,
        shooting: match.shooting, center: window.center, window: window.halfWidth, clear: match.mustClear,
        notice: match.noticeLeft > 0 && match.notice !== 'Check ball' ? (match.event === 'swish' && streak[lastShooter] >= 3 ? 'On fire · 3 straight makes' : match.notice === 'Blocked' ? 'Block!' : match.notice.startsWith('Steal') ? 'Steal!' : match.notice) : '', winner: match.winner,
        quality: match.event === 'shoot' && match.noticeLeft > 0 ? (match.notice === 'Perfect release' ? 'Perfect' : ['Clean release','Nice shot'].includes(match.notice) ? 'Good' : ['Early','Late'].includes(match.notice) ? match.notice : 'Auto') : '',
        pressure: window.pressure, hint: coach(window),
      });
      lastHud = now;
    }

    function canPlay() {
      return seats.every(seat => seat.bot || seat.keyboard || roster.current.some(phone => phone.controllerId === seat.id && phone.connected));
    }
    function release() { keys.clear(); keyAction = false; keySprint = false; }
    function setMode(next: Phase) {
      mode = next;
      release();
      presses.current.length = 0;
      setPhase(next);
      publish(performance.now());
    }
    function pause() {
      if (mode === 'intro') { intro = 0; setMode('play'); }
      else if (mode === 'play') setMode('pause');
      else if ((mode === 'pause' || mode === 'reconnect') && canPlay()) setMode('play');
    }
    function replay() {
      if (mode !== 'finished' || !canPlay()) return;
      opening = opening === 0 ? 1 : 0;
      match = createMatch(opening);
      lastEvent = 0; streak = [0, 0];
      setMode('play');
    }

    const skip = () => { intro = 0; court.skip(); if (mode === 'intro') setMode('play'); };
    const keyDown = (event: KeyboardEvent) => {
      if (systemPanelRef.current) return;
      if (mode === 'intro' && (event.code === 'Space' || event.code === 'Enter')) { event.preventDefault(); skip(); return; }
      if (event.code === 'Escape') { if (!event.repeat) pause(); return; }
      if (!keyboard || !gameKeys.has(event.code) || mode !== 'play') return;
      event.preventDefault();
      keys.add(event.code);
      if (event.repeat) return;
      if (event.code === 'Space') keyAction = true;
      if (event.code.startsWith('Shift')) keySprint = true;
    };
    const keyUp = (event: KeyboardEvent) => { keys.delete(event.code); };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', release);
    actions.current = { pause, replay, skip };
    presses.current.length = 0;

    function gather(seat: BlacktopSeat, events: typeof presses.current, now: number): CourtInput {
      if (seat.bot) return botInput(match);
      if (seat.keyboard) {
        const action = keyAction, sprint = keySprint;
        keyAction = false; keySprint = false;
        return {
          move: court.move({
            x: Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft')),
            z: Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp')),
          }),
          action, sprint,
        };
      }
      const snapshot = inputs.current.get(seat.id);
      const stick = snapshot && now - snapshot.receivedAt < 280 ? snapshot.leftStick : undefined;
      let action = false, sprint = false;
      for (const event of events) {
        if (event.controllerId !== seat.id) continue;
        if (event.button === 'SHOOT') action = true; // the second tap of a double tap arrives as SUPER and is ignored here
        if (event.button === 'UTILITY') sprint = true;
      }
      return { move: court.move({ x: stick?.x ?? 0, z: stick?.y ?? 0 }), action, sprint };
    }

    function loop(now: number) {
      const dt = Math.min(.06, Math.max(.001, (now - last) / 1000));
      last = now;
      if (mode === 'intro') {
        intro = Math.max(0, intro - dt);
        const events = presses.current.splice(0);
        const primary = roster.current.find(phone => phone.connected && phone.isPrimary);
        if (!intro || events.some(event => event.controllerId === primary?.controllerId && event.button === 'UTILITY')) skip();
      }
      if (mode === 'play') {
        if (!canPlay()) setMode('reconnect');
        else {
          const events = presses.current.splice(0);
          const primary = roster.current.find(phone => phone.connected && phone.isPrimary) ?? roster.current.find(phone => phone.connected);
          if (events.some(event => event.controllerId === primary?.controllerId && event.button === 'DUAL')) pause();
          else {
            if (events.some(event => event.button === 'UTILITY')) court.skip();
            stepMatch(match, [gather(seats[0], events, now), gather(seats[1], events, now)], dt);
            if (match.eventId !== lastEvent) {
              lastEvent = match.eventId;
              if (match.ball.kind === 'flight') lastShooter = match.ball.shot.side;
              if (match.event === 'swish') streak[lastShooter]++;
              if (match.event === 'rim') streak[lastShooter] = 0;
              if (audible.current) playCue(soundContext(), match.event);
            }
            if (match.winner !== null) setMode('finished');
          }
        }
      }
      court.render(match, mode === 'play' || mode === 'intro' ? dt : 0, intro);
      for (const player of match.players) {
        const point = court.project(player.x, .05, player.z);
        const tag = tags.current[player.side];
        if (tag) { tag.style.left = `${point.x}%`; tag.style.top = `${point.y}%`; tag.style.visibility = point.visible ? 'visible' : 'hidden'; }
      }
      const shooter = match.players[match.possession];
      const anchor = court.project(shooter.x + .65, 2.3, shooter.z);
      if (meter.current) { meter.current.style.left = `${anchor.x}%`; meter.current.style.top = `${anchor.y}%`; }
      if (mode === 'play' && now - lastHud >= (match.shooting === null ? 80 : 20)) publish(now);
      frame = requestAnimationFrame(loop);
    }
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      actions.current = null;
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', release);
      court.dispose();
    };
  }, [inputs, keyboard, presses, seats]);

  const offense = display.ball;
  const playerNames = seats.map((seat, side) => seat.bot ? 'Rival bot' : seat.keyboard ? 'You' : seat.name || TEAMS[side].name);
  return <section className="blacktop-game" aria-label="Blacktop one-on-one basketball">
    <header className="blacktop-header">
      <div className="blacktop-lockup"><b>Blacktop<span> / </span>1v1</b><small>Pocket Arena · Live</small></div>
      <div className="blacktop-board" aria-label="Scoreboard">
        <div className="blacktop-score" style={theme(0)}><span>{display.possession === 0 ? '▸ ' : ''}GLD<small>{playerNames[0]}</small></span><b aria-label={`Gold score ${display.score[0]}`}>{display.score[0]}</b></div>
        <div className={`blacktop-clock${display.clock <= 4 ? ' clock-low' : ''}`}><small>SHOT CLOCK</small><strong>{String(display.clock).padStart(2, '0')}</strong></div>
        <div className="blacktop-score" style={theme(1)}><b aria-label={`Mint score ${display.score[1]}`}>{display.score[1]}</b><span>MNT{display.possession === 1 ? ' ◂' : ''}<small>{playerNames[1]}</small></span></div>
      </div>
      <div className="blacktop-actions">
        <button data-target onClick={() => void toggleSound()} aria-pressed={soundEnabled}>{soundEnabled ? 'Sound on' : 'Sound off'}</button>
        <button data-target onClick={event => onFullscreen(event.isTrusted)}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
        <button data-target onClick={() => actions.current?.pause()} aria-keyshortcuts="Escape">Pause</button>
      </div>
    </header>
    <div className="blacktop-field">
      <canvas ref={canvas} aria-hidden="true" />
      {playerNames.map((name, side) => <div className="blacktop-name" key={side} ref={element => { tags.current[side] = element; }} style={theme(side as Side)}>{name}<small>{display.possession === side ? 'OFFENSE' : 'DEFENSE'}</small></div>)}
      <div className="blacktop-possession" style={theme(display.possession)}>
        <span>{TEAMS[display.possession].name}</span>
        <b>{display.check ? 'Check ball' : offense === null ? 'Ball live' : display.clear ? 'Clear the arc' : 'On offense'}</b>
        {display.hint && <em className={display.pressure > .6 ? 'tight' : display.pressure < .25 ? 'open' : ''}>{display.hint}</em>}
      </div>
      {display.notice && phase === 'play' && <div className={`blacktop-call${display.notice.startsWith('+') ? ' blacktop-made' : ''}`} role="status">{display.notice}</div>}
      {(display.shooting !== null || display.quality) && phase === 'play' && <div ref={meter} className="blacktop-meter" style={theme(display.possession)} aria-label="Shot timing">
        <header><b>{playerNames[display.possession]} shooting</b><span>{keyboard && display.possession === 0 ? 'Space in the green, or let it go' : 'Tap in the green, or let it go'}</span></header>
        <div className={`blacktop-meter-track${display.quality ? ' released' : ''}`}>
          <i style={{ bottom: `${(display.center - display.window) * 100}%`, height: `${display.window * 200}%` }} />
          <em style={{ bottom: `${Math.min(1, display.shooting ?? display.center) * 100}%` }} />
        </div>
        {display.quality && <strong className={`release-quality quality-${display.quality.toLowerCase()}`}>{display.quality}</strong>}
      </div>}
    </div>
    <footer className="blacktop-footer">
      <span>{keyboard ? 'WASD move (dribbling is automatic) · Space shoots, or steals and blocks · Shift bursts · Esc pauses' : 'Left drag moves (dribbling is automatic) · Right tap shoots, or steals and blocks · Left tap bursts · Both thumbs quick menu'}</span>
      <span>First to {SCORE_TO_WIN}, win by 2 · {SCORE_CAP} cap</span>
    </footer>
    {phase === 'intro' && <div className="blacktop-intro">
      <span>POCKET SPORTS PRESENTS</span><h1>BLACKTOP <i>1v1</i></h1>
      <div><b>{playerNames[0]}</b><em>VS</em><b>{playerNames[1]}</b></div>
      <p>Check ball. Your court. Your moment.</p>
      <button data-target onClick={() => actions.current?.skip()}>Skip intro · Left tap / Enter</button>
    </div>}
    {phase !== 'play' && phase !== 'intro' && <div className="blacktop-overlay">
      <section className="blacktop-dialog" role="dialog" aria-modal="true" aria-label="Blacktop match menu" style={theme(display.winner ?? 0)}>
        <span className="blacktop-kicker">{phase === 'finished' ? 'FINAL SCORE' : 'BLACKTOP 1V1'}</span>
        <h1>{phase === 'finished' && display.winner !== null ? `${playerNames[display.winner]} wins` : phase === 'reconnect' ? 'Controller disconnected' : phase === 'error' ? '3D unavailable' : 'Quick resume'}</h1>
        <p>{phase === 'error' ? 'This browser could not start WebGL.' : missing.length ? `Reconnect ${missing.map(seat => seat.name).join(' and ')} to continue.` : phase === 'finished' ? `${playerNames[0]} ${display.score[0]} · ${playerNames[1]} ${display.score[1]}` : 'Resume when both players are ready.'}</p>
        <div className="blacktop-dialog-actions">
          {(phase === 'pause' || phase === 'reconnect') && <button data-target className="blacktop-primary" disabled={!!missing.length} onClick={() => actions.current?.pause()}>Resume</button>}
          {phase === 'finished' && <button data-target className="blacktop-primary" disabled={!!missing.length} onClick={() => actions.current?.replay()}>Rematch</button>}
          <button data-target onClick={() => onSystem('controllers')}>Controllers</button>
          <button data-target onClick={() => onSystem('settings')}>Settings</button>
          <button data-target onClick={onLobby}>Mode select</button>
          <button data-target onClick={onHome}>Quit to Home</button>
        </div>
      </section>
    </div>}
    {!systemPanel && phase !== 'play' && phase !== 'intro' && <CursorLayer state={state} onHome={() => actions.current?.pause()} speed={cursorSpeed} />}
  </section>;
}
