#include "CloudHttp.h"

#include <HTTPClient.h>
#include <NetworkClient.h>
#include <NetworkClientSecure.h>

// The full Mozilla CA bundle the ESP32 core is built with (in libmbedtls).
extern const uint8_t kCaBundleStart[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t kCaBundleEnd[] asm("_binary_x509_crt_bundle_end");

namespace CloudHttp {

namespace {

static constexpr uint32_t kTimeoutMs = 8000;

/// The two kinds of connection a request may need; only one is used.
struct Connection {
  NetworkClientSecure secure;
  NetworkClient plain;
  HTTPClient http;

  bool open(const CloudConfig::Config& cfg, const char* path, const String& key) {
    http.setTimeout(kTimeoutMs);
    http.setConnectTimeout(kTimeoutMs);
    bool begun;
    if (cfg.tls) {
      secure.setCACertBundle(kCaBundleStart, (size_t)(kCaBundleEnd - kCaBundleStart));
      begun = http.begin(secure, cfg.host, cfg.port, path, true);
    } else {
      begun = http.begin(plain, cfg.host, cfg.port, path, false);
    }
    if (begun && key.length() > 0) http.addHeader("Authorization", String("Bearer ") + key);
    return begun;
  }
};

}  // namespace

int requestJson(const CloudConfig::Config& cfg, const char* method, const char* path, const String& body,
                const String& key, JsonDocument& out) {
  Connection c;
  if (!c.open(cfg, path, key)) return -1;
  int status;
  if (strcmp(method, "POST") == 0) {
    c.http.addHeader("Content-Type", "application/json");
    status = c.http.POST(body);
  } else {
    status = c.http.GET();
  }
  if (status > 0) {
    const String response = c.http.getString();
    if (deserializeJson(out, response)) out.clear();
  } else {
    out.clear();
  }
  c.http.end();
  return status;
}

int getBytes(const CloudConfig::Config& cfg, const char* path, const String& key, uint8_t* out, size_t size) {
  Connection c;
  if (!c.open(cfg, path, key)) return -1;
  int status = c.http.GET();
  if (status == 200) {
    if (c.http.getSize() != (int)size) {
      status = -1;
    } else {
      NetworkClient* stream = c.http.getStreamPtr();
      size_t got = 0;
      uint32_t lastData = millis();
      while (got < size && c.http.connected() && millis() - lastData < kTimeoutMs) {
        const int n = stream->read(out + got, size - got);
        if (n > 0) {
          got += (size_t)n;
          lastData = millis();
        } else {
          delay(2);
        }
      }
      if (got != size) status = -1;
    }
  }
  c.http.end();
  return status;
}

}  // namespace CloudHttp
