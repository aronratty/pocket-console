'use client';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { useController } from '../lib/use-controller';
import { PlaySurface } from './controls';
import { SettingsPanel } from './settings-panel';
import { RelayHelp } from './relay-help';
import { applySettings, defaultSettings, loadSettings, saveSettings, type Settings } from '../lib/settings';
const colors = ['#d6fb70', '#a89bff', '#ffab80', '#78d9eb'];

// Phones are held sideways to play. Fullscreen and orientation lock are best effort: iOS Safari ignores both.
function enterPlayMode() {
  if (!window.matchMedia('(pointer: coarse)').matches) return;
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => {});
}

export default function Controller() {
  const controller = useController();
  const [code, setCode] = useState('');
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { const saved = loadSettings(); applySettings(saved); setSettings(saved); }, []);
  useEffect(() => { const update = () => setFullscreen(!!document.fullscreenElement); document.addEventListener('fullscreenchange', update); return () => document.removeEventListener('fullscreenchange', update); }, []);
  async function toggleFullscreen() { try { if (document.fullscreenElement) await document.exitFullscreen(); else { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => {}); } } catch { /* iOS Safari uses its Add to Home Screen standalone mode instead. */ } }
  function change(next: Settings) { applySettings(next); saveSettings(next); setSettings(next); }
  useEffect(() => { if (/^\d{6}$/.test(controller.initialCode)) setCode(controller.initialCode); }, [controller.initialCode]);
  const active = controller.status === 'connected';
  function join(event: FormEvent) { event.preventDefault(); if (/^\d{6}$/.test(code)) { enterPlayMode(); controller.join(code); } }
  const slot = controller.player?.playerSlot ?? 1;
  return <main className={`controller ${controller.player ? 'playing' : 'joining'}`} style={{ '--player-color': colors[slot - 1] } as CSSProperties}
    onContextMenu={controller.player ? event => event.preventDefault() : undefined}>
    {!controller.player ? <>
      <header className="join-header"><span className="brand"><span className="brand-icon">pc</span>pocket<span className="brand-light">controller</span></span></header>
      <section className="join-screen">
        <div className="join-copy"><h1>Pick up.<br /><span>Plug in.</span></h1><p>Enter the six-digit code shown on the console.</p></div>
        <form onSubmit={join}>
          <label htmlFor="room-code">Room code</label>
          <input id="room-code" name="roomCode" type="text" inputMode="numeric" pattern="[0-9]{6}" autoComplete="off" maxLength={6} placeholder="000000" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required disabled={controller.status !== 'idle'} aria-describedby="join-message" />
          <button className="join-button" type="submit" disabled={code.length !== 6 || controller.status !== 'idle'}>{controller.status === 'idle' ? 'Connect to console' : controller.status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}</button>
          <div id="join-message" aria-live="polite">{controller.error && <p className="error">{controller.error}</p>}{controller.status !== 'idle' && <button type="button" className="text-button" onClick={controller.leave}>Cancel</button>}</div>
        </form>
        {controller.relayAdvice && <RelayHelp advice={controller.relayAdvice} />}
      </section>
    </> : <>
      <PlaySurface input={controller.input} disabled={!active || settingsOpen} haptics={settings.haptics} stickRadius={settings.stickRadius} />
      <div className="hud">
        <span className="hud-player"><i className="player-dot" />P{slot}</span>
        <span className={`hud-state ${active ? 'online' : ''}`} aria-label={active ? 'Connected' : 'Reconnecting'}>{active ? '●' : '…'}</span>
        <button className="hud-menu-trigger" aria-label="Controller menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>•••</button>
      </div>
      {menuOpen && <div className="controller-menu-backdrop" onClick={() => setMenuOpen(false)}>
        <section className="controller-menu" role="dialog" aria-label="Controller menu" onClick={event => event.stopPropagation()}>
          <header><span>PLAYER {slot}{controller.player.isPrimary ? ' · PRIMARY' : ''}</span><button aria-label="Close menu" onClick={() => setMenuOpen(false)}>×</button></header>
          <button onClick={() => { setMenuOpen(false); void toggleFullscreen(); }}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
          <button onClick={() => { controller.input.reset(); setMenuOpen(false); }}>Release controls</button>
          <button onClick={() => { setMenuOpen(false); setSettingsOpen(true); }}>Settings</button>
          <button className="controller-menu-leave" onClick={() => { setMenuOpen(false); controller.leave(); }}>Leave game</button>
        </section>
      </div>}
      {settingsOpen && <SettingsPanel settings={settings} onChange={change} onClose={() => setSettingsOpen(false)} />}
      {controller.relayAdvice && <RelayHelp advice={controller.relayAdvice} overlay />}
      {!active && !controller.relayAdvice && <p className="reconnecting" role="status">Finding your console. Your seat is held for 30 seconds.</p>}
      {controller.error && <p className="reconnecting" role="status">{controller.error}</p>}
      <div className="rotate-hint" role="status"><span className="rotate-phone" aria-hidden="true" />Turn your phone sideways to play</div>
    </>}
  </main>;
}
