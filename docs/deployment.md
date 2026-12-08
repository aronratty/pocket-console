# Deployment

Three pieces, deployed separately:

| Piece | Where | Directory | Public URL |
| --- | --- | --- | --- |
| Go relay | Fly.io | `services/game-server` | `wss://<fly-app>.fly.dev/ws` |
| Console (laptop/TV screen) | Vercel project 1 | `apps/console` | `https://<console-project>.vercel.app` |
| Controller (phones) | Vercel project 2 | `apps/controller` | `https://<controller-project>.vercel.app` |

Players open the console link on the big screen and scan its QR code (or type the six-digit code) on a phone. No accounts.

## Environment variables (complete list)

| Service | Variable | Where to set | Value | Notes |
| --- | --- | --- | --- | --- |
| Relay | `APP_ENV` | `fly.toml` `[env]` | `production` | Already set. In production the relay refuses to start without `ALLOWED_ORIGINS`. Default (unset) is `development`. |
| Relay | `LISTEN_ADDR` | `fly.toml` `[env]` | `0.0.0.0:8080` | Already set. Local default is `127.0.0.1:8080`; `pnpm dev` uses `0.0.0.0:8080`. |
| Relay | `ALLOWED_ORIGINS` | `fly secrets set` | `https://<console>.vercel.app,https://<controller>.vercel.app` | **Required in production.** Comma-separated **exact** origins (scheme + host, no path, no wildcards). Vercel preview URLs are *not* allowed unless you list them. |
| Relay | `LAN_HOST` | local shell only | e.g. `192.168.1.42` | Development override; ignored in production. |
| Console | `NEXT_PUBLIC_WS_URL` | Vercel project env (Production) | `wss://<fly-app>.fly.dev/ws` | Baked in at build time. Empty locally (derived from the page host, port 8080). |
| Console | `NEXT_PUBLIC_CONTROLLER_URL` | Vercel project env (Production) | `https://<controller>.vercel.app` | Baked in at build time. The QR code encodes this plus `?room=CODE&auto=1`. Empty locally (the relay's `/lan` endpoint supplies the LAN address). |
| Controller | `NEXT_PUBLIC_WS_URL` | Vercel project env (Production) | `wss://<fly-app>.fly.dev/ws` | Baked in at build time. |

`NEXT_PUBLIC_*` values are compiled into the JavaScript bundle: **changing one requires a redeploy** of that Vercel project.

## Prerequisites

```bash
brew install flyctl          # Fly CLI
# Vercel CLI: use version 68 or newer (`npx vercel@68.7.0 ...`); 39.x fails to build Next 16
fly auth login
vercel login
```

## Order matters

The relay needs the two Vercel origins, and the console needs the controller URL, so: relay → controller → console → set origins → verify.

### 1. Relay on Fly.io

From a clean checkout:

```bash
cd services/game-server
fly apps create <fly-app>                                            # name must match `app =` in fly.toml
fly secrets set ALLOWED_ORIGINS=https://placeholder.invalid --stage  # real values in step 4
fly deploy --ha=false --remote-only                                  # exactly ONE machine: rooms live in memory; image built on Fly
curl https://<fly-app>.fly.dev/healthz                               # prints: ok
```

Keep it at one machine: `fly scale count 1`. If you rename the app, also edit `app = ` in `fly.toml`.

Useful: `fly status`, `fly logs`, `fly secrets list`.

### 2–3. Controller, then console, on Vercel

Two ways; both need two Vercel projects, one per app.

**A. Git-connected (dashboard).** Import the repo twice. Set **Root Directory** to `apps/controller` (then `apps/console`), keep "Include source files outside of the Root Directory" **on** (the apps import `packages/protocol`), framework Next.js, defaults for install/build. Add the env vars from the table under Settings → Environment Variables (Production), then deploy.

**B. CLI, prebuilt (what this deployment used; works without a git repo).** Use a current CLI: **`vercel` 39.x crashes on Next 16** after the build, so run `npx vercel@68.7.0` (or newer). `pnpm` must be on PATH. From the **repo root**, once per project (controller first, because the console needs its URL):

```bash
v() { npx vercel@68.7.0 "$@"; }   # works in zsh and bash
v link --yes --project pocket-controller
printf 'wss://<fly-app>.fly.dev/ws' | v env add NEXT_PUBLIC_WS_URL production
v pull --yes --environment=production
# .vercel/project.json is local and git-ignored. In its "settings", set:
#   "rootDirectory": "apps/controller", "framework": "nextjs", "nodeVersion": "22.x"
# (the CLI cannot set these itself; 22.x because older CLIs reject newer Node defaults)
v build --prod
v deploy --prebuilt --prod        # prints the production URL
```

Then the console, the same way with `--project pocket-console`, both variables, and `"rootDirectory": "apps/console"`:

```bash
v link --yes --project pocket-console
printf 'wss://<fly-app>.fly.dev/ws' | v env add NEXT_PUBLIC_WS_URL production
printf 'https://<controller-url>' | v env add NEXT_PUBLIC_CONTROLLER_URL production
v pull --yes --environment=production      # then edit .vercel/project.json as above
rm -f .env.local                            # `link` writes a token file here; it is git-ignored but not needed
v build --prod && v deploy --prebuilt --prod
```

Notes: `.vercel/` holds one linked project at a time, so relink before each project. Project names are global per Vercel account suffix: if `pocket-console` is taken, Vercel assigns another alias (e.g. `pocket-console-eight.vercel.app`), so always read the printed Production URL. Production aliases are public; per-deployment URLs sit behind Vercel login (Deployment Protection), which does not affect players. `next.config.ts` sets `turbopack.root`/`outputFileTracingRoot` to the workspace root, which Vercel builds need to find hoisted packages.

### 4. Allow the two origins on the relay

Use the stable **production** URLs (no trailing slash). If you attach custom domains, use those instead.

```bash
fly secrets set ALLOWED_ORIGINS=https://<console>.vercel.app,https://<controller>.vercel.app
# `fly secrets set` restarts the machine; open rooms are lost (state is in memory).
```

### 5. Verify

```bash
cd services/game-server
go run ./cmd/smoke -ws wss://<fly-app>.fly.dev/ws \
  -console-origin https://<console>.vercel.app \
  -controller-origin https://<controller>.vercel.app
```

Every line must print `ok`. It checks health, that an untrusted origin gets 403, pairing, token reconnect restoring the same slot, and the join throttle. (Its throttle check blocks your IP for about one second.)

## Current deployment

| Piece | URL |
| --- | --- |
| Relay (Fly app `pocket-console-relay`, region `iad`, one machine) | `wss://pocket-console-relay.fly.dev/ws`, health `https://pocket-console-relay.fly.dev/healthz` |
| Controller (Vercel project `pocket-controller`) | https://pocket-controller.vercel.app |
| Console (Vercel project `pocket-console`) | https://pocket-console-eight.vercel.app |

`ALLOWED_ORIGINS=https://pocket-console-eight.vercel.app,https://pocket-controller.vercel.app`

## Redeploy

- Relay code change: `cd services/game-server && fly deploy --ha=false` (restarts the machine; rooms are lost).
- App code change: relink the right project from the repo root and repeat `build --prod` + `deploy --prebuilt --prod` (method B), or push if the project is Git-connected (method A).
- Changed a `NEXT_PUBLIC_*` variable: redeploy that project.
- Roll back: `fly releases` then `fly deploy --image <previous image>`; Vercel dashboard → Deployments → Promote.

## Protections in production

- **Origin check:** exact match against `ALLOWED_ORIGINS`; startup fails if missing or containing `*`.
- **Frames/rate:** 4 KiB per frame, 180 messages/second per connection.
- **Rooms:** isolated by six-digit code; reconnect tokens are 32 random bytes, stored only as SHA-256 hashes, valid for 30 s after a disconnect.
- **Join throttle (per client IP, from `Fly-Client-IP`):** each wrong room code or token delays that IP 1 s, 2 s, 4 s … up to 30 s; ten failures block it for 15 minutes. Successful joins do not clear earlier failures. Phones on the same carrier-NAT address share a counter, so a burst of wrong guesses from one network can briefly slow other players on it.
- **TLS:** terminated by Fly (`force_https`); browsers on HTTPS pages require `wss://`.

## Troubleshooting

- Controller/console says the relay is unreachable: open `https://<fly-app>.fly.dev/healthz`; check `fly status` and `fly logs`.
- WebSocket connects then closes with 403 in the browser network tab: the page's origin is missing from `ALLOWED_ORIGINS`.
- Rooms vanish after a deploy or secret change: expected (in-memory state); consoles reconnect and show a new code.
- Two machines running: `fly scale count 1`.
