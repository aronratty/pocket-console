'use client';
import { useEffect, useRef, useState } from 'react';
import { createReachabilityTracker, describeUnreachable, parseServerMessage, sendMessage, websocketURL, type ControllerInfo } from '@gaming/protocol';
import { createInput } from './input';
type Credentials = { roomCode: string; reconnectToken?: string };
const storageKey = 'pocket-controller-v1';
function save(value: Credentials | null) { try { if (value) localStorage.setItem(storageKey, JSON.stringify(value)); else localStorage.removeItem(storageKey); } catch { /* In-memory reconnect works when storage is disabled. */ } }
function load(): Credentials | null {
  try { const value = JSON.parse(localStorage.getItem(storageKey) || 'null'); return value && /^\d{6}$/.test(value.roomCode) && typeof value.reconnectToken === 'string' && value.reconnectToken.length === 43 ? value : null; } catch { return null; }
}
export function useController() {
  const input = useRef(createInput());
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [player, setPlayer] = useState<ControllerInfo | null>(null);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [initialCode, setInitialCode] = useState('');
  const reach = useRef(createReachabilityTracker());
  const [relayUnreachable, setRelayUnreachable] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const invitedRoom = params.get('room') || '';
    const autoJoin = params.get('auto') === '1' && /^\d{6}$/.test(invitedRoom);
    setInitialCode(invitedRoom);
    const saved = load();
    if (autoJoin) { setCredentials({ roomCode: invitedRoom }); setStatus('connecting'); window.history.replaceState(null, '', window.location.pathname); }
    else if (saved) { setCredentials(saved); setStatus('connecting'); }
    if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);
  // While idle (no code entered yet) there is no connection, so probe the relay: a page that loaded but cannot
  // reach it should say so now, not after someone types a code and waits.
  useEffect(() => {
    if (credentials) return;
    let stopped = false, ws: WebSocket | undefined, timer: ReturnType<typeof setTimeout>;
    function probe() {
      if (stopped) return;
      let opened = false;
      const socket = new WebSocket(websocketURL(process.env.NEXT_PUBLIC_WS_URL)); ws = socket;
      const giveUp = setTimeout(() => socket.close(), 8000);
      socket.onopen = () => { opened = true; clearTimeout(giveUp); reach.current.success(); setRelayUnreachable(false); socket.close(); };
      socket.onclose = () => {
        clearTimeout(giveUp);
        if (stopped || opened) return;
        setRelayUnreachable(reach.current.failure(Date.now()));
        timer = setTimeout(probe, 2500);
      };
    }
    probe();
    return () => { stopped = true; clearTimeout(timer); ws?.close(); };
  }, [credentials]);
  useEffect(() => {
    if (!credentials) return;
    let active = true, socket: WebSocket | undefined, retry: ReturnType<typeof setTimeout>, timeout: ReturnType<typeof setTimeout>, attempts = 0, paired = false;
    let current = credentials;
    function terminal(message: string, clearToken = true) {
      active = false; clearTimeout(retry); clearTimeout(timeout); paired = false; input.current.reset();
      if (clearToken) save(null);
      socket?.close(); setCredentials(null); setPlayer(null); setStatus('idle'); setError(message);
    }
    function connect() {
      if (!active) return;
      paired = false; input.current.reset(); setStatus(current.reconnectToken ? 'reconnecting' : 'connecting');
      const ws = new WebSocket(websocketURL(process.env.NEXT_PUBLIC_WS_URL)); socket = ws; let opened = false;
      timeout = setTimeout(() => ws.close(), 8000);
      ws.onopen = () => {
        opened = true; reach.current.success(); setRelayUnreachable(false);
        sendMessage(ws, current.reconnectToken ? { type: 'RECONNECT_CONTROLLER', roomCode: current.roomCode, reconnectToken: current.reconnectToken } : { type: 'JOIN_CONSOLE', roomCode: current.roomCode });
      };
      ws.onmessage = event => {
        if (!active || socket !== ws) return;
        const message = parseServerMessage(event.data);
        if (!message) { terminal('The console and controller protocol versions do not match.'); return; }
        if (message.type === 'CONTROLLER_JOINED') {
          clearTimeout(timeout); paired = true; attempts = 0;
          current = { roomCode: message.roomCode, reconnectToken: message.reconnectToken }; save(current);
          setPlayer({ controllerId: message.controllerId, playerSlot: message.playerSlot, isPrimary: message.isPrimary, connected: true }); setStatus('connected'); setError('');
        }
        if (message.type === 'ROOM_STATE') setPlayer(previous => previous ? message.controllers.find(p => p.controllerId === previous.controllerId) || previous : previous);
        if (message.type === 'CONSOLE_CLOSED') terminal('The console closed. Open its new room code to play again.');
        if (message.type === 'ERROR') {
          if (message.code === 'RATE_LIMITED') { setError(message.message); return; }
          // Too many wrong codes from this network: keep the credentials and retry on the normal backoff.
          if (message.code === 'TOO_MANY_ATTEMPTS') { setError(message.message); ws.close(); return; }
          terminal(message.message);
        }
      };
      ws.onclose = event => {
        clearTimeout(timeout); paired = false; input.current.reset();
        if (!active || socket !== ws) return;
        if (!opened) setRelayUnreachable(reach.current.failure(Date.now()));
        if (event.code === 4001) { terminal('This controller was opened in another tab.', false); return; }
        setStatus('reconnecting'); setPlayer(previous => previous ? { ...previous, connected: false } : null);
        retry = setTimeout(connect, Math.min(400 * 2 ** attempts++, 4000));
      };
      ws.onerror = () => ws.close();
    }
    function neutral() { input.current.reset(); if (paired && socket) sendMessage(socket, input.current.frame()); }
    function visibility() { if (document.hidden) neutral(); }
    function pagehide() { neutral(); socket?.close(); }
    window.addEventListener('blur', neutral); document.addEventListener('visibilitychange', visibility); window.addEventListener('pagehide', pagehide);
    const interval = setInterval(() => { if (active && paired && socket && !document.hidden) sendMessage(socket, input.current.frame()); }, 1000 / 60);
    connect();
    return () => {
      active = false; paired = false; clearTimeout(retry); clearTimeout(timeout); clearInterval(interval); input.current.reset(); socket?.close();
      window.removeEventListener('blur', neutral); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', pagehide);
    };
  }, [credentials]);
  const relayAdvice = relayUnreachable ? (() => { const wsUrl = websocketURL(process.env.NEXT_PUBLIC_WS_URL); return describeUnreachable({ app: 'controller', wsUrl, production: wsUrl.startsWith('wss://') }); })() : null;
  return { input: input.current, player, status, error, relayAdvice, roomCode: credentials?.roomCode || '', initialCode,
    join(roomCode: string) { setError(''); setStatus('connecting'); setCredentials({ roomCode }); },
    leave() { save(null); input.current.reset(); setCredentials(null); setPlayer(null); setStatus('idle'); setError(''); },
  };
}
