#include "SerialDebugging.h"

#include <Arduino.h>

#include "../app/StoredPreset.h"
#include "../bridge/PresetSync.h"
#include "../core/DebugLog.h"
#include "../face/PresetBlob.h"
#include "CloudConfig.h"
#include "PresetStore.h"
#include "Provisioning.h"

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

  LOG_WARN("serial: unknown command \"%s\"", cmd.c_str());
}

}  // namespace

void displayStartMessage() {
  LOG_INFO("ROBOT V3 BOOTING");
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
  LOG_INFO("--------------------------------");
}

void tick() {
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
