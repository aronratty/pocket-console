// Shared by both apps: what to tell a person when the page loaded but the relay cannot be reached.
export type UnreachableAdvice = { title: string; steps: string[]; host: string };

export function describeUnreachable(opts: { app: 'controller' | 'console'; wsUrl: string; production: boolean }): UnreachableAdvice {
  let host = '';
  try { host = new URL(opts.wsUrl).host; } catch { /* leave empty */ }
  const title = opts.app === 'controller' ? 'Can’t reach the game server' : 'This console can’t reach the game server';
  if (opts.production) {
    return { title, host, steps: [
      `Open https://${host || '<relay host>'}/healthz in a browser. It should say “ok”.`,
      'If it does, this site’s address is probably missing from ALLOWED_ORIGINS on the relay.',
      'Try a different network (Wi-Fi instead of mobile data, or the other way round) in case something is blocking WebSockets.',
    ] };
  }
  return { title, host, steps: opts.app === 'controller' ? [
    'Make sure this phone is on the same Wi-Fi network as the laptop running the console.',
    'Open the link printed by pnpm dev, or scan the QR code on the console, instead of an old bookmark.',
    'Check that the laptop’s firewall allows Node and Go through on ports 3001 and 8080.',
    'Check that pnpm dev is still running on the laptop.',
  ] : [
    'Check that pnpm dev is still running: it starts the game relay on port 8080.',
    'Check that the laptop’s firewall allows Node and Go through on port 8080.',
    'If the terminal shows an error from the relay, fix it and the console will reconnect by itself.',
  ] };
}

/**
 * Counts connection attempts that failed before the relay answered. Warn after three in a row, or when
 * one failure is still unresolved ten seconds after the first (one attempt can take 8 s to time out).
 * Any successful connection clears it.
 */
export function createReachabilityTracker() {
  let failures = 0;
  let first = 0;
  return {
    failure(now: number): boolean {
      if (failures === 0) first = now;
      failures++;
      return failures >= 3 || now - first >= 10_000;
    },
    success(): false {
      failures = 0;
      return false;
    },
  };
}
