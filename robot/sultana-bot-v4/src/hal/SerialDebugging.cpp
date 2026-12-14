#include "SerialDebugging.h"

#include <Arduino.h>

#include "../app/StoredPreset.h"
#include "../bridge/PresetSync.h"
#include "../core/DebugLog.h"
#include "../face/PresetBlob.h"
#include "Board.h"
#include "CloudConfig.h"
#include "Display.h"
#include "Imu.h"
#include "LedRing.h"
#include "Mic.h"
#include "Motion.h"
#include "PresetStore.h"
#include "Provisioning.h"
#include "Settings.h"
#include "Sound.h"
#include "Stepper.h"
#include "Touch.h"

namespace SerialDebugging {

namespace {

// Parse a bridge endpoint like "http://192.168.1.150:8787" (scheme and
// trailing path optional) into host + port. Returns false if a host and
// a valid 1..65535 port can't be extracted.
bool parseBridgeUrl(const String& in, String& host, uint16_t& port) {
  String s = in;
  s.trim();

  const int scheme = s.indexOf("://");
  if (scheme >= 0) s = s.substring(scheme + 3);

  const int slash = s.indexOf('/');
  if (slash >= 0) s = s.substring(0, slash);

  const int colon = s.lastIndexOf(':');
  if (colon < 0) return false;

  host = s.substring(0, colon);
  const long p = s.substring(colon + 1).toInt();
  if (host.length() == 0 || p <= 0 || p > 65535) return false;

  port = (uint16_t)p;
  return true;
}

// Split "a b c" into up to @p max integers. Returns how many were found.
size_t parseInts(const String& arg, long* out, size_t max) {
  size_t count = 0;
  int start = 0;
  const int len = (int)arg.length();
  while (count < max && start < len) {
    while (start < len && arg[start] == ' ') ++start;
    if (start >= len) break;
    int end = arg.indexOf(' ', start);
    if (end < 0) end = len;
    out[count++] = arg.substring(start, end).toInt();
    start = end + 1;
  }
  return count;
}

bool touchWatch = false;

void showLeds(uint8_t r, uint8_t g, uint8_t b, uint32_t holdMs) {
  LedRing::setAll(r, g, b, LedRing::kTestLevel);
  LedRing::show();
  delay(holdMs);
}

// Hardware checks, one part at a time. Returns true if @p cmd was one.
bool dispatchHardware(const String& cmd, const String& arg) {
  long n[3] = {0, 0, 0};
  const size_t count = parseInts(arg, n, 3);

  if (cmd == "/beep") {
    const uint16_t hz = count >= 1 ? (uint16_t)constrain(n[0], 50L, 10000L) : 880;
    const uint16_t ms = count >= 2 ? (uint16_t)constrain(n[1], 10L, 5000L) : 200;
    LOG_INFO("serial: /beep %u Hz for %u ms (sound %s)", (unsigned)hz, (unsigned)ms,
             Sound::ready() ? "ready" : "NOT ready");
    Sound::beep(hz, ms);
    return true;
  }
  if (cmd == "/chord") {
    // Four voices at once, one of each waveform: C major 7th.
    static const struct {
      Synth::Wave wave;
      uint8_t midi;
    } kChord[] = {
        {Synth::Wave::Sine, 60}, {Synth::Wave::Triangle, 64}, {Synth::Wave::Square, 67}, {Synth::Wave::Saw, 71}};
    LOG_INFO("serial: /chord");
    for (size_t i = 0; i < sizeof(kChord) / sizeof(kChord[0]); ++i) {
      const Synth::NoteParams p = {kChord[i].wave, Synth::midiToHz(kChord[i].midi), 0.5f, 20.0f, 200.0f, 0.6f, 400.0f};
      Sound::noteOn(p, Sound::kBeepTag, 800);
    }
    return true;
  }
  if (cmd == "/noise") {
    const uint8_t midi = count >= 1 ? (uint8_t)constrain(n[0], 36L, 84L) : 72;
    LOG_INFO("serial: /noise at note %u", (unsigned)midi);
    const Synth::NoteParams p = {Synth::Wave::Noise, Synth::midiToHz(midi), 0.6f, 0.0f, 0.0f, 1.0f, 150.0f};
    Sound::noteOn(p, Sound::kBeepTag, 400);
    return true;
  }
  if (cmd == "/volume") {
    if (count >= 1) {
      Settings::setSoundVolume((uint8_t)constrain(n[0], 0L, 100L));
      Sound::setVolume(Settings::soundVolume());
    }
    LOG_INFO("serial: volume %u%%%s", (unsigned)Sound::volume(), Sound::muted() ? " (muted)" : "");
    return true;
  }
  if (cmd == "/mute") {
    Settings::setSoundMuted(count >= 1 ? n[0] != 0 : !Sound::muted());
    Sound::setMuted(Settings::soundMuted());
    LOG_INFO("serial: sound %s", Sound::muted() ? "muted" : "on");
    return true;
  }
  if (cmd == "/led") {
    // The main loop repaints the ring with the mood colour, so a test
    // colour is held here (blocking) instead.
    if (count >= 3) {
      LOG_INFO("serial: /led %ld %ld %ld for 3 s", n[0], n[1], n[2]);
      showLeds((uint8_t)constrain(n[0], 0L, 255L), (uint8_t)constrain(n[1], 0L, 255L),
               (uint8_t)constrain(n[2], 0L, 255L), 3000);
    } else {
      LOG_INFO("serial: /led test: red, green, blue, white (ring %s)",
               LedRing::ready() ? "ready" : "NOT ready");
      showLeds(255, 0, 0, 700);
      showLeds(0, 255, 0, 700);
      showLeds(0, 0, 255, 700);
      showLeds(255, 255, 255, 700);
    }
    uint32_t sent = 0, failed = 0;
    LedRing::stats(sent, failed);
    LOG_INFO("serial: led ring on pin %d: %lu frames sent, %lu failed since boot",
             Board::kLedRingData, (unsigned long)sent, (unsigned long)failed);
    return true;
  }
  if (cmd == "/led-boot") {
    LedRing::bootAnimation();
    return true;
  }
  if (cmd == "/led-brightness") {
    if (count >= 1) LedRing::setBrightness((uint8_t)constrain(n[0], 0L, 100L));
    LOG_INFO("serial: led brightness %u%%", (unsigned)LedRing::brightness());
    return true;
  }
  if (cmd == "/backlight") {
    if (count >= 1) Display::setBrightness((uint8_t)constrain(n[0], 0L, 100L));
    LOG_INFO("serial: /backlight %ld", count >= 1 ? n[0] : -1L);
    return true;
  }
  if (cmd == "/imu") {
    Imu::Sample s;
    if (Imu::read(s)) {
      LOG_INFO("imu: accel %.2f %.2f %.2f g  gyro %.1f %.1f %.1f dps  %.1f C", (double)s.ax,
               (double)s.ay, (double)s.az, (double)s.gx, (double)s.gy, (double)s.gz,
               (double)s.tempC);
    } else {
      LOG_WARN("imu: read failed (ready=%d)", Imu::ready() ? 1 : 0);
    }
    return true;
  }
  if (cmd == "/touch") {
    touchWatch = !touchWatch;
    LOG_INFO("serial: touch reporting %s (touch %s)", touchWatch ? "on" : "off",
             Touch::ready() ? "ready" : "NOT ready");
    return true;
  }
  if (cmd == "/mic") {
    if (!Mic::begin()) {
      LOG_WARN("mic: failed to start");
      return true;
    }
    LOG_INFO("serial: /mic listening for 2 s");
    for (int i = 0; i < 10; ++i) {
      LOG_INFO("mic: level %.4f", (double)Mic::level(200));
    }
    Mic::end();
    return true;
  }
  if (cmd == "/arm") {
    const int8_t deg = (int8_t)constrain(count >= 1 ? n[0] : 0L, -90L, 90L);
    LOG_INFO("serial: /arm %d for 3 s (stepper %s, at step %ld)", (int)deg,
             Stepper::homed() ? "homed" : "NOT homed", (long)Stepper::position());
    Motion::holdPosition(deg, 3000);
    return true;
  }
  if (cmd == "/home") {
    LOG_INFO("serial: /home");
    Stepper::home();
    return true;
  }
  return false;
}

void dispatch(const String& raw) {
  String line = raw;
  line.trim();
  if (line.length() == 0) return;

  // Split into a command token and its (case-preserved) argument. Only
  // the command is lowercased; args like URLs must keep their case.
  const int sp = line.indexOf(' ');
  String cmd = (sp < 0) ? line : line.substring(0, sp);
  String arg = (sp < 0) ? String() : line.substring(sp + 1);
  cmd.toLowerCase();
  arg.trim();

  if (cmd == "/reboot") {
    LOG_INFO("serial: /reboot");
    delay(100);
    ESP.restart();
    return;
  }
  if (cmd == "/provision") {
    LOG_INFO("serial: /provision (one-shot portal on next boot)");
    Provisioning::requestOneTimePortal();
    delay(100);
    ESP.restart();
    return;
  }
  if (cmd == "/clear-provisioning") {
    LOG_INFO("serial: /clear-provisioning (wiping NVS)");
    Provisioning::clear();
    return;
  }
  if (cmd == "/set-provisioning-address") {
    String host;
    uint16_t port = 0;
    if (!parseBridgeUrl(arg, host, port)) {
      LOG_WARN("serial: /set-provisioning-address needs a host:port, e.g. "
               "http://192.168.1.150:8787");
      return;
    }
    LOG_INFO("serial: /set-provisioning-address %s:%u (rebooting)", host.c_str(),
             (unsigned)port);
    Provisioning::setBridgeAddress(host, port);
    delay(100);
    ESP.restart();
    return;
  }

  if (cmd == "/cloud") {
    CloudConfig::Config c;
    CloudConfig::load(c);
    LOG_INFO("cloud: %s, server %s://%s:%u, device %s, key %s, bus %s", c.enabled ? "on" : "off",
             c.tls ? "https" : "http", c.host.c_str(), (unsigned)c.port,
             c.device_id.length() ? c.device_id.c_str() : "(none)", c.key.length() ? "set" : "not set",
             c.bus.length() ? c.bus.c_str() : "(none)");
    return;
  }
  if (cmd == "/set-cloud") {
    String host;
    uint16_t port = 0;
    bool tls = true;
    if (!CloudConfig::parseUrl(arg, host, port, tls)) {
      LOG_WARN("serial: /set-cloud needs a server, e.g. https://sultanabridge.of.glass "
               "or http://192.168.1.150:8798");
      return;
    }
    LOG_INFO("serial: /set-cloud %s (rebooting)", arg.c_str());
    CloudConfig::setServer(true, host, port, tls);
    delay(100);
    ESP.restart();
    return;
  }
  if (cmd == "/cloud-off") {
    CloudConfig::Config c;
    CloudConfig::load(c);
    LOG_INFO("serial: /cloud-off (back to a bridge on this network; rebooting)");
    CloudConfig::setServer(false, c.host, c.port, c.tls);
    delay(100);
    ESP.restart();
    return;
  }
  if (cmd == "/set-cloud-key") {
    // "<key> [bus]": for testing without pairing. Pairing is the normal way.
    const int space = arg.indexOf(' ');
    const String key = space < 0 ? arg : arg.substring(0, space);
    String bus = space < 0 ? String() : arg.substring(space + 1);
    bus.trim();
    if (key.length() == 0) {
      LOG_WARN("serial: /set-cloud-key needs a key, and optionally a bus");
      return;
    }
    LOG_INFO("serial: /set-cloud-key (rebooting)");
    CloudConfig::setCredentials("", key, bus);
    delay(100);
    ESP.restart();
    return;
  }
  if (cmd == "/cloud-forget") {
    LOG_INFO("serial: /cloud-forget (the robot will pair again; rebooting)");
    CloudConfig::clearCredentials();
    delay(100);
    ESP.restart();
    return;
  }

  if (cmd == "/cloud-stash") {
    LOG_INFO("serial: /cloud-stash");
    CloudConfig::stash();
    return;
  }
  if (cmd == "/cloud-unstash") {
    if (!CloudConfig::unstash()) {
      LOG_WARN("serial: /cloud-unstash: nothing was set aside");
      return;
    }
    LOG_INFO("serial: /cloud-unstash (rebooting)");
    delay(100);
    ESP.restart();
    return;
  }

  if (cmd == "/preset") {
    const FaceConfig::PresetInfo& info = FaceConfig::activeInfo();
    LOG_INFO("preset: running %s version %lu%s", info.id, (unsigned long)info.version,
             StoredPreset::onTrial() ? " (on trial)" : "");
    if (!StoredPreset::inUse()) {
      LOG_INFO("preset: this robot keeps none (it is not on a hosted bridge, or has nowhere to keep one)");
      return;
    }
    PresetStore::State s;
    PresetStore::loadState(s);
    LOG_INFO("preset: record: active slot %u, trial slot %u%s, crashed starts %u", (unsigned)s.active,
             (unsigned)s.trial, s.trialStarted ? " (started)" : "", (unsigned)s.crashes);
    StoredPreset::Refused r;
    if (StoredPreset::refused(r)) {
      LOG_INFO("preset: refused %s version %lu: %s", r.id, (unsigned long)r.version, r.reason);
    }
    LOG_INFO("preset: free memory %u KB internal, %u KB PSRAM", (unsigned)(ESP.getFreeHeap() / 1024),
             (unsigned)(ESP.getFreePsram() / 1024));
    return;
  }
  if (cmd == "/preset-builtin") {
    // The escape: back to the built-in face, and the preset that was running
    // is not fetched again until a newer version of it is saved.
    LOG_INFO("serial: /preset-builtin");
    const bool restart = StoredPreset::setAside("set aside over serial");
    if (restart) {
      LOG_INFO("serial: rebooting onto the built-in face");
      delay(100);
      ESP.restart();
    }
    return;
  }
  if (cmd == "/preset-check") {
    LOG_INFO("serial: /preset-check (asking the bridge which preset to run)");
    PresetSync::request();
    return;
  }

  if (dispatchHardware(cmd, arg)) return;

  LOG_WARN("serial: unknown command \"%s\"", cmd.c_str());
}

}  // namespace

void displayStartMessage() {
  LOG_INFO("ROBOT V4 BOOTING");
  LOG_INFO("--------------------------------");
  LOG_INFO("Available Serial Commands:");
  LOG_INFO("/reboot - Reboot the robot");
  LOG_INFO("/provision - One-shot portal on next boot");
  LOG_INFO("/clear-provisioning - Wipe NVS");
  LOG_INFO("/set-provisioning-address <url> - Set bridge host/port");
  LOG_INFO("/cloud - Show hosted-bridge settings, /set-cloud <url> - Use a hosted bridge");
  LOG_INFO("/cloud-off - Use a bridge on this network, /cloud-forget - Pair again");
  LOG_INFO("/set-cloud-key <key> [bus] - Set the key by hand (testing)");
  LOG_INFO("/cloud-stash - Set the cloud settings aside, /cloud-unstash - Put them back");
  LOG_INFO("/preset - Which face preset is running, /preset-check - Ask the bridge again");
  LOG_INFO("/preset-builtin - Back to the built-in face (the escape)");
  LOG_INFO("Hardware checks:");
  LOG_INFO("/beep [hz] [ms], /chord, /noise [note], /volume [0-100], /mute [0|1] - Speaker");
  LOG_INFO("/led [r g b], /led-boot, /led-brightness [0-100] - LED ring");
  LOG_INFO("/backlight <0-100> - Screen backlight");
  LOG_INFO("/touch - Toggle touch reports, /imu - One IMU sample");
  LOG_INFO("/mic - Print sound level for 2 s");
  LOG_INFO("/arm <deg> - Hold the arm at an offset for 3 s, /home - Re-home it");
  LOG_INFO("--------------------------------");
}

void tick() {
  if (touchWatch) {
    Touch::Sample t;
    if (Touch::read(t)) {
      LOG_INFO("touch: %s x=%d y=%d gesture=0x%02X", t.touched ? "down" : "up", (int)t.x,
               (int)t.y, (unsigned)t.gesture);
    }
  }

  static char buf[160];
  static size_t len = 0;
  while (Serial.available() > 0) {
    const char c = static_cast<char>(Serial.read());
    if (c == '\r') continue;
    if (c == '\n') {
      buf[len] = '\0';
      dispatch(String(buf));
      len = 0;
      continue;
    }
    if (len < sizeof(buf) - 1) buf[len++] = c;
  }
}

}  // namespace SerialDebugging
