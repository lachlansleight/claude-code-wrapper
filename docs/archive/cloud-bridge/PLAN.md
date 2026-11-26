# Cloud bridge: accounts, buses and a hosted server

> **Archived 2026-11-26.** Built, deployed at `sultanabridge.of.glass` and in
> use. This is the plan as agreed, kept for the reasoning; it is not a
> description of the code. Where the build differs is in [§9](#9-as-built),
> and the legacy Firebase mirror it mentions has since been deleted. The
> current docs are [`bridge-server/README.md`](../../../bridge-server/README.md),
> [`docs/HOSTING.md`](../../HOSTING.md) and
> [`docs/getting-started/CLOUD.md`](../../getting-started/CLOUD.md).

## 1. What this is for

Today a robot has to be on the same network as the bridge, and one bridge
serves one person. This plan adds a bridge on the internet, at
`https://sultanabridge.of.glass`, that many people can use, so a robot can
show an agent that is running anywhere.

Running everything on one Mac with no account stays the default and does not
change for the user.

## 2. Decisions

Agreed:

- **One bridge codebase.** The bridge moves to a top-level `bridge-server/`
  (Node, TypeScript). The Mac app bundles it and runs it locally by default.
  The same code runs the hosted server.
- **A local bridge always receives the hooks.** The Claude Code plugin keeps
  posting to `127.0.0.1:8787`. To reach the hosted server, the local bridge
  relays what it receives.
- **People sign in with Firebase. Devices hold a key.** A device key is
  long-lived, belongs to one device, and is valid for the whole account.
  Which bus a robot follows is state stored on the robot, not part of its
  credential.
- **Raw hook payloads can be relayed**, off by default, switched on in the
  Mac app. Nothing consumes them yet.
- **The bridge still emits agent events, not verbs.** Robots choose the verb,
  as now.
- **Several agents on one bus is last-turn-wins**, as now. Separate buses are
  how you keep agents apart.
- **Commands are bus-wide.** The trust model is one person per account.
- **A reconnecting robot gets no replay.** It waits for the next event.
- **Cloud robots are v4**, which has a 3 MB app slot.
- **A web dashboard** manages buses and devices, and takes over robot
  settings (colours, display mode, arm movement) from the face editor's
  Control page.
- **The face editor is updated** so everything it sends is valid in the new
  system.
- **Claude Code cloud sessions are out of scope** for now.

## 3. Terms

| Term | Meaning |
|---|---|
| Account | One person: a Firebase Auth user. |
| Bus | A named stream of events owned by an account. It has an ID, which is not a secret, and a display name. Many clients publish to it and many subscribe. |
| Device | Anything that connects with a key: a robot, a Mac running the app, another machine running an agent, a tool such as the face editor. |
| Device key | A long-lived secret, one per device, valid for every bus in its account. Each can be revoked on its own. |
| Local mode | `bridge-server` as the app runs it: no accounts, one bus, `BRIDGE_TOKEN`. |
| Hosted mode | `bridge-server` with accounts on and many buses. |
| Relay | A local-mode bridge forwarding what it receives to one bus on a hosted bridge. |

## 4. How it fits together

```
agent hooks ──► local bridge-server          (always; in the Mac app or standalone)
                  │  parses hooks into agent events
                  ├──► local subscribers      Dock robot, robots on the LAN, face editor
                  └──► relay (optional) ──► hosted bridge-server
                                                 │
                              one bus per (account, bus ID)
                                                 │
                     ┌──────────────┬────────────┴───┬──────────────────┐
                     ▼              ▼                ▼                  ▼
               robots anywhere   Mac apps    dashboard (feed,     face editor
                                             robot settings)      (commands)
```

The Mac app has two independent settings: whether this Mac's agents are
shared to a cloud bus (the relay), and which bus its Dock robot watches (the
local bridge, or a cloud bus).

### 4.1 Credentials

| Credential | Who holds it | What it allows |
|---|---|---|
| `BRIDGE_TOKEN` | Clients of a local-mode bridge | Everything on that bridge, as today. |
| Device key | Devices of a hosted account | Publish, subscribe and send commands on any bus in the account; read the bus list. Not management. |
| Firebase ID token | The dashboard, after sign-in | The management API. Lasts an hour, so it is never given to a device. |

Keys go in `Authorization: Bearer …`. `?token=` stays accepted for browsers
and for firmware that predates this plan. A browser can't set headers on a
WebSocket, so the signed-in dashboard first asks for a single-use ticket
(`POST /api/ws-ticket`, valid 30 s) and connects with `?ticket=`.

### 4.2 Naming the bus

Bus-scoped HTTP routes and `/ws` take `?bus=<id>`.

- **Local mode:** there is one bus. `?bus=` is optional and ignored, so
  today's clients (v3 firmware, the current app, the face editor) keep
  working unchanged.
- **Hosted mode:** HTTP routes without it answer `400 bus_required`. `/ws`
  without it, or with a bus that no longer exists, connects *unassigned*: the
  client gets `hello` and device-targeted messages only, until it is given a
  bus.

One WebSocket connection follows one bus at a time.

### 4.3 WebSocket messages

Everything that exists today keeps its shape. Additions:

| Direction | Message | Purpose |
|---|---|---|
| server → client | `hello` gains `mode`, `bus`, `device_id` | Tells the client where it landed. |
| client → server | `subscribe { bus, raw?, max_text? }` | Switch bus without reconnecting, which on a robot avoids another TLS handshake. `raw` asks for raw hook payloads. `max_text` asks the server to trim long text fields. |
| server → client | `raw_hook { agent, ts, session_id?, hook_type, payload }` | A raw hook payload. Sent only to subscribers that asked. |
| server → one device | `device.set_bus { bus }` | The dashboard moving a robot. The robot stores the bus and sends `subscribe`. |
| device → server | `device.state { name, model, fw, bus, display_mode, motors_disabled, colors }` | What the dashboard shows for a robot. Sent on connect and after any change. |
| any → server | `emit_agent_event` gains optional `ts` | Lets the relay keep the original time. |

In hosted mode each `agent_event` envelope also carries the `device_id` that
published it, so the dashboard feed can say where an event came from. The
firmware ignores fields it doesn't know.

`max_text` exists because the robot's WebSocket library drops the connection
(close code 1009) on any frame over 15 KB, and the bridge sends prompts and
assistant text untrimmed. That is a bug today on a LAN as well; robots will
ask for a limit.

### 4.4 HTTP routes

Existing bus-scoped routes (`/hooks/:agent`, `/hooksRaw/:agent`,
`/api/raw/*`, `/api/sessions`, `/api/permissions`, `/api/clients`,
`/api/state`) are unchanged apart from `?bus=`.

New routes:

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/buses` | device key or ID token | List the account's buses. A robot could offer these on its own screen later. |
| `POST /api/buses`, `PATCH`/`DELETE /api/buses/:id` | ID token | Create, rename, delete. |
| `GET /api/devices` | ID token | Devices with name, kind, last seen, current bus, last `device.state`. |
| `POST /api/devices` | ID token | Create a device for a machine or tool; the key is returned once. |
| `PATCH`/`DELETE /api/devices/:id` | ID token | Rename; revoke. |
| `POST /api/clients/:id/send` | device key or ID token | Deliver one message to one connected client. `:id` is a `client_id`, or a `device_id` in hosted mode. `409 offline` if it isn't connected. |
| `POST /api/pair/start`, `/api/pair/poll` | none (rate-limited) | The device's half of pairing. |
| `POST /api/pair/claim` | ID token | The person's half of pairing. |
| `POST /api/ws-ticket` | ID token | Single-use WebSocket ticket. |
| `GET /api/config` | none | What the dashboard needs to start: mode, and in hosted mode the Firebase web config. |

### 4.5 Pairing a device that has no keyboard

1. The device calls `POST /api/pair/start` with its kind and model. It gets a
   `pairing_id` (its own secret) and a short `user_code` such as `K7QX-4MXR`,
   valid for ten minutes.
2. A robot shows the code and the dashboard address on its screen. The Mac
   app opens the dashboard in the browser with the code already filled in.
3. The signed-in person enters the code, names the device and picks a bus.
   The dashboard calls `POST /api/pair/claim`.
4. The device, polling `POST /api/pair/poll`, receives its `device_id`, its
   key and the bus, once. It stores them and connects.

The person never sees or types the key. Codes use an alphabet without
look-alike characters, and claims are rate-limited per account.

### 4.6 Raw hook payloads

- A local bridge always has the raw payload, since it parsed it. It emits
  `raw_hook` on its own bus to subscribers that asked.
- The relay forwards `raw_hook` upstream only when the Mac app's "Include raw
  hook events" setting is on. It is off by default.
- The hosted bridge passes raw payloads through to subscribers that asked and
  stores nothing.
- Raw payloads hold prompts, file contents and command output, and can be
  megabytes each. The hosted bridge caps one at 1 MB; a larger one arrives
  with `payload` left out and `truncated_bytes` set, so a consumer still sees
  that the hook fired.

## 5. Work by area

### 5.1 `bridge-server/`

**Move.** `sultana-app/common/bridge/` becomes `bridge-server/`. It is a
move, not a copy, so there is one bridge to maintain. Things that name the
old path: `sultana-app/macos/bridge/embed-bridge.sh`, `scripts/bundle.mjs`,
the face editor's `api/bridgeLogs/route.ts` (it reads the bridge's `logs/`
folder), `CLAUDE.md`, the READMEs and `docs/`. The forwarders move with it.

**One context per bus.** Today these are process-wide and each becomes
per-bus, held in a registry keyed by account and bus ID, created on first
use and dropped after ten idle minutes:

- the event emitter in `bus.ts`
- sessions, pending permissions and chats in `state.ts`
- the client list in `ws.ts`
- adapter memory: `pendingPermissions` in `adapters/claude.ts`,
  `summaryHints` in `adapters/cursor.ts`, `seenUserTurn` in
  `adapters/opencode.ts`

**One publish path.** Three places build and emit an envelope today:
`processAgentHook`, the `/hooksRaw/` handler and the WebSocket
`emit_agent_event` handler. They have drifted: the WebSocket one does not
record permission requests. They become one function that tracks the
session, mirrors permissions and emits.

**Auth providers.** One interface, three implementations:

| Provider | Used for | Accounts and keys come from |
|---|---|---|
| `local` | The app's bundled bridge, and anyone running it by hand | `BRIDGE_TOKEN`; one bus |
| `file` | Development and tests | A JSON file of accounts, buses and keys |
| `firebase` | The hosted server | Firebase Auth and Firestore |

The `file` provider lets buses, the relay and the robot be proven before any
account work exists.

**Relay.** A local-mode bridge given `--upstream <url>`, `--upstream-bus <id>`
and `BRIDGE_UPSTREAM_KEY` (environment only, like `BRIDGE_TOKEN`) keeps a
WebSocket open to the upstream bridge and sends every agent event up with
`emit_agent_event`. With `--upstream-raw` it sends raw payloads too. It
reconnects with backoff and does not queue: events that happen while it is
disconnected are dropped. It forwards upward only.

**Hosted-mode rules.** These differ from local mode because the server is
shared and public:

- *No trust for local requests.* A local bridge accepts hook posts without a
  token when they come from the same computer (`isTrustedLocalHook` in
  `auth.ts`), because the Claude Code plugin has no way to send one. A hosted
  server normally sits behind a reverse proxy that handles HTTPS, and the
  proxy runs on the same machine as the bridge. So every request from the
  internet reaches the bridge from `127.0.0.1`, and that rule would accept
  all of them without a key. Hosted mode never applies it.
- *No transcript reading.* `transcript.ts` opens the file named by
  `transcript_path` in the hook payload. On a hosted server that path is
  chosen by whoever sent the request. Local mode only.
- *No turn logs, and no payloads in the server log.*
- *The legacy Firebase mirror (`firebase.ts`, `/api/firebaseData`) is off.*
- *Client addresses come from `X-Forwarded-For`*, only when started with
  `--behind-proxy`.
- *Limits per account:* 10 buses, 20 devices, 20 connections, a message rate
  per connection, 4 MB per hook post.
- *CORS stays open.* That is safe only because every credential is sent in a
  header by the caller's own code. The dashboard must never use cookies.

**Tidy-ups while moving.** The dead code the roadmap already lists
(`/api/simulate-hook`, the `outbound_reply` and `session_event` listeners),
and the WebSocket `set_servo_position` field name (`position` where the
firmware reads `angle`), since the dashboard will rely on it.

**Tests.** The bridge has no test suite. Bus isolation is a security
property, so this work adds the first one (`node:test`): an event published
to one bus reaches only that bus; a key from one account can't name another
account's bus; a revoked key is refused; hosted mode ignores loopback trust.

**Bundling.** `firebase-admin` is large. It is loaded with a dynamic import
only in hosted mode and marked external in `scripts/bundle.mjs`, so the app's
single-file bridge doesn't grow.

### 5.2 Accounts and storage

Firebase Auth for sign-in. Firestore for records, reached only by the server
through the admin SDK; the security rules deny all client access, so the
server's API is the one authority.

| Path | Holds |
|---|---|
| `accounts/{uid}` | Created time, limits. |
| `accounts/{uid}/buses/{busId}` | Name, created time. |
| `accounts/{uid}/devices/{deviceId}` | Name, kind, model, created, last seen, last bus. |
| `device_keys/{sha256 of key}` | `uid`, `deviceId`. Keys are stored hashed. |

Key lookups are cached in memory. Revoking through the server clears the
cache entry at once. Pending pairings live in memory only; a restart loses
the ones in progress.

### 5.3 Dashboard

A static web app in `bridge-server/dashboard/`, built to static files and
served by `bridge-server` at `/`.

- **Hosted:** sign in with Firebase, then everything below.
- **Local:** no sign-in and one bus. The Mac app opens it with the local
  token. It shows the feed and robot settings; the account pages are hidden.

| Page | What it does |
|---|---|
| Buses | Create, rename, delete. |
| A bus | Live event feed, active sessions, devices on it now. |
| Devices | List, rename, revoke. "Add a robot" (enter its code, name it, pick a bus). "Add a machine or tool" (shows a key once, with a setup snippet per agent). |
| A robot | Colours, display mode (face, text, debug), arm movement on or off, an arm test move, and which bus it follows. Shows the robot's reported state; disabled while it is offline. |

Robot settings stay stored on the robot, as now. The robot page sends to that
one robot (`POST /api/clients/:id/send`) using today's message shapes
(`setColor`, `config_change`, `set_servo_position`). The bus-wide forms keep
working.

### 5.4 Mac app

- `embed-bridge.sh` bundles `bridge-server/` and the built dashboard.
- **Pairing:** "Sign in" in Settings starts pairing and opens the browser.
  The app stores its device ID and key in the Keychain. No Firebase SDK in
  the app.
- **Settings ▸ Bridge** gains a cloud section: the device name and a sign-out
  button; "Share this Mac's agents to" with a bus picker; "Include raw hook
  events" (off); "Dock robot follows" with This Mac or a bus; a status line.
- `BuiltInBridge` passes the relay options and the key to its child process,
  and restarts it when they change, as it already does for other settings.
- `BridgeSocket` and `BridgeEndpoint` learn `wss`, a bus and a key. The app
  honours `device.set_bus` for its Dock robot.
- `RobotMonitor` lists robots from device identity instead of User-Agent and
  IP address, which a proxy hides.
- "Open dashboard" in the menu, pointing at the local bridge or the hosted
  one.

### 5.5 Firmware (v4)

- **Provisioning:** the setup portal asks "This network's bridge" or "Sultana
  cloud". Cloud settings (server, device ID, key, bus) are stored once, not
  per WiFi network.
- **Boot in cloud mode:** WiFi, set the clock by NTP (certificate checks need
  it), pair if there is no key (show the code on screen), then connect. The
  LAN sweep in `BridgeDiscovery` is skipped.
- **Client:** `wss://` on port 443 with certificate checking, the key in an
  `Authorization` header, `?bus=` from stored state, `subscribe` with
  `max_text`. The installed WebSockets library (2.7.2) has
  `beginSslWithBundle` and `setExtraHeaders`.
- **Its own task.** A TLS handshake blocks for a second or more. The
  WebSocket loop moves to its own FreeRTOS task and hands parsed messages to
  the main loop through a queue, so the face keeps animating and
  `EventRouter` stays single-threaded.
- **New messages:** handle `device.set_bus`; send `device.state`.
- **Host build:** `robot/sultana-bot-v4/host/hal/` gets host versions of
  anything new, and new `.cpp` files go into `FIRMWARE_SRCS`.

v3 is unchanged and keeps working against a local bridge.

Not yet known, and only a device can answer: how the certificate bundle is
supplied in this Arduino core, the flash size after TLS is linked in, and how
long the handshake takes. `make test` covers behaviour; it can't cover any of
this.

### 5.6 Face editor

- `bridge.ts` takes an address, a key and an optional bus. The key is entered
  in the UI and kept in `localStorage`; `NEXT_PUBLIC_BRIDGE_TOKEN` remains
  the default. `?bus=` is added to every bus-scoped call and to the feed.
- Robot settings come off the Control page once the dashboard has them, with
  a link to the dashboard.

What the editor sends today, and what happens to each:

| Call | Used for | In the new system |
|---|---|---|
| `POST /hooksRaw/:agent` | Simulated agent events, log replay | Same, with `?bus=`. |
| `POST /api/raw/verb/*`, `/api/raw/emotion/*`, `/api/raw/broadcast` | Driving verbs and emotion | Same, with `?bus=`. Bus-wide. |
| `POST /api/raw/config/*`, `/api/raw/servo/hold` | Robot settings | Still valid. The UI moves to the dashboard. |
| `GET /api/health`, `/api/clients`, `/api/permissions` | Status | Same; the last two are per bus. |
| WebSocket `/ws?token=` | Feed, and the home page's live mirror | Same, with `&bus=`. |
| `/api/saveData`, `/api/loadFaceConfig`, `/api/bridgeLogs` | The editor's own routes | Unaffected, apart from the logs path. |

### 5.7 Plugin, forwarders and docs

- The Claude Code plugin does not change.
- The forwarders gain `BRIDGE_BUS`. With `BRIDGE_URL` and a device key in
  `BRIDGE_TOKEN` they can post straight to a hosted bridge.
- For an agent on a machine without the app there are two routes: run
  `bridge-server` there with `--upstream` (full fidelity, including assistant
  text), or post hooks straight to the hosted bridge (no assistant text
  mid-turn, since the transcript is on the agent's machine).
- Docs to update: `CLAUDE.md`, the top-level and `docs/` READMEs,
  `docs/bridge/*`, `docs/getting-started/*`, `docs/INSTALL.md`,
  `docs/firmware/BRIDGE_AND_EVENTS.md`, `robot/sultana-bot-v4/README.md`,
  and the roadmap.

## 6. Build order

Each step leaves the system working and says how to check it. Test bridges
run on spare ports with a clean environment, as `CLAUDE.md` describes.

| # | Step | Done when |
|---|---|---|
| 1 | Move the bridge to `bridge-server/`; tidy-ups; no behaviour change. | The README smoke test passes; the app builds and runs its bundled bridge; the face editor's Logs page still finds logs. |
| 2 | Buses: per-bus contexts, `?bus=`, `subscribe`, the single publish path, `raw_hook`, `max_text`, the `local` and `file` providers, the tests. | The new tests pass. Two buses on one test bridge are isolated. A local-mode bridge behaves as before for the current app and v3 firmware. |
| 3 | Relay. | A local-mode test bridge on 8797 relays to a hosted-mode one on 8798; a subscriber on 8798 sees the agent's events, and raw payloads only with the flag on. |
| 4 | Deploy with the `file` provider behind HTTPS; hosted-mode rules. Mac app: cloud settings with a pasted key. | From another network, the Dock robot follows a turn through the hosted bus. A hook post without a key is refused. |
| 5 | Firmware v4 cloud client, key set by a serial command. | On the device: the robot follows a turn from another network; the face keeps animating through a reconnect; the sketch fits. |
| 6 | Accounts: the `firebase` provider, management API, dashboard with buses and devices. | A new account can sign in, create a bus, add a machine and see its events in the feed. |
| 7 | Pairing, on the robot and in the app. Device-targeted messages, `device.state`, the robot page. | A robot with no key is paired from its on-screen code and moved between buses from the dashboard. Colours and display mode change from the robot page. |
| 8 | Face editor update; docs; roadmap. | Every call in §5.6 works against both a local bridge and the hosted one. |

Steps 5 and 7 need a working v4 robot. Steps 1 to 4, 6 and 8 don't.

## 7. Open decisions

The plan assumes the default in each row. None blocks steps 1 to 3.

| Decision | Default assumed | Why it matters |
|---|---|---|
| Does the dashboard run on local bridges too? | Yes | If robot settings leave the face editor and the dashboard is hosted-only, someone with no account has no way to change them. |
| Robot settings sent to one robot or the whole bus? | One robot from the dashboard's robot page; bus-wide forms still work | The server knows which connection is which robot once devices have identities, so it costs little. |
| Where the hosted server runs | Any host that keeps one Node process running and passes WebSockets | The buses are in memory, so there can be only one instance. A host that caps connection length (Cloud Run: 60 minutes) is fine; clients reconnect. |
| Firebase project and sign-in methods | A new project; Google and email link | Decides the dashboard's sign-in screen. |
| Raw payload cap on the hosted bridge | 1 MB | Full fidelity against bandwidth and memory per subscriber. |
| Does the relay forward local commands (`/api/raw/*`) upward? | No, only agent events and raw payloads | Tools that want to command cloud robots talk to the cloud bus directly. Forwarding both ways invites loops. |
| v3 and the cloud | v3 stays local-only | It was at 99% of its 1.2 MB app slot; TLS would need a new partition scheme. |
| The legacy Firebase mirror (`firebase.ts`) | Kept in local mode, off in hosted mode | Delete it instead if nothing still reads that database. |

## 8. Not in this plan

- Claude Code cloud sessions. They read only a repository's
  `.claude/settings.json`, need the server on their network allow-list, and
  could post straight to the hosted bridge with a device key in a header.
- Replaying current state to a client that reconnects.
- Keys limited to one bus or to publish-only.
- More than one server instance.
- Choosing a bus on the robot's own touch screen.
- Linux and Windows apps (already on the roadmap).

## 9. As built

The reference for what exists is
[`bridge-server/README.md`](../../../bridge-server/README.md), not this plan. The
differences:

- **Added routes and frames.** `GET /api/me` (who a credential is),
  `GET /api/pair/lookup` (what is waiting behind a code, so the dashboard can
  say before the person confirms), the WebSocket `emit_raw_hook` (how a relay
  sends raw payloads up) and `listen=0` on `/ws` (a relay asks not to be sent
  the bus's traffic). `GET /api/clients` on a hosted bridge with no bus named
  lists every connection of the account.
- **A hosted bridge passes on a raw payload only when the sender asks**
  (`?raw=1` on the hook POST, or a relay started with `--upstream-raw`),
  rather than whenever a subscriber wants them.
- **The robot checks its key at boot** (`CloudLink::checkKey`), so one
  removed in the dashboard pairs again after a restart. The setup page has a
  "Pair again, as a new device" box for doing it on purpose.
- **Both firmwares ask for trimmed text**, v3 included: it is one query
  parameter, and it fixes a bug v3 has on a LAN too.
- **v3 got the cloud client after all** (decided later): its board has 8 MB
  of flash, so it moved to a 3 MB app partition scheme and took v4's
  `CloudConfig`, `CloudLink`, bridge client and setup page. Its sketch is
  1.33 MB. Where this plan says cloud robots are v4 and v3 stays
  local-only, that no longer holds.
- **The `file` accounts provider writes changes back** to its file with keys
  hashed, which makes it usable for a small self-hosted server as well as
  for tests.
- **The Mac app's list of connected robots is unchanged.** It still reads
  this Mac's bridge and recognises robots by User-Agent; robots on the
  hosted bridge are listed in the dashboard instead.
- **The dashboard shows no raw payloads**, only that one arrived.
- **Extra tools:** `scripts/dev-bridges.mjs` (a throwaway hosted and local
  pair) and `scripts/fake-robot.mjs` (stands in for a robot).
- **Tidy-ups done on the way:** the `/api/simulate-hook` stub and the dead
  `outbound_reply` and `session_event` listeners are gone,
  `/api/raw/verb/overlay` passes `after_verb` on, and the package and the
  bridge agree on a version (0.4.0).

