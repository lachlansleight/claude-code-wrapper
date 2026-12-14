#include "CloudConfig.h"

#include <Preferences.h>

#include "../core/DebugLog.h"

namespace CloudConfig {

namespace {

static constexpr const char* kNamespace = "cloud_cfg";
static constexpr const char* kKeyEnabled = "enabled";
static constexpr const char* kKeyHost = "host";
static constexpr const char* kKeyPort = "port";
static constexpr const char* kKeyTls = "tls";
static constexpr const char* kKeyDevice = "device";
static constexpr const char* kKeyKey = "key";
static constexpr const char* kKeyBus = "bus";
static constexpr const char* kStashNamespace = "cloud_bak";
static constexpr const char* kKeyStashed = "stashed";

void copySettings(Preferences& from, Preferences& to) {
  to.putBool(kKeyEnabled, from.getBool(kKeyEnabled, false));
  to.putString(kKeyHost, from.getString(kKeyHost, kDefaultHost));
  to.putUShort(kKeyPort, from.getUShort(kKeyPort, 443));
  to.putBool(kKeyTls, from.getBool(kKeyTls, true));
  to.putString(kKeyDevice, from.getString(kKeyDevice, ""));
  to.putString(kKeyKey, from.getString(kKeyKey, ""));
  to.putString(kKeyBus, from.getString(kKeyBus, ""));
}

}  // namespace

void load(Config& out) {
  Preferences p;
  // Read-write so a first boot creates the namespace instead of logging an error.
  p.begin(kNamespace, false);
  out.enabled = p.getBool(kKeyEnabled, false);
  out.host = p.getString(kKeyHost, kDefaultHost);
  out.port = p.getUShort(kKeyPort, 443);
  out.tls = p.getBool(kKeyTls, true);
  out.device_id = p.getString(kKeyDevice, "");
  out.key = p.getString(kKeyKey, "");
  out.bus = p.getString(kKeyBus, "");
  p.end();
  if (out.host.length() == 0) out.host = kDefaultHost;
}

void setServer(bool enabled, const String& host, uint16_t port, bool tls) {
  Preferences p;
  p.begin(kNamespace, false);
  const String previous = p.getString(kKeyHost, kDefaultHost);
  const uint16_t previousPort = p.getUShort(kKeyPort, 443);
  p.putBool(kKeyEnabled, enabled);
  if (host.length() > 0) {
    p.putString(kKeyHost, host);
    p.putUShort(kKeyPort, port);
    p.putBool(kKeyTls, tls);
    if (host != previous || port != previousPort) {
      p.remove(kKeyDevice);
      p.remove(kKeyKey);
      p.remove(kKeyBus);
    }
  }
  p.end();
  LOG_INFO("cloud: %s (%s:%u)", enabled ? "on" : "off", host.c_str(), (unsigned)port);
}

void setCredentials(const String& deviceId, const String& key, const String& bus) {
  Preferences p;
  p.begin(kNamespace, false);
  p.putString(kKeyDevice, deviceId);
  p.putString(kKeyKey, key);
  p.putString(kKeyBus, bus);
  p.end();
  LOG_INFO("cloud: paired as %s, bus %s", deviceId.c_str(), bus.length() ? bus.c_str() : "(none)");
}

void setBus(const String& bus) {
  Preferences p;
  p.begin(kNamespace, false);
  p.putString(kKeyBus, bus);
  p.end();
  LOG_INFO("cloud: bus set to %s", bus.length() ? bus.c_str() : "(none)");
}

void clearCredentials() {
  Preferences p;
  p.begin(kNamespace, false);
  p.remove(kKeyDevice);
  p.remove(kKeyKey);
  p.remove(kKeyBus);
  p.end();
  LOG_INFO("cloud: key forgotten");
}

void clear() {
  Preferences p;
  p.begin(kNamespace, false);
  p.clear();
  p.end();
}

void stash() {
  Preferences live, copy;
  live.begin(kNamespace, false);
  copy.begin(kStashNamespace, false);
  copy.clear();
  copySettings(live, copy);
  copy.putBool(kKeyStashed, true);
  copy.end();
  live.end();
  LOG_INFO("cloud: settings set aside");
}

bool unstash() {
  Preferences live, copy;
  copy.begin(kStashNamespace, false);
  const bool have = copy.getBool(kKeyStashed, false);
  if (have) {
    live.begin(kNamespace, false);
    copySettings(copy, live);
    live.end();
    copy.clear();
    LOG_INFO("cloud: settings put back");
  }
  copy.end();
  return have;
}

bool parseUrl(const String& url, String& host, uint16_t& port, bool& tls) {
  String s = url;
  s.trim();
  tls = true;
  const int scheme = s.indexOf("://");
  if (scheme >= 0) {
    String name = s.substring(0, scheme);
    name.toLowerCase();
    tls = !(name == "http" || name == "ws");
    s = s.substring(scheme + 3);
  }
  const int slash = s.indexOf('/');
  if (slash >= 0) s = s.substring(0, slash);

  long p = tls ? 443 : 80;
  const int colon = s.lastIndexOf(':');
  if (colon >= 0) {
    p = s.substring(colon + 1).toInt();
    s = s.substring(0, colon);
  }
  if (s.length() == 0 || p <= 0 || p > 65535) return false;
  host = s;
  port = (uint16_t)p;
  return true;
}

}  // namespace CloudConfig
