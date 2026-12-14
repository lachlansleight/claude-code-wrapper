#pragma once

#include <Arduino.h>

#include "../hal/CloudConfig.h"
#include "BridgeClient.h"

/**
 * @file CloudLink.h
 * @brief What a robot does on a bridge beyond listening: pairing, telling
 * the bridge about itself, and changing bus when told to.
 *
 * Four jobs:
 *
 *  - **Pairing** (hosted bridges only). A robot with no key asks the
 *    hosted bridge for a short code and shows it. Someone types the code
 *    into the dashboard, and the robot, polling, collects its device ID,
 *    its key and the bus it should follow. Nobody types a key.
 *  - **Reporting.** Once connected, the robot sends a `device.state` frame
 *    saying what it is, how it is set (display mode, arm movement) and
 *    which face preset it runs, and again whenever a setting changes, so
 *    the dashboard's robot page shows the truth.
 *  - **Following a bus.** A `device.set_bus` frame from the dashboard is
 *    stored and acted on at once, with a `subscribe` frame rather than a
 *    reconnect (which would mean another TLS handshake).
 *  - **Asking for its face preset** (hosted bridges only), on connecting
 *    and whenever a `device.preset_changed` frame arrives. PresetSync does
 *    the asking; this only says when.
 *
 * It sits between BridgeClient and EventRouter: begin() takes over
 * BridgeClient's handler slots, deals with the frames above, and passes
 * everything else through to the handlers it was given.
 */
namespace CloudLink {

/// This firmware's version, as reported to the bridge.
static constexpr const char* kFirmwareVersion = "0.4.0";

/**
 * Set the clock from NTP. Certificate checks fail without it: a clock at
 * 1970 makes every certificate "not yet valid". Blocks until the time is
 * known or @p timeoutMs passes; returns whether it is known.
 */
bool syncClock(uint32_t timeoutMs);

/**
 * Whether the stored key is still accepted. Asked once at boot, so a robot
 * that was removed in the dashboard pairs again instead of retrying a dead
 * key for ever. Blocks for one HTTPS request.
 *
 * @return 1 if accepted, 0 if rejected, -1 if the bridge couldn't be asked.
 */
int checkKey(const CloudConfig::Config& cfg);

/**
 * Pair this robot with the hosted bridge in @p cfg. Shows the code on
 * screen and blocks until someone claims it in the dashboard, asking for a
 * fresh code whenever one runs out. On return @p cfg and NVS hold the new
 * device ID, key and bus.
 */
void pair(CloudConfig::Config& cfg);

/**
 * Take over BridgeClient's handlers. @p cfg is the hosted bridge in use, or
 * nullptr for a bridge on this network. Frames CloudLink doesn't handle
 * itself go to @p messages; connection changes go to @p connection.
 */
void begin(const CloudConfig::Config* cfg, Bridge::MessageHandler messages,
           Bridge::ConnectionHandler connection);

/// Re-send `device.state` when a setting has changed, and keep PresetSync
/// going. Call every loop.
void tick();

}  // namespace CloudLink
