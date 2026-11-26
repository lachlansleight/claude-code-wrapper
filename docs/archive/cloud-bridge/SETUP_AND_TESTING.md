# Cloud bridge: setting it up and testing it end to end

> **Archived 2026-11-26.** The checklist written before the hosted bridge
> was first deployed: what had been tested by then, what to set up, and the
> end-to-end tests. It has been set up and run since, so its "not tested"
> statements are history. Setting up a hosted bridge is now in
> [`docs/HOSTING.md`](../../HOSTING.md).

Everything in [`CLOUD_BRIDGE_PLAN.md`](PLAN.md) is written. This
page is what it takes to run the real thing and check all of it: what has
been tested already, what you need to set up, and the tests to run once you
have, in order.

## What has and hasn't been tested

| Part | Tested | Not tested |
|---|---|---|
| Bridge server | `npm test` (24 tests: bus isolation, accounts, pairing, revoking, the relay, hosted-mode rules) with the file-backed accounts. `npm run test:firebase` (3 tests: sign-in, records in Firestore, two people kept apart, pairing) with the Firebase-backed accounts, against the Firebase emulators | A real Firebase project: credentials, the security rules as deployed, and real sign-in tokens |
| Dashboard | In a browser against a local hosted-mode bridge: sign-in by token, buses, live feed, devices, pairing, robot settings, moving a robot between buses; and on a local bridge | Firebase sign-in (Google, email link). Light mode and phone widths were not looked at |
| Mac app | Builds. Run once against test bridges: its bridge relayed a hook to a hosted bus and its Dock robot, following that bus, reacted | Signing in by pairing code through the UI (the key came from an environment variable), sign-out, the pickers, a Release build |
| Face editor | The Control page drove a hosted bus (key, bus picker, simulated agent, arm) and still talks to a 0.3.0 bridge | The Logs replay and home page against a hosted bridge |
| Firmware v4 | Builds with `arduino-cli`: 1,404,523 bytes, 44% of its 3 MB app slot. `make test` passes | **Nothing has run on a board.** TLS, the background task, pairing, the portal page and the pairing screen are all unproven |
| Firmware v3 | Has the same cloud client. Builds with `arduino-cli` for the XIAO ESP32-S3 with the 3 MB app scheme: 1,330,855 bytes, 39% of the slot. `make test` passes | **Nothing has run on a board**, as for v4. Also unproven: that there is enough internal RAM for TLS beside the framebuffer (no PSRAM in use), and that the pairing screen fits the round 240-pixel panel |
| Deployment | — | Nothing is deployed. `sultanabridge.of.glass` has never served this |

`scripts/fake-robot.mjs` stood in for the robot throughout: it speaks the
same protocol the firmware's cloud client was written to.

## Part 1: on this Mac, no setup

This repeats what was tested, so you can see it yourself.

```bash
cd bridge-server
npm install
npm test
npm run test:firebase
```

```bash
npm run build
node scripts/dev-bridges.mjs
```

That runs two throwaway bridges that touch neither port 8787 nor your
settings: a hosted-mode one on 8798 and a local one on 8797 relaying to it.
Then, in other terminals:

```bash
node scripts/fake-robot.mjs --url http://127.0.0.1:8798 --key sdk_dev_robot --bus bus_main
```

```bash
curl -s -H 'Content-Type: application/json' http://127.0.0.1:8797/hooks/claude \
  -d '{"hook_event_name":"UserPromptSubmit","session_id":"s1","prompt":"hello"}'
```

- Open `http://127.0.0.1:8798` and sign in with `dev-user-token`. The Main
  bus's page should show the event, and the fake robot's terminal should
  print it.
- Open the Desk robot's page and change its display mode, colours and bus;
  the fake robot prints each.
- `node scripts/fake-robot.mjs --url http://127.0.0.1:8798 --pair` prints a
  code; add it under Devices ▸ Add a robot or a Mac.
- `http://127.0.0.1:8797/#token=dev` is the local bridge's dashboard.

## Part 2: what to set up

Three things, independent of each other. Hosting and Firebase are needed for
the real server; the toolchain is needed for the robot.

### 2a. Hosting

The server is one Node process. It needs a host that:

- keeps **one** instance running all the time (buses live in memory, so no
  autoscaling to several, and no scaling to zero);
- passes WebSockets through;
- serves `sultanabridge.of.glass` over HTTPS.

Set it to deploy from the `cloud-bridge` branch with:

