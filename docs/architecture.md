# Pairing architecture and trade-offs

## Workspaces and the wire contract

pnpm workspaces share one dependency lockfile and the protocol package between the two Next.js apps. Turborepo would add task caching and orchestration; there is little benefit at this size. The development launcher starts Go and both apps, detects network addresses, and stops its child process groups on exit.

JSON Schema is the wire contract. TypeScript types are generated; both browser clients validate incoming server messages against the schema. Go uses small handwritten structs and a strict inbound decoder. Shared valid/invalid client examples and server serialization examples run in both languages to catch drift. This keeps Go dependency-free beyond the existing WebSocket library. It is not full Go code generation: future protocol edits must update Go and the fixtures as well. A generated Go model would eliminate more duplication but add a generator and still need message routing and semantic validation.

## Concurrency and ownership

The room manager's mutex protects only the room-code directory. Unique code generation and reservation happen while holding that lock. A room's own mutex serializes join, resume, input authorization, disconnect, expiry, and primary assignment. Two phones joining an empty room cannot both see an unassigned primary.

This permits independent rooms to proceed concurrently. A single global mutex would be simpler but unnecessarily serialize unrelated rooms. A room goroutine with a mailbox would provide even clearer ownership once each room has an authoritative simulation loop, but is extra lifecycle machinery for a relay. When that loop arrives, move these room operations behind its mailbox; keep the protocol and UI/input separation.

Network I/O never runs while holding a room lock. Each connection has one bounded outbound queue and one writer. A full queue cancels the slow connection rather than growing memory indefinitely. Writes have deadlines; heartbeat pings detect dead connections. Client frames have a 4 KiB limit and a per-connection 180-message/second limit, above the 60 Hz input target.

## Identity outlives a socket

A `Client` represents a WebSocket. A `Player` owns the stable controller ID, slot, token hash, current socket, and disconnect deadline. On disconnect, the player stays in the room for 30 seconds. Joins and a once-per-second sweep remove expired reservations. A resume arriving at exactly 30 seconds is expired, even if the sweep has not run yet.

The reconnect credential is 32 cryptographically random bytes encoded as 43 base64url characters. The phone saves the room code and token in localStorage; Go stores a SHA-256 hash. It validates the hash within the requested room and rebinds the same player to the new connection. It does not need a JWT: one in-memory server already owns session state. localStorage survives refresh and Wi-Fi loss; it also means scripts at that origin and other tabs share that credential.

An active socket can be replaced when its token is resumed. The old socket closes with code 4001 so its client stops retrying. Deferred disconnect handling checks that the old socket is still the player's current socket before reserving the slot; this prevents late cleanup from disconnecting the replacement.

The initial room code grants membership, not account identity. Once paired, input identity comes from the server-side connection binding. Client-supplied `controllerId` fields are rejected. Tokens never appear in URLs, roster broadcasts, or input messages. HTTP/WS is a local development choice; the deployed relay is reached over WSS (Fly terminates TLS), and the deployed apps are served over HTTPS.

## Join throttle

