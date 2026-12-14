# Configuration, HAL and utilities

The smaller-but-load-bearing layer: display, settings storage, WiFi and
bridge provisioning, the hosted-bridge settings, serial commands, and the
utilities everything else depends on. This page describes v3. v4's HAL is different (QSPI display,
stepper, LED ring, touch, IMU, speaker, microphone, pins in
`src/hal/Board.h`); see its [README](../../robot/sultana-bot-v4/README.md).
Settings, provisioning, the hosted-bridge settings, WiFi and the utilities
work the same way in both.

## Display (v3)

`src/hal/Display.{h,cpp}`. 240×240 round GC9A01 panel via TFT_eSPI.

```cpp
namespace Display {
    void begin();
    void setBrightness(uint8_t pct);    // 0..100; no-op without TFT_BL
    TFT_eSprite& sprite();
    bool ready();
    void pushFrame();                   // DMA blit, brackets startWrite/endWrite

    void drawConnecting(const char* ssid);
    void drawPortalScreen(const char* ssid, const char* ip);
    void drawFailedToConnect();
    void drawSearchingForBridge(uint16_t scanned, uint16_t total);  // total 0 = no progress line
    void drawBridgeNotFound();
    void drawCloudConnecting(const char* host);     // a hosted bridge
    void drawCloudUnreachable(const char* host);
    void drawPairingCode(const char* code, const char* site);
}
```

`pushFrame()` is the only path to the panel. Renderers draw into
`Display::sprite()`, and `FrameController` calls `pushFrame()` at the end
of every frame it renders. The `draw*` screens draw into the same sprite
and push it themselves, during the blocking setup phases (WiFi, portal,
bridge discovery, pairing with a hosted bridge).

### The GC9A01 panel

- 1.28" round IPS, 240×240, 16-bit RGB565.
- 4-wire SPI (CS, SCK, MOSI, DC) plus reset. MISO is unused: the panel
  is write-only from the MCU's side. 3.3 V logic.
- The breakout on the robot has no backlight pin; the backlight is wired
  to VCC, so `setBrightness()` does nothing. With `TFT_BL` defined it
  would be LEDC PWM.
- Panel RAM is undefined at power-on, and most of the vendor init
  sequence is undocumented tuning registers. TFT_eSPI handles both; don't
  write an init sequence from scratch.

### TFT_eSPI and `User_Setup.h`

TFT_eSPI bakes its driver and pins in at compile time from a file called
`User_Setup.h`. `arduino-cli` (which the Arduino IDE 2 builds with) puts the
sketch folder first on the include path, for libraries too, so the copy
that gets compiled is
[`robot/sultana-bot-v3/User_Setup.h`](../../robot/sultana-bot-v3/User_Setup.h);
a toolchain that doesn't do that reads the copy in the library's own folder
instead, and the file has to be installed there. `config.h` can't override
display pins: if the wiring changes, edit `User_Setup.h` and recompile. It
sets:

- `GC9A01_DRIVER`, 240×240.
- `USE_HSPI_PORT`, which selects SPI2 on the S3. Without it DMA is
  unstable and only the first frame renders.
- The pins, with `TFT_MISO -1`. Avoid the S3's strapping pins (such as
  GPIO 0, 45, 46) for `TFT_DC`.
- `SPI_FREQUENCY` 80 MHz; drop to 40 MHz if the picture glitches.
- The fonts the text screens use: `LOAD_GLCD`, `LOAD_FONT2`, `LOAD_FONT4`
  (plus `LOAD_GFXFF` and `SMOOTH_FONT`).
- Optionally `DISABLE_MOTORS`, which is not a TFT_eSPI setting:
  `hal/Motion.cpp` reads the same file, and with it defined never starts
  the servo (see [`MOTION.md`](MOTION.md)).

### The framebuffer

`Display::begin()` allocates a full-screen 16-bpp `TFT_eSprite`:
240 × 240 × 2 = 115 200 bytes. It **must live in internal SRAM**, not
PSRAM: the ESP32-S3's SPI master DMA isn't safe from PSRAM. The build has
PSRAM on, and the core sends any plain allocation over 4 KB there first, so
`begin()` raises that limit (`heap_caps_malloc_extmem_enable`) while the
sprite allocates and then checks the result with `esp_ptr_internal`. If
allocation fails, or lands outside internal RAM, `ready()` returns false
and nothing renders.

## Settings

`src/hal/Settings.{h,cpp}`. NVS-backed runtime settings, in the
`settings_v3` namespace. A `schema` key gates the namespace: on a
mismatch it is reset to the compiled-in defaults.

Stored values:

- **Face mode** — `faceModeEnabled()`: face or text rendering.
- **Motors disabled** — `motorsDisabled()`: hold the arm at centre.
- **Sound** (v4 only) — `soundVolume()`, 0 to 100, and `soundMuted()`.

