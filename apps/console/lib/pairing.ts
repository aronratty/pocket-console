// Builds the controller links the console shows as a QR code. Pure so it can be tested without a browser.
export type LanInfo = { addresses: { ip: string }[]; hostname: string };
export type JoinOptions = {
  /** NEXT_PUBLIC_CONTROLLER_URL: the deployed controller. When set it is the only link. */
  configuredURL?: string;
  /** Latest answer from the relay's /lan endpoint (development only). */
  lan?: LanInfo | null;
  /** window.location.hostname of the console page (IPv6 may be bracketed). */
  pageHost: string;
  /** The console page is served over https (a deployment). LAN addresses mean nothing there. */
  secure?: boolean;
  roomCode: string;
};
export type JoinLinks = { primary: string; alternates: string[] };

const CONTROLLER_PORT = 3001;
const loopback = (host: string) => ['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'].includes(host.toLowerCase()) || host.toLowerCase().endsWith('.localhost');
const bracket = (host: string) => (host.includes(':') && !host.startsWith('[') ? `[${host}]` : host);

function withRoom(base: string, roomCode: string): string {
  try {
    const url = new URL(base);
    url.searchParams.set('room', roomCode);
    url.searchParams.set('auto', '1');
    return url.toString();
  } catch { return ''; }
}

export function buildJoinURLs({ configuredURL, lan, pageHost, secure, roomCode }: JoinOptions): JoinLinks {
  const none: JoinLinks = { primary: '', alternates: [] };
  if (!roomCode) return none;
  if (configuredURL) return { primary: withRoom(configuredURL, roomCode), alternates: [] };
  // A deployed console without NEXT_PUBLIC_CONTROLLER_URL cannot know the controller's address; guessing :3001 would print a dead QR.
  if (secure) return none;
  // Never encode localhost: on a phone it means the phone, not the laptop.
  const bases = (lan?.addresses ?? []).map(a => `http://${bracket(a.ip)}:${CONTROLLER_PORT}`);
  if (lan?.hostname) bases.push(`http://${lan.hostname}:${CONTROLLER_PORT}`);
  if (!bases.length && pageHost && !loopback(pageHost)) bases.push(`http://${bracket(pageHost)}:${CONTROLLER_PORT}`);
  const links = bases.map(base => withRoom(base, roomCode)).filter(Boolean);
  return links.length ? { primary: links[0], alternates: links.slice(1) } : none;
}
