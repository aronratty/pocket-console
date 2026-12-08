import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

// The relay checks WebSocket origins at runtime from the request Host, and both Next apps match private LAN
// ranges by pattern (see next.config.ts), so an IP or adapter change needs no restart. LAN_HOST, if set, is a
// manual override passed through to the relay and allowed in Next as well.
const env = {
  ...process.env,
  APP_ENV: 'development',
  LISTEN_ADDR: process.env.LISTEN_ADDR || '0.0.0.0:8080',
  DEV_HOSTS: process.env.LAN_HOST || '',
  GOCACHE: process.env.GOCACHE || join(tmpdir(), 'gaming-go-build'),
};
console.log('\n  POCKET CONSOLE\n  Laptop:   http://localhost:3000\n  Starting services…\n');
const commands = [['go', ['run', '.'], 'services/game-server'], ['pnpm', ['--filter', '@gaming/console', 'dev'], '.'], ['pnpm', ['--filter', '@gaming/controller', 'dev'], '.']];
let stopping = false;
const children = commands.map(([command, args, cwd]) => {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit', detached: process.platform !== 'win32' });
  child.on('error', error => { console.error(error.message); stop(1); });
  child.on('exit', code => { if (!stopping) stop(code || 0); });
  return child;
});
// The relay knows the live interface list; ask it once it is up and print every plausible phone link.
(async () => {
  for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
    try {
      const info = await (await fetch('http://127.0.0.1:8080/lan', { signal: AbortSignal.timeout(1000) })).json();
      const links = [...info.addresses.map(a => `http://${a.ip}:3001`), ...(info.hostname ? [`http://${info.hostname}:3001`] : [])];
      console.log(`\n  POCKET CONSOLE is ready\n  Laptop:     http://localhost:3000   (the QR code on its Controllers screen opens the phone link)\n  Controller: ${links.length ? links.join('\n              ') : '<no LAN address found: set LAN_HOST=<laptop-wifi-ip>>'}\n  Go relay:   :8080\n\n  Keep both devices on the same Wi-Fi. If a phone cannot connect, allow Node and Go through the firewall (ports 3001 and 8080). Ctrl+C stops all three services.\n`);
      return;
    } catch { await new Promise(resolve => setTimeout(resolve, 500)); }
  }
})();
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.pid) { try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGTERM'); } catch {} }
  }
  setTimeout(() => process.exit(code), 300).unref();
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
