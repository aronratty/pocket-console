'use client';
import { useEffect, useRef, useState } from 'react';
import { createReachabilityTracker, describeUnreachable, parseServerMessage, sendMessage, websocketURL, type ControllerInfo, type ControllerInputForwarded } from '@gaming/protocol';
import type { LanInfo } from './pairing';

export type Button = ControllerInputForwarded['buttons'][number];
export type Frame = ControllerInputForwarded & { receivedAt: number };
// A button going from released to pressed. Detected when the message arrives, so a short tap is never lost between animation frames.
export type Press = { controllerId: string; button: Button };

export function useConsole() {
  const [roomCode, setRoomCode] = useState('');
  const [controllers, setControllers] = useState<ControllerInfo[]>([]);
  const [status, setStatus] = useState('Connecting');
  const [error, setError] = useState('');
  const reach = useRef(createReachabilityTracker());
  const [relayUnreachable, setRelayUnreachable] = useState(false);
  const [lan, setLan] = useState<LanInfo | null>(null);
  const [pageHost, setPageHost] = useState('');
  const [secure, setSecure] = useState(false);
  const inputs = useRef(new Map<string, Frame>());
  const presses = useRef<Press[]>([]);
  const previous = useRef(new Map<string, Set<Button>>());
  useEffect(() => {
    let stopped = false, socket: WebSocket | undefined, retry: ReturnType<typeof setTimeout>, attempts = 0;
    setPageHost(window.location.hostname); setSecure(window.location.protocol === 'https:');
    const clear = () => { inputs.current.clear(); presses.current.length = 0; previous.current.clear(); };
    function connect() {
      if (stopped) return;
      setStatus('Connecting'); setRoomCode(''); setControllers([]); clear();
      socket = new WebSocket(websocketURL(process.env.NEXT_PUBLIC_WS_URL)); let opened = false;
      socket.onopen = () => { opened = true; attempts = 0; reach.current.success(); setRelayUnreachable(false); sendMessage(socket!, { type: 'CREATE_CONSOLE' }); };
      socket.onmessage = event => {
        const message = parseServerMessage(event.data);
        if (!message) { setError('The server sent a message this console does not understand. Check that both apps are up to date.'); return; }
        if (message.type === 'CONSOLE_CREATED') { setRoomCode(message.roomCode); setStatus('Ready to pair'); setError(''); }
        if (message.type === 'ROOM_STATE') {
          setControllers(message.controllers);
          const live = new Set(message.controllers.filter(p => p.connected).map(p => p.controllerId));
          for (const id of [...inputs.current.keys()]) if (!live.has(id)) { inputs.current.delete(id); previous.current.delete(id); }
        }
        if (message.type === 'CONTROLLER_INPUT_FORWARDED') {
          const before = previous.current.get(message.controllerId) ?? new Set<Button>();
          for (const button of message.buttons) if (!before.has(button)) presses.current.push({ controllerId: message.controllerId, button });
          previous.current.set(message.controllerId, new Set(message.buttons));
          inputs.current.set(message.controllerId, { ...message, receivedAt: performance.now() });
        }
        if (message.type === 'ERROR') setError(message.message);
      };
      socket.onclose = () => {
        if (stopped) return;
        if (!opened) setRelayUnreachable(reach.current.failure(Date.now()));
        setStatus('Reconnecting'); setRoomCode(''); setControllers([]); clear();
        setError('Connection lost. Reconnecting creates a new room code.');
        retry = setTimeout(connect, Math.min(500 * 2 ** attempts++, 5000));
      };
      socket.onerror = () => socket?.close();
    }
    connect();
    return () => { stopped = true; clearTimeout(retry); socket?.close(); };
  }, []);
  // Development only: ask the relay which LAN addresses a phone can use, so an IP or adapter change
  // updates the QR code without a restart. A deployed console is given NEXT_PUBLIC_CONTROLLER_URL instead.
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_CONTROLLER_URL) return;
    let stopped = false, timer: ReturnType<typeof setTimeout>, last = '';
    let endpoint = '';
    try { const url = new URL(websocketURL(process.env.NEXT_PUBLIC_WS_URL)); url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'; url.pathname = '/lan'; url.search = ''; endpoint = url.toString(); } catch { return; }
    async function poll() {
      let again = true;
      try {
        const response = await fetch(endpoint, { cache: 'no-store' });
        if (response.status === 404) again = false; // a production relay has no /lan
        else if (response.ok) {
          const data = await response.json();
          const valid = data && Array.isArray(data.addresses) && data.addresses.every((a: unknown) => typeof (a as { ip?: unknown })?.ip === 'string') && typeof data.hostname === 'string';
          if (valid && !stopped && JSON.stringify(data) !== last) { last = JSON.stringify(data); setLan(data as LanInfo); }
        }
      } catch { /* relay unreachable: keep the last known addresses */ }
      if (again && !stopped) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);
  const relayAdvice = relayUnreachable ? (() => { const wsUrl = websocketURL(process.env.NEXT_PUBLIC_WS_URL); return describeUnreachable({ app: 'console', wsUrl, production: wsUrl.startsWith('wss://') }); })() : null;
  return { roomCode, controllers, status, error, relayAdvice, lan, pageHost, secure, configuredControllerURL: process.env.NEXT_PUBLIC_CONTROLLER_URL || '', inputs, presses };
}
export type ConsoleState = ReturnType<typeof useConsole>;
