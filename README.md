# Pocket Console

**Your laptop is the console. Your phones are the controllers.** Open the console, scan its QR code, and your phone becomes a two-thumb gamepad. No app, no account, up to four players.

## ▶ Play now

| | |
| --- | --- |
| **[Open the console](https://pocket-console-eight.vercel.app)** | On a laptop or TV browser. Shows a QR code. |
| **[Open the controller](https://pocket-controller.vercel.app)** | On a phone, if you'd rather type the 6-digit code than scan. |

1. Open the console on the big screen and click **Controllers**.
2. Scan the QR code with your phone's camera (or open the controller link and type the code).
3. Pick a game and play: **Blacktop 1v1**, **Circuit Clash**, **Range Zero**.

Left thumb moves, right thumb aims, tap to shoot. Close the phone tab mid-game and reopen it within 30 seconds to get your seat back.

![Console home screen with four players connected](docs/img/console-home.jpg)
![Circuit Clash, four-player split screen](docs/img/circuit-clash.jpg)

```text
phone touch ─▶ gestures ─▶ input state ─▶ WebSocket ─▶ Go relay ─▶ WebSocket ─▶ console ─▶ game
 (controller app)                                      (rooms)                 (console app)
```

## How it works, from first principles

**1. A browser cannot accept connections, so the phone cannot talk to the laptop directly.** Web pages can only dial *out*. The fix is a small server both sides dial: the **relay** (`services/game-server`, Go). It holds no game logic; it pairs devices and forwards messages.

**2. The phone needs to find the right laptop.** The console asks the relay for a **room**; the relay returns a random 6-digit code. The phone sends that code and is placed in the room. The code is a short-lived capability: whoever knows it can join, so it is also the thing an attacker would guess (see Security). The QR code just encodes the controller URL with `?room=CODE&auto=1`, so scanning joins with no typing.

**3. Controls must feel instant.** Each side keeps one persistent **WebSocket** (a two-way channel over one connection). The phone sends its whole input state about 60 times a second; stale frames are dropped, never queued, because old input only adds lag. The relay forwards each frame straight to that room's console, and the console samples the newest state once per animation frame. Input older than 300 ms counts as neutral so a dead connection can't leave a player running into a wall.

**4. A phone is an unreliable network client.** It sleeps, switches Wi-Fi, and gets refreshed. So identity must outlive the socket. A *player* is a slot plus a **reconnect token** (32 random bytes). The phone keeps the token in `localStorage`; the relay keeps only its SHA-256 hash. When a socket drops, the slot is held for **30 seconds**; presenting the token in that window rebinds the same player to a new socket. After 30 s the slot is freed and the next connected player becomes primary.

**5. Touch has no buttons, so gestures are the buttons.** The whole phone screen is the controller. `apps/controller/lib/gestures.ts` turns raw touches into a game-independent state: a left stick, a right stick, and named actions (`UTILITY`, `SHOOT`, `ZOOM`, `SUPER`, `DUAL`). Left drag moves, hold focuses, tap dashes; right drag looks, tap shoots, double tap is super; both thumbs together is the dual action. Games decide what each action means (`apps/console/lib/mapping.ts`). The primary phone also drives a cursor for the console's menus.

**6. Two languages must agree, so the wire format is a schema.** `packages/protocol/schema.json` (JSON Schema) is the contract. TypeScript types are generated from it, both apps validate every server message at runtime, and shared fixtures are tested by both Go and JavaScript so they can't drift. The Go side decodes strictly: unknown fields, wrong types and out-of-range numbers are rejected.

**7. The same code runs in two worlds.**

| | Local (LAN) | Public |
| --- | --- | --- |
| Relay | `go run` on port 8080 | Fly.io, `wss://pocket-console-relay.fly.dev/ws`, **one** machine |
| Apps | Next dev servers, ports 3000 / 3001 | two Vercel projects |
| Relay address | derived from the page's host | `NEXT_PUBLIC_WS_URL` |
| Allowed origins | derived from the request's `Host` at runtime | exact list in `ALLOWED_ORIGINS` |
| QR points at | best LAN address (from `GET /lan`) | `NEXT_PUBLIC_CONTROLLER_URL` |

The relay runs as one machine because rooms live in memory; a second machine would split players from their console. Restarting it ends all rooms, and consoles simply create a new one.

## Security model

The relay is on the open internet, so every input is untrusted.

- **Origin check.** Only the console and controller sites may open a WebSocket, which stops other websites driving your relay from a visitor's browser. Production: exact match against `ALLOWED_ORIGINS` (startup fails if empty or wildcarded). Development: origin host must equal the request `Host`, on port 3000/3001, and be an IP, `localhost` or `.local` name. Plain DNS names are refused, which blocks DNS rebinding.
- **Limits.** 4 KiB per frame, 180 messages/second per connection, a bounded send queue (a slow client is dropped, never buffered forever).
- **Room isolation.** Input identity comes from the server-side socket binding. A client-supplied `controllerId` is rejected, and tokens never appear in URLs, rosters or input.
- **Join throttle.** Six digits are guessable, so wrong codes and tokens are throttled per IP: 1 s, 2 s, 4 s … up to 30 s, then 15 minutes blocked after 10 failures. The attempt is counted on entry and refunded on success, so parallel connections can't each take a free guess; success never clears earlier failures. Behind Fly the IP is `Fly-Client-IP`; elsewhere the header is ignored.
- **TLS.** Fly terminates `wss://`; Vercel serves HTTPS.

## LAN pairing

`pnpm dev` starts everything. The relay lists the laptop's network interfaces on every `GET /lan` (development only), ranks them (Wi-Fi `en0` first; VPN, virtual, container, link-local and loopback adapters skipped), and returns them with the machine's `.local` name. The console polls it every 5 s and builds the QR from the best address, so changing IP or network needs no restart. Other addresses are listed under the QR; `LAN_HOST=192.168.1.42 pnpm dev` overrides everything. If a page loads but cannot reach the relay, both apps show a plain checklist (same Wi-Fi, firewall on port 8080, correct link) and keep retrying.

## Run it

Needs Node 22+, pnpm 11, Go (version in `services/game-server/go.mod`). Ports 3000, 3001 and 8080 must be free.

```sh
pnpm install
pnpm dev        # console :3000, controller :3001, relay :8080
```

Open <http://localhost:3000>, click **Controllers**, scan the QR with a phone on the same Wi-Fi. No phone? `node scripts/fake-phones.mjs ROOM 2` joins simulated ones.

```sh
pnpm test            # protocol, input, games, then Go with the race detector
pnpm typecheck && pnpm build
```

Known: four tests in `apps/controller/lib/gestures.test.mjs` are stale against the current gesture rules (a single right tap now shoots) and fail; `pnpm test` stops there, so run `pnpm test:games` and `pnpm test:go` separately.

## Layout

| Path | What it is |
| --- | --- |
| `services/game-server` | Go relay: rooms, players, tokens, throttle, origin policy, `/lan`; `cmd/smoke` checks a live relay |
| `apps/console` | Laptop UI: menus, QR, cursor, and the games (Blacktop 1v1, Circuit Clash, Range Zero) |
| `apps/controller` | Phone UI: gesture engine, networking, reconnect, settings |
| `packages/protocol` | Schema, generated types, validation, shared fixtures, unreachable-relay advice |
| `scripts` | `dev.mjs` launcher, `fake-phones.mjs` simulator |
| `docs` | [deployment.md](docs/deployment.md) (commands and every env var), [architecture.md](docs/architecture.md) (trade-offs) |

## Deploying

Relay to Fly, two apps to Vercel, then allow the two origins on the relay. Exact copy-paste commands and every environment variable are in [docs/deployment.md](docs/deployment.md).

## Scope

Four players per room. State is in memory: no accounts, database, or authoritative game server. The console is ephemeral: if it disconnects its room closes and phones re-pair with the new code.