Colours are not among them. The face's two colours, the background and
the foreground (the eyes, mouth and text), belong to the face preset:
`Preset::background` and `foreground` in `src/face/FacePreset.h`.
Mood-ring colours come from `FaceParams` `ring_r/g/b`. There is no palette
and no frame that sets a colour. To change the built-in preset's two
colours, edit `colours` in the face editor's snapshot and regenerate; see
[`face-editor/EDITOR_OUTPUT.md`](../../face-editor/EDITOR_OUTPUT.md).
`begin()` removes the palette keys (`c0` to `c19`) that a build with a
palette left in the namespace.

A change to face mode or motors bumps `settingsVersion()`.
`FrameController` watches it and, when it moves, re-seeds the mood ring
and resets the emotion-smoothing clock. Sound changes leave it alone.

## Provisioning

`src/hal/Provisioning.{h,cpp}` and `ProvisioningUI.{h,cpp}`. The WiFi and
bridge credential store, with multi-network memory and a captive portal.
The user-facing flow is in
[`OVERVIEW.md`](OVERVIEW.md#provisioning-portal).

### Storage

NVS namespace `bridge_cfg`:

- **`nets`** — up to 8 remembered networks (`kMaxKnownNetworks`), most
  recent first. Each entry is SSID, password, bridge host, port and token,
  tab-separated, one per line, so each network keeps its own bridge
  endpoint.
- **Legacy single set** — `ssid`, `pass`, `host`, `port`, `token`: the
  most recent network again, used when the list is empty. Missing keys
  fall back to the `WIFI_*` and `BRIDGE_*` defaults in `config.h`.
- **`portal_once`** — the one-shot "open the portal on next boot" flag.

`setBridgeAddress()` re-points the most recent network's bridge host and
port (and the legacy keys). Bridge discovery calls it when it finds the
bridge somewhere new, and so does the `/set-provisioning-address` serial
command.

### Boot decision

`sultana-bot-v3.ino` runs the portal if any of:

- Not every legacy key is stored (`load()` returns false).
- A one-shot portal request is queued (`requestOneTimePortal()`, consumed
  at startup).
- The BOOT button (GPIO 0, `PORTAL_BUTTON_PIN`) is held for 800 ms.

Otherwise it tries each remembered network in order with
`WifiMgr::tryConnect(ssid, password, 15000)`. If none connects, it shows
the failed-to-connect screen and opens the portal.

With WiFi up, `CloudConfig::load()` decides which bridge: the hosted one if
it is enabled, else one on this network.

### Portal

- Open soft-AP named `robot-XXXX` (from the MAC); 192.168.4.1 by default.
- HTTP form on `/` for SSID and password, and a choice of bridge: on this
  WiFi network (host, port and token), or Sultana cloud (the hosted
  bridge's address, and a box to pair again as a new device).
- `/save` remembers the network (moving it to the head of the list),
  stores the choice in `CloudConfig`, and reboots; `/forget` and
  `/forget_all` wipe `bridge_cfg` and `cloud_cfg` and reboot; any other
  path redirects to `/`.
- `ProvisioningUI::begin()` registers the portal-state callback so
  `Display::drawPortalScreen()` shows the SSID and IP.
- It blocks forever; the only way out is a reboot.

### Public API

```cpp
namespace Provisioning {
    bool   load(Config&);
    void   save(const Config&);
    size_t loadNetworks(NetEntry*, size_t maxCount);
    void   rememberNetwork(const NetEntry&);
    void   clear();
    void   setBridgeAddress(const String& host, uint16_t port);
    String deviceName();               // robot-XXXX, from the MAC: the portal's SSID, and its name on a hosted bridge

    void   requestOneTimePortal();
    bool   consumeOneTimePortalRequest();

    bool   shouldEnterPortal();        // samples the BOOT button for 800 ms
    void   onPortalState(PortalStateHandler);
    void   runPortal(const Config&);   // blocks until reboot
}
```

## CloudConfig

`src/hal/CloudConfig.{h,cpp}`. What the robot needs to reach a hosted bridge
("Sultana cloud"), in its own NVS namespace, `cloud_cfg`. It is stored once,
not per WiFi network: the hosted bridge is the same wherever the robot is.

| Key | Holds | Default |
|---|---|---|
| `enabled` | Use the hosted bridge instead of one on this network | off |
| `host`, `port`, `tls` | The hosted bridge. Chosen in the portal | `sultanabridge.of.glass`, 443, on |
| `device`, `key` | This robot's identity there, written by pairing. The key is good for every bus in the account | empty |
| `bus` | The bus this robot follows. Robot state, not part of the credential: the dashboard can change it while the robot runs | empty |

```cpp
namespace CloudConfig {
    void load(Config&);
    void setServer(bool enabled, const String& host, uint16_t port, bool tls);
    void setCredentials(const String& deviceId, const String& key, const String& bus);
    void setBus(const String& bus);
    void clearCredentials();           // pair again next boot
    void clear();
    bool parseUrl(const String& url, String& host, uint16_t& port, bool& tls);
}
```

Pointing at a different host or port forgets the device ID, key and bus,
which belong to the old one. `parseUrl` takes `https://host[:port]`,
`http://host:port` (a test bridge without TLS) or a bare host, which means
TLS on 443. What uses all this is
[`CloudLink`](BRIDGE_AND_EVENTS.md#the-hosted-bridge-cloudconfig-and-cloudlink).

## WiFiManager

`src/hal/WiFiManager.{h,cpp}`. Thin wrapper over the Arduino `WiFi`
station API.

```cpp
namespace WifiMgr {
    bool tryConnect(const char* ssid, const char* password, uint32_t timeoutMs);
    void tick(const char* ssid, const char* password);   // reconnect
    bool isConnected();
}
```

`tick()` checks the link every 2 s and restarts the connection if it has
dropped. The WebSocket client notices the lost connection on its own and
keeps retrying.

## Serial commands

`src/hal/SerialDebugging.{h,cpp}`. On the USB serial console at 115200
baud, one command per line; the boot log lists them.

| Command | Effect |
|---|---|
| `/reboot` | Restart |
| `/provision` | Set the one-shot flag and restart into the portal |
| `/clear-provisioning` | Wipe every stored network, the legacy keys and the hosted-bridge settings. Doesn't restart |
| `/set-provisioning-address <url>` | Set the bridge host and port (e.g. `http://192.168.1.150:8787`; scheme and path optional) for the most recent network, then restart |
| `/cloud` | Print the hosted-bridge settings (never the key itself) |
| `/set-cloud <url>` | Use a hosted bridge, e.g. `https://sultanabridge.of.glass`, or `http://<ip>:<port>` for a test bridge on the LAN without TLS. Restarts |
| `/cloud-off` | Go back to a bridge on this network. Restarts |
| `/cloud-forget` | Forget this robot's key, so it pairs again. Restarts |
| `/set-cloud-key <key> [bus]` | Set the key by hand, skipping pairing (for testing). Restarts |
| `/cloud-stash`, `/cloud-unstash` | Copy the hosted-bridge settings, key included, aside; put them back (and restart). For pointing a robot at a test bridge and returning it without pairing again |
| `/preset` | Which face preset is running, whether it is on trial, the stored record, anything refused |
| `/preset-check` | Ask the hosted bridge again which preset to run |
| `/preset-builtin` | Go back to the built-in face and refuse the preset that was running. Restarts. See [`STORED_PRESETS.md`](STORED_PRESETS.md#the-escape) |

v4 adds commands for its hardware (backlight, touch, IMU, speaker,
microphone, LED ring, stepper); see its
[README](../../robot/sultana-bot-v4/README.md#bringing-it-up).

## Utilities

### DebugLog

`src/core/DebugLog.h`. Logging macros over `Serial.printf`:

| Macro | Tag | Use for |
|---|---|---|
| `LOG_INFO(…)` | `[INFO ]` | General lifecycle |
| `LOG_WARN(…)` | `[WARN ]` | Recoverable problems |
| `LOG_ERR(…)` | `[ERROR]` | Errors, allocation failures |
| `LOG_WS(…)` | `[ws   ]` | WebSocket transport |
| `LOG_EVT(…)` | `[evt  ]` | Parsed agent events |

All append a trailing newline.

### AsciiCopy

`src/core/AsciiCopy.{h,cpp}`. UTF-8 → display-safe ASCII.

The TFT bitmap fonts only carry 7-bit ASCII glyphs, but bridge payloads
are arbitrary UTF-8. `AsciiCopy` decodes UTF-8 codepoints and:

- Substitutes common non-ASCII (curly quotes → `"` / `'`, em dash →
  `--`, ellipsis → `...`, arrows → `->`, degree → `deg`, …).
- Drops unrecognised non-ASCII and control bytes (newlines kept only by
  `copyPreserveNewlines()`).
- Truncates cleanly to the destination size (no half-written multi-byte
  sequences).

```cpp
namespace AsciiCopy {
    void copy(char* dst, size_t cap, const char* src);
    void copyPreserveNewlines(char* dst, size_t cap, const char* src);
    void basename(const char* path, char* out, size_t cap);
}
```

**Every string that goes into `SceneContext` for display passes through
this.** A new string field that skips it will eventually show garbage
glyphs from a non-ASCII path or emoji-laden assistant text.

## `config.h`

Per-board settings live in `src/config.h`; `src/config.example.h` is the
template to copy it from. It defines the WiFi and bridge defaults
(`WIFI_SSID`, `WIFI_PASSWORD`, `BRIDGE_HOST`, `BRIDGE_PORT`,
`BRIDGE_TOKEN`), which only apply until the robot is provisioned, and
`SERVO_PIN`. `PORTAL_BUTTON_PIN` can be defined there too (default
GPIO 0). `DEBUG_WS_VERBOSE` is defined but nothing reads it. v3's host
build also compiles with this file, for `SERVO_PIN`; v4's host build and
the Mac app don't need one.

Display pins don't live here: TFT_eSPI takes them from `User_Setup.h`
(above).