Six-digit room codes are guessable, so failed joins and reconnects are throttled per client IP. Each wrong code or token delays that IP 1 s, 2 s, 4 s … up to 30 s; ten failures within 15 minutes block it for 15 minutes. The check is atomic with the attempt (an attempt is counted as failed on entry and refunded on success or on a full room), so parallel connections from one IP cannot each take a free guess. A success never clears earlier failures, or an attacker could reset the counter by joining their own room; denied attempts are not counted, so a retry loop does not escalate the delay. In production the IP is `Fly-Client-IP` (set by Fly's proxy); elsewhere it is the socket's peer address and the header is ignored. Phones behind one carrier NAT share a counter. This protects against guessing, not against connection floods.

## Input and rendering

The phone UI writes a standard left-stick vector and A-button state. Networking sends snapshots at roughly 60 Hz with increasing sequence numbers. Go ignores duplicate/older sequences and immediately forwards valid input to that room's console. The console samples the newest state during each animation frame. These approaches coexist: immediate forwarding minimizes relay delay while frame sampling avoids rendering every network event.

The alternative is a server tick that batches state before sending. That is a good fit for the future authoritative game loop, but introduces another clock and latency for this milestone. Sequence tracking resets when a socket resumes, so a refreshed phone can restart its counter.

The stick clamps diagonals to the unit circle and applies an 8% dead zone. Each control owns its pointer ID and uses pointer capture, allowing multitouch without one finger resetting another. Lost capture, cancellation, blur, and hiding the page release input. The console also treats input older than 300 ms as neutral, preventing stuck movement before a dead connection is detected. Positions belong to the console for now and remain within the playground.

## Added protocol messages

| Message | Direction | Purpose |
| --- | --- | --- |
| `RECONNECT_CONTROLLER` | Phone → Go | Room code and reconnect token reclaim a player |
| `CONTROLLER_JOINED` | Go → phone | Slot, primary status, identity, token, and whether this was a resume |
| `ROOM_STATE` | Go → console and phones | Complete roster after join, disconnect, resume, expiry, or primary promotion |
| `CONTROLLER_INPUT_FORWARDED` | Go → console | Input with the server-selected controller ID |
| `CONSOLE_CLOSED` | Go → phones | Clear the closed room and return to pairing |
| `ERROR` | Go → sender | Typed errors for bad messages, unavailable/full rooms, invalid tokens, pairing state, or rate limits |

A full roster is small (at most four controllers) and prevents partial join/leave updates from becoming inconsistent. Separate event types can be introduced later if larger rooms or audit/event histories justify them.

## Network setup

The relay has two modes. **Production** (`APP_ENV=production`): only the exact origins in `ALLOWED_ORIGINS` may open a WebSocket, and startup fails if the list is empty or contains a wildcard. **Development** (default): the origin is checked by hand against the request's own `Host`, so a changed IP or adapter needs no restart. An origin is accepted when its hostname equals the `Host` hostname, its port is 3000 or 3001, and that hostname is an IP literal, `localhost` or a `.local`/`.localhost` name. Arbitrary DNS names are refused, because a page on `attacker.example` that re-resolves its name to the laptop would otherwise send a matching `Host` and `Origin` (DNS rebinding). `ALLOWED_ORIGINS` entries and `LAN_HOST` remain manual overrides. The check is done by hand because the WebSocket library's origin patterns cannot express the Host-derived rule; requests without an `Origin` header are non-browser clients and are accepted.

In development the relay also serves `GET /lan`, which ranks the laptop's interfaces at request time (Wi-Fi first, virtual/VPN/link-local skipped, carrier-grade-NAT ranges accepted because real Wi-Fi networks use them) and returns them with the machine's `.local` name. The console polls it to build the QR code, so the code always encodes a phone-reachable address even when the console was opened as `localhost`. The endpoint reveals the laptop's addresses, so it is not registered in production and only answers origins the relay already trusts. Both Next dev servers match private LAN ranges by pattern in `allowedDevOrigins`, because Next otherwise blocks `/_next/*` assets for any host not listed at startup.

Clients derive the WebSocket hostname from the page they opened; `NEXT_PUBLIC_WS_URL` overrides that for a separately hosted relay, and `NEXT_PUBLIC_CONTROLLER_URL` fixes the controller address in the QR code. When a page loads but the relay cannot be reached (three failed attempts, or a failure unresolved after ten seconds), both apps show a plain checklist instead of spinning; the controller probes the relay while idle so its join screen warns before anyone types a code. See [deployment](deployment.md) for the production setup.

The console is deliberately ephemeral: if its connection drops, its room closes and all controllers must pair with the new room. Console recovery would need its own authenticated resume token and display ownership rules, beyond the requested controller recovery.
