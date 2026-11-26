# Running a hosted bridge

How to stand up a bridge on the internet, with accounts and buses, the way
`https://sultanabridge.of.glass` runs. You only need this to run your own:
using the existing one is in
[`getting-started/CLOUD.md`](getting-started/CLOUD.md), and everything the
server can do is in [`bridge-server/README.md`](../bridge-server/README.md#hosted-mode).

For a small server without Firebase (a few people you hand tokens to), use
the file-backed accounts instead: `--auth file`, described in the
[bridge README](../bridge-server/README.md#accounts). The rest of this page
is the Firebase setup.

## The host

The server is one Node process. It needs a host that:

- keeps **one** instance running all the time. Buses and their state live in
  memory, so it can't be scaled to several instances or to zero;
- passes WebSockets through. A host that caps connection length is fine:
  clients reconnect;
- serves your domain over HTTPS. Robots check the certificate against the
  public CA bundle built into the ESP32 core, so use an ordinary
  publicly-trusted certificate.

| Setting | Value |
|---|---|
| Node | 20 or newer |
| Build | `cd bridge-server && npm ci && npm run build` |
| Start | `node bridge-server/dist/index.js` |
| Health check | `GET /api/health` |
| Environment | `BRIDGE_MODE=hosted`, `BRIDGE_BEHIND_PROXY=1` if a reverse proxy is in front, and the two Firebase variables below |

The server listens on `PORT` if the host sets it (else `BRIDGE_PORT`, else
8787), on every interface. `BRIDGE_BEHIND_PROXY=1` makes it take client
addresses from `X-Forwarded-For`, which its rate limits need.

A restart forgets what is in memory (connections, sessions, pending
permissions). Accounts, buses and devices are in Firestore and survive.
Clients reconnect by themselves and pick up at the next event.

## Firebase

1. Create a project at <https://console.firebase.google.com>.
2. **Authentication ▸ Sign-in method:** enable **Google**. Enable
   **Email/Password**, and inside that same provider also turn on **Email
   link (passwordless sign-in)**. With only Email/Password on, the
   dashboard's emailed link fails with `OPERATION_NOT_ALLOWED`.
3. **Authentication ▸ Settings ▸ Authorised domains:** add your domain.
4. **Firestore Database:** create it (production mode), in a region near the
   host.
5. **Firestore ▸ Rules:** publish the contents of
   [`bridge-server/firestore.rules`](../bridge-server/firestore.rules). They
   deny everything: only the server reads and writes, through the admin SDK.
   From the command line:
   `cd bridge-server && firebase deploy --only firestore:rules --project <project id>`.
6. **Project settings ▸ General ▸ Your apps:** add a **Web app**. Set its
   config object on the host as `FIREBASE_WEB_CONFIG`: one line of JSON, with
   each quotation mark escaped as `\"`:
   ```
   {\"apiKey\":\"…\",\"authDomain\":\"…\",\"projectId\":\"…\",\"appId\":\"…\"}
   ```
   This is not a secret; the dashboard needs it to sign people in.
7. **Project settings ▸ Service accounts ▸ Generate new private key.** Set
   it on the host as the **secret** `FIREBASE_SERVICE_ACCOUNT`: base64 of
   the downloaded file's JSON on one line, with quotation marks left as they
   are and each `\n` in the private key written `\\n`. This puts that value
   on the clipboard:
   ```bash
   node -e 'const j = JSON.stringify(require(require("path").resolve(process.argv[1]))); process.stdout.write(Buffer.from(j.replaceAll(`\\n`, `\\\\n`)).toString("base64"))' ~/Downloads/your-key.json | pbcopy
   ```
   Don't commit the key. (On Google Cloud you can skip it: give the service
   the roles Cloud Datastore User and Firebase Authentication Admin, and set
   `FIREBASE_PROJECT_ID`.)

The server is forgiving about how both values are written (plain or escaped
quotation marks, `\n` or `\\n`; see
[`src/env-json.ts`](../bridge-server/src/env-json.ts)). If one is wrong its
log says which: it won't start with a service account it can't read, and it
warns when the web config is missing or unreadable.

## Checking it

- `curl https://<your domain>/api/health` answers with `"mode":"hosted"`.
- A hook with no key is refused with `401`:
  ```bash
  curl -i -X POST -H 'Content-Type: application/json' -d '{}' 'https://<your domain>/hooks/claude?bus=x'
  ```
- Opening the domain shows the sign-in page. After signing in there is a
  bus called Main.
- A stand-in robot connects and prints what the bus carries. Make it a key
  first (Devices ▸ **Add a machine or tool**), and keep the key in a file
  outside the repo:
  ```bash
  node bridge-server/scripts/fake-robot.mjs --url https://<your domain> --key "$(cat ~/.sultana-test-key)" --bus <bus id>
  ```
- Then the real things, as [`getting-started/CLOUD.md`](getting-started/CLOUD.md)
  describes them: the Mac app signs in and shares to a bus, and a robot
  pairs by code and reacts.

## Pointing things at your own server

- **The Mac app:** Settings ▸ Bridge ▸ Sultana cloud has the server's
  address, changeable while signed out.
- **A robot:** the setup page's **Cloud server** field, or `/set-cloud <url>`
  over serial.
- **The face editor's Control page:** its Bridge field.

## Trying changes before deploying

`node bridge-server/scripts/dev-bridges.mjs` runs a throwaway hosted bridge
on port 8798 with a made-up account (file-backed, no Firebase) and a local
bridge on 8797 relaying to it; `--lan` lets a robot on your network reach
it, without TLS. `npm test` covers the hosted-mode rules, and
`npm run test:firebase` runs the Firebase-backed accounts inside the
Firebase emulators, touching no real project. See the
[bridge README](../bridge-server/README.md#tests-and-trying-things).
