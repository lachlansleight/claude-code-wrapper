#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

/**
 * @file BridgeClient.h
 * @brief WebSocket client to the agent bridge: connect, receive JSON, dispatch.
 *
 * Owns a single `WebSocketsClient` configured with auto-reconnect and a
 * heartbeat (15 s interval, 3 s ping timeout, 2 consecutive failures =
 * dead). The socket lives on its own task: connecting can block for
 * seconds (an unreachable host, a TLS handshake), and the face has to keep
 * animating meanwhile. Received frames wait in a queue; tick(), on the main
 * loop, parses each into an ArduinoJson `JsonDocument` and forwards it to
 * the registered MessageHandler. So the handlers, and everything they
 * touch, still only ever run on the main loop.
 *
 * Two kinds of bridge:
 *
 *  - On this network (begin): `ws://<host>:<port>/ws?token=<token>`. Port
 *    and token come from Provisioning; the host is whatever
 *    BridgeDiscovery found. If discovery fails begin() is never called and
 *    tick() is a no-op.
 *  - Hosted (beginCloud): `wss://<host>/ws?bus=<bus>`, with this robot's
 *    key in an `Authorization` header and the server's certificate checked
 *    against the CA bundle built into the ESP32 core.
 *
 * Both ask the bridge to trim long text (`max_text`): the WebSocket library
 * drops the connection on any frame over 15 KB.
 */
namespace Bridge {

/// Called for every successfully parsed inbound frame.
using MessageHandler = void (*)(JsonDocument& doc);

/// Called on each connect / disconnect transition.
using ConnectionHandler = void (*)(bool connected);

/// Longest string the bridge is asked to leave in a frame.
static constexpr uint16_t kMaxText = 1500;

/**
 * Connect to a bridge on this network and start auto-reconnect +
 * heartbeat. Connection is asynchronous — isConnected() returns true once
 * tick() has seen the socket come up. Call once, from `setup()`.
 */
void begin(const char* host, uint16_t port, const char* token);

/**
 * Connect to a hosted bridge with this robot's key, following @p bus
 * (empty for none: the robot then waits to be given one). With @p tls the
 * server's certificate is verified, which needs the clock set first.
 * Call once, from `setup()`, instead of begin().
 */
void beginCloud(const char* host, uint16_t port, bool tls, const char* key, const char* bus);

/// Hand what the socket has received to the handlers. Call every loop.
void tick();

/// True between the connect and disconnect events tick() has delivered.
bool isConnected();

/**
 * Register a handler called for every parsed inbound text frame. There
 * is exactly one slot — later registrations replace earlier ones.
 * Parse failures log a warning and are silently dropped.
 */
void onMessage(MessageHandler handler);

/// Register a connection state change handler. Single slot, replaces previous.
void onConnection(ConnectionHandler handler);

/**
 * Send an arbitrary JSON string. Returns true if the frame was queued
 * for the socket's task to send, false if the socket is not connected or
 * the queue is full. No validation is performed on the payload.
 */
bool sendRaw(const char* json);

/**
 * Convenience: send `{"type":"request_sessions"}` to ask the bridge to
 * publish the current `active_sessions` list. Used to recover the
 * latched session on reconnect.
 */
bool requestSessions();

}  // namespace Bridge
