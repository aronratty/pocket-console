'use client';
import { useEffect, useRef, useState } from 'react';
import { useConsole } from '../lib/use-console';
import { gestures, playerColors } from '../lib/mapping';
import { CursorLayer } from './cursor';
import { Game } from './game';
import { GameLibrary } from './game-library';
import { Knockout } from './knockout';
import { Blacktop, type BlacktopSeat } from './blacktop';
import { createRoster, TEAM_NAMES, type Mode, type Seat } from '../lib/knockout';
import { cursorSpeeds, defaultSettings, loadSettings, saveSettings, type Settings } from '../lib/settings';
import { useMenuNavigation } from '../lib/use-menu-navigation';
import { setSound, soundOn, systemCue, unlockSound } from '../lib/system-audio';
import { QRCodeSVG } from 'qrcode.react';
import { buildJoinURLs } from '../lib/pairing';
import { RelayHelp } from './relay-help';

type Sheet = 'controllers' | 'gestures' | 'settings' | 'knockout' | 'basketball' | 'about' | null;

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);
  return <time className="clock">{now ? <>{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}<small>{now.toLocaleDateString([], {month:'short', day:'numeric'})}</small></> : ''}</time>;
}

export default function Console() {
  const wire = useConsole();
  const [cursorSeat, setCursorSeat] = useState<string | null>(null);
  const hasCursorSeat = wire.controllers.some(phone => phone.controllerId === cursorSeat && phone.connected);
  const state = hasCursorSeat ? { ...wire, controllers: wire.controllers.map(phone => ({...phone, isPrimary: phone.controllerId === cursorSeat})) } : wire;
  const { roomCode, controllers, status, error, relayAdvice, lan, pageHost, secure, configuredControllerURL } = state;
  const [view, setView] = useState<'home' | 'game' | 'knockout' | 'basketball'>('home');
  const [match, setMatch] = useState<{ mode: Mode; seats: Seat[] } | null>(null);
  const [blacktopSeats, setBlacktopSeats] = useState<[BlacktopSeat, BlacktopSeat] | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [focusedGame, setFocusedGame] = useState(0);
  const [boot, setBoot] = useState(true);
  const [sound, setSoundState] = useState(false);
  const [rangeMenu, setRangeMenu] = useState(false);
  useMenuNavigation(`${view}/${sheet}/${boot}/${rangeMenu}`);
  function finishBoot() { try { sessionStorage.setItem('pocket-booted', '1'); } catch {} setBoot(false); }
  useEffect(() => {
    try { setSound(localStorage.getItem('pocket-console-sound') === 'on'); if (sessionStorage.getItem('pocket-booted')) { setBoot(false); return; } } catch {}
    const timer = setTimeout(finishBoot, matchMedia('(prefers-reduced-motion: reduce)').matches ? 100 : 2300);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const sync = () => setSoundState(soundOn()); sync(); window.addEventListener('pocket-sound', sync);
    let greeted = false;
    const unlock = (event: Event) => { if (event.isTrusted) void unlockSound().then(() => { if (!greeted) { greeted = true; systemCue('boot'); } }); };
    const select = () => systemCue('select');
    const focus = () => systemCue('focus');
    document.addEventListener('pointerdown', unlock); document.addEventListener('keydown', unlock);
    document.addEventListener('click', select); document.addEventListener('focusin', focus); window.addEventListener('pocket-focus', focus);
    return () => { window.removeEventListener('pocket-sound', sync); document.removeEventListener('pointerdown', unlock); document.removeEventListener('keydown', unlock); document.removeEventListener('click', select); document.removeEventListener('focusin', focus); window.removeEventListener('pocket-focus', focus); };
  }, []);
  const [copied, setCopied] = useState(false);
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [fullscreen, setFullscreen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  useEffect(() => setSettings(loadSettings()), []);
  useEffect(() => { const update = () => { const native = !!document.fullscreenElement; setFullscreen(native); if (native) setImmersive(false); }; document.addEventListener('fullscreenchange', update); return () => document.removeEventListener('fullscreenchange', update); }, []);
  async function toggleFullscreen(trusted = true) {
    // A controller click arrives over the network and isn't a browser user gesture.
    // Browsers reject requestFullscreen in that case, so provide an in-app immersive mode.
    if (immersive) { setImmersive(false); return; }
    if (!trusted && !document.fullscreenElement) { setImmersive(true); return; }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      setImmersive(false);
    } catch { setImmersive(value => !value); }
  }
  function changeSpeed(delta: number) { setSettings(prev => { const next = { cursorSpeed: Math.min(cursorSpeeds.max, Math.max(cursorSpeeds.min, Math.round((prev.cursorSpeed + delta) * 100) / 100)) }; saveSettings(next); return next; }); }
  const connected = controllers.filter(c => c.connected);
  function startKnockout(mode: Mode) {
    if (mode === 'versus' && connected.length < 2) return;
    setMatch({ mode, seats: createRoster(connected, mode) });
    setSheet(null);
    setView('knockout');
  }
  function startBlacktop(mode: 'versus' | 'bot') {
    const phones = [...connected].sort((a, b) => a.playerSlot - b.playerSlot);
    const [first, second] = phones.map(phone => ({ id: phone.controllerId, name: `Player ${phone.playerSlot}` }));
    if (mode === 'versus' && !second) return;
    setBlacktopSeats([
      first ?? { id: 'keyboard', name: 'You', keyboard: true },
      mode === 'versus' ? second : { id: 'bot', name: 'Rival bot', bot: true },
    ]);
    setSheet(null);
    setView('basketball');
  }
  const autoClosed = useRef(false);
  // A fresh console opens on the pairing sheet, then gets out of the way once the first phone joins.
  useEffect(() => { if (connected.length > 0 && !autoClosed.current) { autoClosed.current = true; setSheet(s => (s === 'controllers' ? null : s)); } }, [connected.length]);
  const goHome = () => { systemCue('back'); setView('home'); setSheet(null); setRangeMenu(false); };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (sheet || boot || view === 'home' || view === 'game') {
        event.preventDefault(); event.stopImmediatePropagation(); systemCue('back');
        if (sheet) setSheet(null); else if (boot) finishBoot(); else if (view === 'game') setRangeMenu(value => !value);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [view, sheet, boot]);
  async function copyCode() { try { await navigator.clipboard.writeText(roomCode); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* the code is on screen to read */ } }
  const online = !!roomCode;
  const { primary: joinURL, alternates } = buildJoinURLs({ configuredURL: configuredControllerURL, lan, pageHost, secure, roomCode });

  return <main data-theme={focusedGame} className={`console${immersive && !fullscreen ? ' immersive' : ''}`}>
    <div className="os-atmosphere" aria-hidden="true">{[0,1,2].map(i => <div key={i} className={`atmosphere-layer atmosphere-${i}${focusedGame === i ? ' active' : ''}`} />)}<div className="os-orbit" /></div>
    <div className="console-surface" inert={boot || !!sheet}>
    {view === 'basketball' && blacktopSeats ? <Blacktop state={state} seats={blacktopSeats} cursorSpeed={settings.cursorSpeed} systemPanel={!!sheet} onSystem={setSheet}
      onLobby={() => { setView('home'); setSheet('basketball'); }} onHome={goHome}
      onFullscreen={trusted => void toggleFullscreen(trusted)} fullscreen={fullscreen || immersive} />
      : view === 'knockout' && match ? <Knockout state={state} seats={match.seats} mode={match.mode} systemPanel={!!sheet} onSystem={setSheet}
      onLobby={() => { setView('home'); setSheet('knockout'); }} onHome={goHome} cursorSpeed={settings.cursorSpeed}
      onFullscreen={trusted => void toggleFullscreen(trusted)} fullscreen={fullscreen || immersive} />
      : view === 'game' ? <Game state={state} onExit={() => setRangeMenu(true)} paused={rangeMenu || !!sheet} /> : <>
      <header className="statusbar">
        <span className="logo"><span className="logo-mark">pc</span>Pocket Console</span>
        <div className="status-right">
          <button className="chip" data-target onClick={() => setSheet('controllers')} aria-label="Open controllers">
            <span className="seat-dots">{[1, 2, 3, 4].map(s => { const p = controllers.find(c => c.playerSlot === s); return <i key={s} aria-label={`Player ${s} ${p?.connected ? 'connected' : 'offline'}`} style={p?.connected ? { background: playerColors[s - 1], color: '#102123' } : undefined}>{p?.connected ? `P${s}` : '−'}</i>; })}</span>
            {connected.length} / 4
          </button>
          <button className="chip code-chip" data-target onClick={() => setSheet('controllers')}><span className={`dot ${online ? 'online' : ''}`} />{online ? `Room ${roomCode}` : status}</button>
          <button className="chip fullscreen-chip" data-target onClick={event => void toggleFullscreen(event.isTrusted)} aria-label={fullscreen || immersive ? 'Exit fullscreen' : 'Enter fullscreen'}>{fullscreen || immersive ? 'Exit full screen' : 'Full screen'}</button>
          <button className="chip settings-gear" data-target aria-label="Settings" onClick={() => setSheet('settings')}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1Z"/><circle cx="12" cy="12" r="3"/></svg></button><Clock />
        </div>
      </header>
      <section className="home-content" aria-label="Console home">
      <GameLibrary onFocusGame={setFocusedGame} onBlacktop={() => setSheet('basketball')} onKnockout={() => setSheet('knockout')} onRange={() => setView('game')} />
      <section className="shelf" aria-label="Console">
        <button className="tile tile-pair" data-target onClick={() => setSheet('controllers')}>
          <span className="art art-pair" aria-hidden="true"><b>{roomCode || '······'}</b></span>
          <span className="tile-title">Controllers</span><span className="tile-sub">{connected.length === 0 ? 'Connect a phone to start' : `${connected.length} connected, ${4 - connected.length} seats open`}</span>
        </button>
        <button className="tile tile-gestures" data-target onClick={() => setSheet('gestures')}>
          <span className="art art-gestures" aria-hidden="true"><i /><i /></span>
          <span className="tile-title">Gestures</span><span className="tile-sub">What your two thumbs can do</span>
        </button>
        <button className="tile tile-settings" data-target onClick={() => setSheet('settings')}>
          <span className="art art-settings" aria-hidden="true"><i /><i /><i /></span>
          <span className="tile-title">Settings</span><span className="tile-sub">Cursor speed and controller tuning</span>
        </button>
      <button className="tile" data-target onClick={() => setSheet('about')}><span className="tile-title">About</span><span className="tile-sub">Made for playing together</span></button>
      </section>
      <footer className="legend">
        <span><kbd>Drag</kbd> Move cursor</span><span><kbd>Left tap</kbd> Select</span><span><kbd>Both thumbs</kbd> Home</span>
      </footer>
      </section>
    </>}
    </div>
    {relayAdvice ? <RelayHelp advice={relayAdvice} overlay /> : error && <p className="toast" role="status">{error}</p>}
    {view === 'game' && <button className="game-fullscreen" data-target onClick={event => void toggleFullscreen(event.isTrusted)}>{fullscreen || immersive ? 'Exit full screen' : 'Full screen'}</button>}
    {sheet && <div className="sheet-backdrop">
      <section className={`sheet system-panel${sheet === 'knockout' ? ' knockout-lobby' : sheet === 'basketball' ? ' blacktop-lobby' : ''}`} role="dialog" aria-modal="true" aria-label={sheet === 'knockout' ? 'Circuit Clash modes' : sheet === 'basketball' ? 'Blacktop modes' : sheet}>
        <button className="sheet-close" data-target onClick={() => setSheet(null)} aria-label="Close">Back</button>
        {sheet === 'basketball' ? <>
          <span className="blacktop-kicker">ONE-ON-ONE BASKETBALL</span>
          <h2>Blacktop 1v1</h2>
          <p className="lobby-intro">First to 11, win by two. Shots from beyond the arc are worth two.</p>
          <div className="blacktop-modes">
            <button data-target onClick={() => startBlacktop('versus')} disabled={connected.length < 2}>
              <b>Play a friend</b><span>{connected.length < 2 ? 'Connect two phones' : 'Two controllers · Shared court'}</span>
            </button>
            <button data-target onClick={() => startBlacktop('bot')}>
              <b>Play the bot</b><span>{connected.length ? 'One controller · Shared court' : 'Keyboard · WASD and Space'}</span>
            </button>
          </div>
          <button className="chip lobby-controllers" data-target onClick={() => setSheet('controllers')}>Controllers · {connected.length} / 4</button>
        </> : sheet === 'knockout' ? <>
          <span className="knockout-kicker">KNOCKOUT</span>
          <h2>Circuit Clash</h2>
          <p className="lobby-intro">One life each round. First team to win three rounds takes the match.</p>
          <div className="knockout-modes">
            <button className="knockout-mode" data-target onClick={() => startKnockout('bots')}>
              <b>Players vs bots</b><span>{connected.length ? `${connected.length} vs ${connected.length} · All phones on ${TEAM_NAMES[0]}` : '1 vs 1 · Play with keyboard and mouse'}</span>
            </button>
            <button className="knockout-mode" data-target onClick={() => startKnockout('versus')} disabled={connected.length < 2}>
              <b>Players vs players</b><span>{connected.length < 2 ? 'Connect at least two phones' : `${Math.ceil(connected.length / 2)} vs ${Math.floor(connected.length / 2)} · Teams assigned by player slot`}</span>
            </button>
          </div>
          <button className="chip lobby-controllers" data-target onClick={() => setSheet('controllers')}>Controllers · {connected.length} / 4</button>
        </> : sheet === 'controllers' ? <>
          <span className="eyebrow">SYSTEM / CONTROLLERS</span><h2>Bring your phone.</h2>
          <div className="pair-grid">
            <ol className="steps">
              <li><b>Scan to join</b><span>Point your phone camera at the code. It opens the controller and joins this room.</span></li>
              <li><b>Or enter the room code</b><span>Use the six digits if scanning is unavailable. Hold the phone sideways to play.</span></li>
            </ol>
            <div className="code-panel">{joinURL ? <QRCodeSVG className="join-qr" value={joinURL} size={152} level="M" bgColor="#ffffff" fgColor="#111510" aria-label="Scan to open and join this controller room" /> : <span className="qr-placeholder">{roomCode ? 'QR unavailable: enter the code on the controller site.' : 'Starting room…'}</span>}<span className="room-code" data-testid="room-code" aria-label="Room code">{roomCode || '······'}</span><button className="copy" data-target onClick={copyCode} disabled={!roomCode}>{copied ? 'Copied' : 'Copy code'}</button>{joinURL && <small className="join-address" data-testid="join-address">{new URL(joinURL).host}</small>}{alternates.length > 0 && <small className="other-links">Not working? Try {alternates.map(link => new URL(link).host).join(' or ')}</small>}</div>
          </div>
          <ul className="seats">{[1, 2, 3, 4].map(slot => { const p = controllers.find(c => c.playerSlot === slot); return <li key={slot} className={p ? 'taken' : ''}><span className="seat-badge" style={p ? { background: playerColors[slot - 1] } : undefined}>{slot}</span><span><b>{p ? `Player ${slot}` : 'Open seat'}{p?.isPrimary && <em>Cursor</em>}</b><small>{p ? (p.connected ? 'Connected' : 'Reconnecting, seat held for 30 seconds') : 'Waiting for a phone'}</small>{p?.connected && <button data-target className="seat-cursor" disabled={p.isPrimary} onClick={() => setCursorSeat(p.controllerId)}>{p.isPrimary ? 'Cursor assigned' : 'Use cursor'}</button>}</span></li>; })}</ul>
        </> : sheet === 'settings' ? <>
          <span className="eyebrow">SYSTEM / PREFERENCES</span><h2>Make it yours.</h2>
          <div className="setting-row"><div><b>Master sound</b><span>Startup, menu cues and game audio. Off until you enable it.</span></div><button className="chip" data-target aria-pressed={sound} onClick={() => { setSound(!sound); void unlockSound(); }}>{sound ? 'Sound on' : 'Sound off'}</button></div>
          <div className="setting-row"><div><b>Display</b><span>Use the whole screen. Reduced motion follows your system preference.</span></div><button className="chip" data-target onClick={event => void toggleFullscreen(event.isTrusted)}>{fullscreen || immersive ? 'Exit full screen' : 'Full screen'}</button></div>
          <div className="setting-row">
            <div><b>Cursor speed</b><span>How fast the thumbs move the cursor on this screen.</span></div>
            <div className="stepper">
              <button data-target onClick={() => changeSpeed(-cursorSpeeds.step)} disabled={settings.cursorSpeed <= cursorSpeeds.min} aria-label="Slower">−</button>
              <output data-testid="cursor-speed">{settings.cursorSpeed.toFixed(2).replace(/0$/, '')}×</output>
              <button data-target onClick={() => changeSpeed(cursorSpeeds.step)} disabled={settings.cursorSpeed >= cursorSpeeds.max} aria-label="Faster">+</button>
            </div>
          </div>
          <div className="setting-row">
            <div><b>Hold time, tap length, stick size and vibration</b><span>These feel different under every thumb, so you tune them on the phone: open the controller and tap Settings at the top.</span></div>
          </div>
        </> : sheet === 'about' ? <>
          <span className="eyebrow">SYSTEM / ABOUT</span><h2>A little console.<br/>A room full of players.</h2>
          <p className="about-copy">Pocket Console brings local multiplayer back to the big screen. Your laptop is the console. Your phones are the controllers.</p>
          <div className="about-spec"><span>01—04 PLAYERS</span><span>TWO THUMBS</span><span>ONE ROOM</span></div>
          <p className="sheet-note">Pocket Sports / Pocket Arcade / Pocket Lab<br/>Built for the web. Best played together.</p>
        </> : <>
          <span className="eyebrow">SYSTEM / CONTROLS</span><h2>Two thumbs. All you need.</h2>
          <div className="gesture-diagram" aria-label="Left thumb moves and selects; right thumb aims and fires"><div><i/>LEFT<small>Drag to move · Tap to select</small></div><span>PHONE</span><div><i/>RIGHT<small>Drag to aim · Tap to act</small></div></div>
          <table className="gesture-table"><thead><tr><th>On the phone</th><th>In menus</th><th>In the test game</th></tr></thead>
            <tbody>{gestures.map(g => <tr key={g.id}><td>{g.phone}</td><td>{g.menu || '–'}</td><td>{g.game}</td></tr>)}</tbody></table>
          <p className="sheet-note">The first player to join controls the cursor. Both thumbs open the quick menu during a game. Resume keeps your match exactly where you left it.</p>
        </>}
      </section>
    </div>}
    {view === 'game' && rangeMenu && !sheet && <div className="system-quick"><section role="dialog" aria-modal="true" aria-label="Quick menu"><span className="eyebrow">RANGE ZERO / SUSPENDED</span><h2>Take a moment.</h2><button data-target onClick={() => setRangeMenu(false)}>Resume</button><button data-target onClick={() => setSheet('controllers')}>Controllers</button><button data-target onClick={() => setSheet('settings')}>Settings</button><button data-target onClick={goHome}>Quit to Home</button></section></div>}
    {boot && <div className="os-boot" role="dialog" aria-modal="true" aria-label="Starting Pocket Console"><div className="boot-symbol"><i/><i/></div><h1>Pocket Console</h1><span>GOOD TIMES. WITHIN REACH.</span><button data-target onClick={finishBoot}>Skip startup</button></div>}
    {(view === 'home' || sheet || rangeMenu || boot) && <CursorLayer state={state} onHome={() => { if (boot) finishBoot(); else if (sheet) setSheet(null); else if (rangeMenu) setRangeMenu(false); else goHome(); }} speed={settings.cursorSpeed} />}
  </main>;
}