| Setting | Value |
|---|---|
| Node | 20 or newer (24 matches the Mac app's) |
| Build | `cd bridge-server && npm ci && npm run build` |
| Start | `node bridge-server/dist/index.js` |
| Health check | `GET /api/health` |
| Environment | `BRIDGE_MODE=hosted`, `BRIDGE_BEHIND_PROXY=1`, and the Firebase variables from 2b |

The server listens on `PORT` if the host sets it (else `BRIDGE_PORT`, else
8787) and on every interface.

Check: `curl https://sultanabridge.of.glass/api/health` answers
`{"ok":true,…,"mode":"hosted",…}`. Before Firebase is configured the server
still starts and answers that, but nobody can sign in, and its log warns
that `FIREBASE_WEB_CONFIG` is missing.

Then tell me: which platform it is, whether I may push to `cloud-bridge` or
you will, and how I can see its logs (a CLI I can run here, or you paste
them). Nothing has been pushed yet.

### 2b. Firebase

1. Create a project at <https://console.firebase.google.com>.
2. **Authentication ▸ Sign-in method:** enable **Google**, and enable
   **Email/Password** with **Email link (passwordless sign-in)** turned on.
3. **Authentication ▸ Settings ▸ Authorised domains:** add
   `sultanabridge.of.glass`.
4. **Firestore Database:** create it (production mode), in a region near the
   host.
5. **Firestore ▸ Rules:** replace the rules with the contents of
   [`bridge-server/firestore.rules`](../../../bridge-server/firestore.rules) and
   publish. They deny everything: only the server reads and writes.
6. **Project settings ▸ General ▸ Your apps:** add a **Web app**. Copy its
   config object and set it on the host as `FIREBASE_WEB_CONFIG`: one line
   of JSON, with each quotation mark escaped as `\"`:
   ```
   {\"apiKey\":\"…\",\"authDomain\":\"…\",\"projectId\":\"…\",\"appId\":\"…\"}
   ```
   This is not a secret; the dashboard needs it to sign people in.
7. **Project settings ▸ Service accounts ▸ Generate new private key.** Set
   it on the host as the **secret** `FIREBASE_SERVICE_ACCOUNT`, as base64 of
   the downloaded file's JSON written this way: on one line, quotation marks
   left as they are, and each `\n` in the private key written `\\n`. This
   puts that value on the clipboard:
   ```bash
   node -e 'const j = JSON.stringify(require(require("path").resolve(process.argv[1]))); process.stdout.write(Buffer.from(j.replaceAll(`\\n`, `\\\\n`)).toString("base64"))' ~/Downloads/your-key.json | pbcopy
   ```
   Don't commit the key or paste it into a chat.
   (On Google Cloud you can skip the key: give the service the roles Cloud
   Datastore User and Firebase Authentication Admin, and set
   `FIREBASE_PROJECT_ID`.)

   If either value is wrong the server says which in its log: it won't start
   with a service account it can't read, and it warns when the web config is
   missing or unreadable.
8. Redeploy. Open `https://sultanabridge.of.glass`: you should get the
   sign-in page, and after signing in, a bus called Main.

So that I can test against it from this Mac: in the dashboard, Devices ▸ Add
a machine or tool, name it "Claude's tests", and save the key it shows to a
file outside the repo (for example `~/.sultana-test-key`, mode 600). Tell me
the path and a bus ID. I'll read the key from the file and never print it.

To re-run the Firebase-backed accounts without touching the real project,
`cd bridge-server && npm run test:firebase` starts the Auth and Firestore
emulators around the tests (the `firebase` CLI and Java are already on this
Mac). `bridge-server/firebase.json` also lets you publish the rules from the
command line instead of pasting them:
`firebase deploy --only firestore:rules --project <your project id>`.

### 2c. The robot's toolchain

`arduino-cli` builds both firmwares on this Mac now that Rosetta is
installed (its `ctags` is Intel-only), so I can build and flash a board on
USB. To do it from the Arduino IDE instead, use the board options in each
robot's README:
[`sultana-bot-v4`](../../../robot/sultana-bot-v4/README.md) (USB CDC On Boot
enabled, PSRAM enabled, the 3 MB app partition) and
[`sultana-bot-v3`](../../../robot/sultana-bot-v3/README.md#build-and-flash) (PSRAM
disabled, 8 MB flash, the 3 MB app partition).

A working robot of either kind (screen at least) is needed for Part 3's
robot tests. They are written for v4; a v3 runs the same steps.

### 2d. The Mac app

```bash
sultana-app/macos/install.sh
```

builds the app with the new bridge and replaces the copy in `/Applications`
(it quits the running one first). The Claude Code plugin hasn't changed, so
there is nothing to update there.

## Part 3: the tests

In this order, so each one rests on things already shown to work. A tick
box is something a person has to look at; the rest I can run if you point
me at the server and the key file.

### 3.1 Nothing local broke

- [ ] With the new app installed and no account: start a Claude Code turn.
      The Dock robot reacts as before.
- [ ] Sultana ▸ Open Dashboard shows this Mac's bridge: events arrive in the
      feed as the agent works.
- [ ] A v3 robot on your network (if one is to hand) still connects to the
      app's bridge and reacts, and appears under Connected in the dashboard.

### 3.2 The hosted server

- `curl https://sultanabridge.of.glass/api/health` says `"mode":"hosted"`.
- A hook POST with no key is refused:
  `curl -i -X POST -H 'Content-Type: application/json' -d '{}' 'https://sultanabridge.of.glass/hooks/claude?bus=x'`
  answers `401`.
- [ ] Sign in with Google. A Main bus exists.
- [ ] Sign out, and sign in with an emailed link.
- [ ] Create a second bus, rename it, delete it.
- With the test key: the fake robot connects
  (`node bridge-server/scripts/fake-robot.mjs --url https://sultanabridge.of.glass --key "$(cat ~/.sultana-test-key)" --bus <bus id>`)
  and appears on the bus's page; a local test bridge relays to the bus and
  the fake robot prints the events.
- [ ] Restart the server from the host's console. The dashboard feed says
      Reconnecting, then Live; the fake robot reconnects by itself.

### 3.3 The Mac app on the hosted server

- [ ] Settings ▸ Bridge ▸ Sultana cloud ▸ Sign In…: the browser opens with
      the code filled in; after Add to my account, the app shows This Mac and
      "Sharing to Main."
- [ ] Start a Claude Code turn: the bus's page shows the events, labelled
      with this Mac's name.
- [ ] Set Dock robot follows to Main: the status reads "Following Main on
      sultanabridge.of.glass" and the Dock robot still reacts.
- Turn on Include raw hook events, then record the bus with raw payloads
  asked for, and start a turn. The recording should hold `raw_hook` frames;
  with the setting off, none.
  ```bash
  BRIDGE_TOKEN="$(cat ~/.sultana-test-key)" node bridge-server/scripts/record-ws.mjs /tmp/raw.jsonl \
    --url 'wss://sultanabridge.of.glass/ws?bus=<bus id>&raw=1' --duration 60
  ```
- [ ] Remove this Mac under Devices. Within a few seconds Settings says the
      server didn't accept this Mac's key; closing and reopening Settings
      signs it out with a note saying why.
- [ ] Sign Out, then Sign In… again.

### 3.4 The robot, first without TLS

This separates "the protocol works on the robot" from "TLS works on the
robot".

1. `node bridge-server/scripts/dev-bridges.mjs --lan`
2. Flash the v4 firmware. In its serial monitor:
   `/set-cloud http://<this Mac's IP>:8798`
3. - [ ] The robot restarts and shows a pairing code.
   - [ ] Enter it at `http://127.0.0.1:8798` (Devices ▸ Add a robot or a
         Mac). The robot shows its face within a few seconds.
4. Post the `curl` hook from Part 1 to port 8797.
   - [ ] The robot reacts.
5. - [ ] In the dashboard, the robot's page shows its real settings; changing
         display mode, arm movement, colours and the arm test all act on the
         robot; moving it to the Cursor bus and back works.
6. - [ ] Stop the bridges for ten seconds and start them again: the face
         keeps animating throughout, and the robot reconnects.

Things worth writing down from the serial log: any `ws:` warnings, and how
long after boot `bridge: hello` appears.

### 3.5 The robot on the real server

1. Hold BOOT at power-on, join the robot's WiFi, choose Sultana cloud, save.
   (Or `/set-cloud https://sultanabridge.of.glass` over serial.)
2. - [ ] It sets its clock, shows a code, and pairs from the real dashboard.
3. - [ ] With the Mac sharing to the same bus, a Claude Code turn shows on
         the robot. Try it with the robot on a different network (a phone
         hotspot).
4. - [ ] Remove the robot under Devices and restart it: it shows a new code.
5. Tell me the sketch size, and if you can, the free heap after connecting
   (I'll add a serial command for it if it is tight).

If the TLS connection never comes up, the serial log's first `ws:` or
`cloud:` warning is what I need; the usual causes are the clock not being
set and the certificate's root not being in the core's bundle.

### 3.6 An agent on another machine

- From another machine (or this one, with a different session):
  `BRIDGE_URL=https://sultanabridge.of.glass BRIDGE_TOKEN=<key> BRIDGE_BUS=<bus>`
  with `forwarders/claude-hook-forward.mjs`, as
  [`CLOUD.md`](../../getting-started/CLOUD.md#an-agent-on-another-machine) describes.
  Events appear on the bus.
- The relaying bridge, the same way.

### 3.7 The face editor

- [ ] On the Control page, set Bridge to `https://sultanabridge.of.glass`,
      Key to a device key, choose a bus. Start a simulated turn: the robot on
      that bus reacts, and the feed shows it.
- [ ] Point it back at a local bridge and check the Logs page still replays.

### 3.8 Two accounts stay apart

- [ ] Sign in to the dashboard with a second Google account. It sees none
      of the first account's buses or devices.
- With a key from each account: the second account's key gets `404` for the
  first account's bus ID. (`npm test` covers this against the file-backed
  accounts; this checks it against Firebase.)

## After the tests

- Merge `cloud-bridge` and cut a release of the Mac app
  ([`INSTALL.md`](../../INSTALL.md), `sultana-app/macos/release.sh`).
- Move [`CLOUD_BRIDGE_PLAN.md`](PLAN.md) to `archive/` and take
  the "not yet run" notes out of the roadmap and the v4 README.
