#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

#include "../hal/CloudConfig.h"

/**
 * @file CloudHttp.h
 * @brief One HTTPS request at a time to the hosted bridge.
 *
 * Each call opens its own connection, checks the server's certificate
 * against the CA bundle built into the ESP32 core (when the bridge is
 * reached over TLS), and closes it again. They block until answered or
 * timed out, so anything that must not stall the face calls them from a
 * task of its own (bridge/PresetSync does).
 */
namespace CloudHttp {

/**
 * A JSON request. @p key adds an Authorization header when not empty.
 * Returns the HTTP status, or a negative number if the request never got an
 * answer. @p out receives the body when it is JSON, and is cleared otherwise.
 */
int requestJson(const CloudConfig::Config& cfg, const char* method, const char* path, const String& body,
                const String& key, JsonDocument& out);

/**
 * GET a body of exactly @p size bytes into @p out, which has room for them.
 * Returns the HTTP status; a 200 whose body is another length, or stops
 * arriving, comes back as -1.
 */
int getBytes(const CloudConfig::Config& cfg, const char* path, const String& key, uint8_t* out, size_t size);

}  // namespace CloudHttp
