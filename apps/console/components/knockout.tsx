'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createArena } from '../lib/knockout-arena';
import {
  AMMO_MAX, COUNTDOWN, ROUND_SECONDS, TEAM_COLORS, TEAM_NAMES, WINS_NEEDED,
  createRound, roundWinner, stepRound, type Input, type Mode, type Seat, type Team,
} from '../lib/knockout';
import type { ConsoleState } from '../lib/use-console';
import { CursorLayer } from './cursor';

type Phase = 'playing' | 'paused' | 'round' | 'match' | 'error';
type Score = [number, number];
type FighterHud = { id: string; hp: number; energy: number; ammo: number; hit: boolean; connected: boolean };
type Hud = { time: number; fighters: FighterHud[]; phase: Phase; score: Score; number: number; winner: Team | null };
const initialHud: Hud = { time: -COUNTDOWN, fighters: [], phase: 'playing', score: [0, 0], number: 1, winner: null };
const keyboardKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight']);
const teamStyle = (team: Team) => ({ '--team': TEAM_COLORS[team] }) as CSSProperties;

export function Knockout({
  state, seats, mode, onLobby, onHome, cursorSpeed, onFullscreen, fullscreen, onSystem, systemPanel,
}: {
  onSystem: (panel: 'controllers' | 'settings') => void; systemPanel: boolean;
  state: ConsoleState; seats: Seat[]; mode: Mode; onLobby: () => void; onHome: () => void;
  cursorSpeed: number; onFullscreen: (trusted: boolean) => void; fullscreen: boolean;
}) {
  const systemPanelRef = useRef(systemPanel); systemPanelRef.current = systemPanel;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState<Hud>(initialHud);
  const controls = useRef<{ pause: () => void; advance: () => void } | null>(null);
  const controllers = useRef(state.controllers);
  controllers.current = state.controllers;
  const { inputs, presses } = state;

  useEffect(() => {
    if (!canvas.current) return;
    let arena: ReturnType<typeof createArena>;
    try { arena = createArena(canvas.current); }
    catch { setHud({ ...initialHud, phase: 'error' }); return; }

    const humans = seats.filter(seat => !seat.bot);
    const viewIds = humans.map(seat => seat.id);
    const keyboard = viewIds.includes('keyboard');
    let round = createRound(seats, 1), number = 1, score: Score = [0, 0], winner: Hud['winner'] = null;
    let resumePhase: Phase = 'playing';
    let phase: Phase = 'playing', last = performance.now(), lastHud = -Infinity, frame = 0;
    const keys = new Set<string>();
    // The mouse aims from the middle of the screen, where your brawler is, toward the pointer.
    const mouse = { x: 0, z: 0, inside: false };
    let useSuper = false, dash = false, mouseFocus = false, mouseFire = false, quick = false;
    // Phones: dragging the right thumb aims, and letting go fires. This remembers who is mid-aim.
    const aiming = new Map<string, { since: number }>();
    const board = canvas.current;

    function publish(now: number) {
      lastHud = now;
      setHud({
        time: round.time, phase, score: [...score], number, winner,
        fighters: round.fighters.map(fighter => ({
          id: fighter.id, hp: Math.ceil(fighter.hp), energy: Math.floor(fighter.energy), ammo: fighter.ammo,
          hit: fighter.hit > 0,
          connected: fighter.bot || fighter.id === 'keyboard' || controllers.current.some(phone => phone.controllerId === fighter.id && phone.connected),
        })),
      });
    }

    function releaseKeys() {
      keys.clear();
      useSuper = false; dash = false; quick = false;
      mouseFocus = false; mouseFire = false;
      mouse.inside = false;
      aiming.clear();
    }

    function pause() {
      if (phase === 'error') return;
      if (phase === 'paused') phase = resumePhase;
      else { resumePhase = phase; phase = 'paused'; }
      releaseKeys();
      presses.current.length = 0;
      publish(performance.now());
    }

    function advance() {
      if (phase === 'match') { number = 1; score = [0, 0]; }
      else if (phase === 'round') number++;
      else return;
      round = createRound(seats, number);
      phase = 'playing';
      winner = null;
      presses.current.length = 0;
      releaseKeys();
      publish(performance.now());
    }

    const keyDown = (event: KeyboardEvent) => {
      if (systemPanelRef.current) return;
      if (event.code === 'Escape') { if (!event.repeat) pause(); return; }
      if (!keyboard || phase !== 'playing' || !keyboardKeys.has(event.code)) return;
      event.preventDefault();
      keys.add(event.code);
      if (event.repeat) return;
      if (event.code === 'KeyQ') useSuper = true;
      if (event.code.startsWith('Shift')) dash = true;
    };
    const keyUp = (event: KeyboardEvent) => keys.delete(event.code);
    const mouseMove = (event: MouseEvent) => {
      if (!keyboard || phase !== 'playing') return;
      const box = board.getBoundingClientRect();
      mouse.x = event.clientX - (box.left + box.width / 2);
      mouse.z = event.clientY - (box.top + box.height * .56);
      mouse.inside = event.target === board;
    };
    const mouseDown = (event: MouseEvent) => {
      if (!keyboard || phase !== 'playing') return;
      if (event.button === 2) mouseFocus = true;
      if (event.button === 0) mouseFire = true;
    };
    const mouseUp = (event: MouseEvent) => {
      if (event.button === 2) mouseFocus = false;
      if (event.button === 0) mouseFire = false;
    };
    const contextMenu = (event: MouseEvent) => { if (keyboard) event.preventDefault(); };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', releaseKeys);
    window.addEventListener('mousemove', mouseMove);
    window.addEventListener('mouseup', mouseUp);
    board.addEventListener('mousedown', mouseDown);
    board.addEventListener('contextmenu', contextMenu);
    controls.current = { pause, advance };
    presses.current.length = 0;

    function simulate(now: number, dt: number) {
      const live = controllers.current.filter(phone => phone.connected);
      const primary = live.find(phone => phone.isPrimary) ?? live[0];
      const events = presses.current.splice(0);
      if (events.some(event => event.button === 'DUAL' && event.controllerId === primary?.controllerId)) {
        pause();
        return;
      }
      const snapshots = new Map<string, Input>();
      for (const seat of humans) {
        if (seat.id === 'keyboard') {
          const length = Math.hypot(mouse.x, mouse.z);
          snapshots.set(seat.id, {
            move: {
              x: Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft')),
              z: Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp')),
            },
            aim: mouse.inside && length > 40 ? { x: mouse.x / length, z: mouse.z / length } : undefined,
            fire: mouseFire || keys.has('Space'), quick,
            focus: mouseFocus || keys.has('KeyE'), super: useSuper, dash,
          });
          useSuper = false; dash = false; quick = false;
          continue;
        }
        if (!live.some(phone => phone.controllerId === seat.id)) continue;
        const lastInput = inputs.current.get(seat.id);
        const input = lastInput && now - lastInput.receivedAt < 280 ? lastInput : undefined;
        const actions = events.filter(event => event.controllerId === seat.id);
        const aim = { x: input?.rightStick.x ?? 0, z: input?.rightStick.y ?? 0 };
        const strength = Math.hypot(aim.x, aim.z);
        // Drag to aim, let go to fire: the shot goes where the brawler was last facing.
        let release = false;
        if (strength > .3 && !aiming.has(seat.id)) aiming.set(seat.id, { since: now });
        else if (strength < .12 && aiming.has(seat.id)) { release = now - aiming.get(seat.id)!.since > 60; aiming.delete(seat.id); }
        const supered = actions.some(action => action.button === 'SUPER');
        snapshots.set(seat.id, {
          move: { x: input?.leftStick.x ?? 0, z: input?.leftStick.y ?? 0 },
          aim, fire: release,
          quick: supered || actions.some(action => action.button === 'SHOOT'), // a tap auto-aims at the nearest brawler
          focus: input?.buttons.includes('ZOOM'),
          super: supered,
          dash: actions.some(action => action.button === 'UTILITY'),
        });
      }
      stepRound(round, snapshots, dt);
      const result = roundWinner(round);
      if (result !== undefined) {
        winner = result;
        if (result !== null) score[result]++;
        phase = score.some(value => value >= WINS_NEEDED) ? 'match' : 'round';
        publish(now);
      }
    }

    function loop(now: number) {
      const dt = Math.max(.001, Math.min((now - last) / 1000, .06));
      last = now;
      if (phase === 'playing') simulate(now, dt);
      arena.render(round, viewIds, phase === 'paused' ? 0 : dt);
      if (now - lastHud >= 85 && phase !== 'paused') publish(now);
      frame = requestAnimationFrame(loop);
    }
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      arena.dispose();
      controls.current = null;
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', releaseKeys);
      window.removeEventListener('mousemove', mouseMove);
      window.removeEventListener('mouseup', mouseUp);
      board.removeEventListener('mousedown', mouseDown);
      board.removeEventListener('contextmenu', contextMenu);
    };
  }, [inputs, presses, seats]);

  const humans = seats.filter(seat => !seat.bot);
  const keyboard = humans.some(seat => seat.id === 'keyboard');
  const inMenu = hud.phase !== 'playing';
  const alive = TEAM_NAMES.map((_, team) => seats.filter(seat => seat.team === team && (hud.fighters.find(f => f.id === seat.id)?.hp ?? 100) > 0).length);
  const seconds = Math.max(0, Math.ceil(ROUND_SECONDS - Math.max(0, hud.time)));

  return <section className="knockout" aria-label="Circuit Clash Knockout match">
    <header className="knockout-top">
      <div className="knockout-brand"><b>Circuit Clash</b><span>{mode === 'bots' ? 'Players vs bots' : 'Players vs players'}</span></div>
      <div className="knockout-score">
        <span style={teamStyle(0)}>{TEAM_NAMES[0]} <b>{hud.score[0]}</b><i className="round-crests" aria-label={`${hud.score[0]} round wins`}>{[0,1,2].map(i => <em key={i} data-won={hud.score[0] > i} />)}</i></span>
        <div><small>Round {hud.number}</small><strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong></div>
        <span style={teamStyle(1)}><b>{hud.score[1]}</b> {TEAM_NAMES[1]}<i className="round-crests" aria-label={`${hud.score[1]} round wins`}>{[0,1,2].map(i => <em key={i} data-won={hud.score[1] > i} />)}</i></span>
      </div>
      <div className="knockout-actions">
        <button data-target onClick={event => onFullscreen(event.isTrusted)}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
        {hud.phase === 'playing' && <button data-target onClick={() => controls.current?.pause()}>Pause</button>}
      </div>
    </header>
    <div className={`knockout-field${hud.time >= 0 && hud.time < .35 ? ' round-flash' : ''}`}>
      <canvas ref={canvas} aria-hidden="true" />
      <div className={`knockout-panes knockout-panes-${humans.length}`}>
        {humans.map(seat => {
          const player = hud.fighters.find(fighter => fighter.id === seat.id);
          const hp = player?.hp ?? 100, energy = player?.energy ?? 60, ammo = player?.ammo ?? AMMO_MAX;
          const ready = energy >= 100;
          return <div className={`knockout-pane${player?.hit ? ' was-hit' : ''}`} key={seat.id} style={teamStyle(seat.team)}>
            <div className="fighter-id" data-testid={`knockout-player-${seat.slot}`}><b>{seat.id === 'keyboard' ? 'YOU' : `P${seat.slot}`}</b>{TEAM_NAMES[seat.team]}</div>
            {player?.connected === false && <div className="fighter-status">Controller disconnected</div>}
            {hp === 0 && <div className="fighter-status knocked-out">KO!</div>}
            <div className="fighter-hp" aria-label={`Health ${hp}`}><i style={{ width: `${hp}%` }} /><b>{hp}</b></div>
            <div className="fighter-ammo" aria-label="Ammo">{Array.from({ length: AMMO_MAX }, (_, index) => <i key={index} style={{ '--fill': Math.max(0, Math.min(1, ammo - index)) } as CSSProperties} />)}</div>
            <div className={`fighter-super${ready ? ' super-ready' : ''}`} style={{ '--charge': `${energy * 3.6}deg` } as CSSProperties} aria-label={ready ? 'Super ready' : `Super ${energy} percent`}>
              <span>{ready ? 'Super' : `${energy}%`}</span>
            </div>
          </div>;
        })}
      </div>
      {hud.phase === 'playing' && hud.time < 0 && <div className="knockout-countdown"><span>Round {hud.number}</span><b>{Math.ceil(-hud.time)}</b></div>}
      {hud.phase === 'playing' && hud.time >= 0 && hud.time < .9 && <div className="knockout-fight" aria-hidden="true">Fight!</div>}
      {hud.phase === 'playing' && hud.time >= 24 && <div className="knockout-zone">Arena shrinking</div>}
    </div>
    <footer className="knockout-footer">
      <span>{keyboard ? 'WASD move · Mouse aims, click fires · Right click focus · Q Super · Shift dash' : 'Left drag move · Right drag aim, let go to fire · Right tap auto-aim · Double tap Super · Left tap dash · Left hold focus'}</span>
      <span><b>{alive[0]}</b> Tide alive <i>·</i> <b>{alive[1]}</b> Ember alive</span>
    </footer>
    {hud.phase === 'match' && <div className="clash-confetti" aria-hidden="true">{Array.from({length:36}, (_,i) => <i key={i} style={{left:`${i * 2.8}%`, '--delay': `${i % 8 * -.22}s`, '--confetti': ['#ffd23f','#3fb4ff','#ff6b4a'][i%3]} as CSSProperties} />)}</div>}
    {inMenu && <div className="knockout-overlay">
      <section className="knockout-dialog" role="dialog" aria-modal="true" aria-label="Match menu">
        <span className="knockout-kicker">{hud.phase === 'match' ? 'Match complete' : hud.phase === 'round' ? `Round ${hud.number} complete` : 'Circuit Clash'}</span>
        <h1>{hud.phase === 'paused' ? 'Quick resume' : hud.phase === 'error' ? '3D unavailable' : hud.winner === null ? 'Draw' : `${TEAM_NAMES[hud.winner]} wins`}</h1>
        {hud.phase === 'error' ? <p>This browser could not start WebGL. Try a browser with hardware acceleration enabled.</p> :
          <p>Tide {hud.score[0]} <i>·</i> Ember {hud.score[1]} · First to {WINS_NEEDED} round wins</p>}
        <div className="knockout-dialog-actions">
          {hud.phase === 'paused' && <button data-target className="knockout-primary" onClick={() => controls.current?.pause()}>Resume</button>}
          {(hud.phase === 'match' || hud.phase === 'round') &&
            <button data-target className="knockout-primary" onClick={() => controls.current?.advance()}>{hud.phase === 'match' ? 'Rematch' : 'Next round'}</button>}
          <button data-target onClick={() => onSystem('controllers')}>Controllers</button>
          <button data-target onClick={() => onSystem('settings')}>Settings</button>
          <button data-target onClick={onLobby}>Mode select</button>
          <button data-target onClick={onHome}>Quit to Home</button>
        </div>
      </section>
    </div>}
    {!systemPanel && inMenu && <CursorLayer state={state} onHome={() => controls.current?.pause()} speed={cursorSpeed} />}
  </section>;
}
