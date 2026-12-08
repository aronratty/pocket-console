import Ajv from 'ajv';
import schema from '../schema.json';
import type { WireMessage } from './generated';
export type * from './generated';
export { describeUnreachable, createReachabilityTracker, type UnreachableAdvice } from './reachability';
export type ClientMessage = Extract<WireMessage, { type: 'CREATE_CONSOLE' | 'JOIN_CONSOLE' | 'RECONNECT_CONTROLLER' | 'CONTROLLER_INPUT' }>;
export type ServerMessage = Exclude<WireMessage, ClientMessage>;
const validate = new Ajv({ strict: false }).compile(schema);
export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const message: unknown = JSON.parse(raw);
    if (!validate(message)) return null;
    const typed = message as WireMessage;
    return ['CREATE_CONSOLE', 'JOIN_CONSOLE', 'RECONNECT_CONTROLLER', 'CONTROLLER_INPUT'].includes(typed.type) ? null : typed as ServerMessage;
  } catch { return null; }
}
export function websocketURL(override?: string): string {
  if (override) return override;
  const host = window.location.hostname;
  return `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${host.includes(':') ? `[${host}]` : host}:8080/ws`;
}
export function sendMessage(socket: WebSocket, message: ClientMessage): boolean {
  // Drop a frame under backpressure; sending old input later would add latency.
  if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 8192) return false;
  socket.send(JSON.stringify(message));
  return true;
}
