#include "BridgeClient.h"

#include <WebSocketsClient.h>
#include <atomic>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>

#include "../core/DebugLog.h"

// The full Mozilla CA bundle the ESP32 core is built with (in libmbedtls).
extern const uint8_t kCaBundleStart[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t kCaBundleEnd[] asm("_binary_x509_crt_bundle_end");

namespace Bridge {

namespace {

static constexpr uint32_t kHeartbeatMs = 15000;
static constexpr uint32_t kHeartbeatTimeoutMs = 3000;
static constexpr uint8_t kHeartbeatFails = 2;
static constexpr uint32_t kReconnectMs = 2000;

// The socket task: enough stack for a TLS handshake, on the core the
// Arduino loop is not on, so a handshake's arithmetic doesn't slow the face.
static constexpr uint32_t kTaskStack = 12288;
static constexpr BaseType_t kTaskCore = 0;
static constexpr uint8_t kInboxLength = 24;
static constexpr uint8_t kOutboxLength = 8;
/// Frames handed to the handlers per tick(), so a burst can't stall a frame.
static constexpr uint8_t kMaxPerTick = 6;
/// Most text that may wait for the main loop at once. This board runs
/// without PSRAM, so waiting frames share internal RAM with the framebuffer,
/// WiFi and TLS; past this, new frames are dropped.
static constexpr size_t kMaxWaitingBytes = 48 * 1024;

/// What the socket task passes to the main loop.
struct Inbound {
  enum Kind : uint8_t { Connected, Disconnected, Text } kind;
  char* text;     ///< Heap copy of a text frame; freed by tick().
  size_t length;
};

WebSocketsClient ws;
QueueHandle_t inbox = nullptr;
QueueHandle_t outbox = nullptr;
TaskHandle_t task = nullptr;
/// The socket's real state, as the task sees it.
std::atomic<bool> socketUp{false};
/// The state the handlers have been told about. Main loop only.
bool connected = false;
MessageHandler sMessageHandler = nullptr;
ConnectionHandler sConnectionHandler = nullptr;
String sExtraHeaders;
/// Bytes of text in the inbox, not yet freed by tick().
std::atomic<size_t> waitingBytes{0};

char* copyText(const uint8_t* payload, size_t length) {
  char* copy = (char*)malloc(length + 1);
  if (!copy) return nullptr;
  memcpy(copy, payload, length);
  copy[length] = '\0';
  return copy;
}

void post(Inbound::Kind kind, char* text = nullptr, size_t length = 0) {
  const Inbound item{kind, text, length};
  if (xQueueSend(inbox, &item, 0) != pdTRUE) {
    // The main loop has fallen behind. Dropping a frame is better than
    // stalling the socket; a dropped connect/disconnect would be worse, so
    // those wait.
    if (kind == Inbound::Text) {
      free(text);
      waitingBytes -= length;
      LOG_WARN("ws: inbox full, frame dropped");
    } else {
      xQueueSend(inbox, &item, portMAX_DELAY);
    }
  }
}

// Runs on the socket task.
void onWsEvent(WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      socketUp = true;
      LOG_WS("connected url=%s", (const char*)payload);
      post(Inbound::Connected);
      break;
    case WStype_DISCONNECTED:
      // Also raised for every failed attempt to connect; only a socket
      // that was up is news.
      if (socketUp.exchange(false)) {
        LOG_WS("disconnected");
        post(Inbound::Disconnected);
      }
      break;
    case WStype_TEXT: {
      if (waitingBytes + length > kMaxWaitingBytes) {
        LOG_WARN("ws: %u bytes already waiting, %u-byte frame dropped", (unsigned)waitingBytes.load(),
                 (unsigned)length);
        break;
      }
      char* copy = copyText(payload, length);
      if (copy) {
        waitingBytes += length;
        post(Inbound::Text, copy, length);
      } else {
        LOG_WARN("ws: no memory for a %u-byte frame", (unsigned)length);
      }
      break;
    }
    case WStype_ERROR:
      LOG_WARN("ws error: %.*s", (int)length, payload);
      break;
    default:
      break;
  }
}

void taskMain(void*) {
  for (;;) {
    ws.loop();
    char* out = nullptr;
    while (xQueueReceive(outbox, &out, 0) == pdTRUE) {
      if (socketUp) ws.sendTXT(out);
      free(out);
    }
    vTaskDelay(pdMS_TO_TICKS(5));
  }
}

/// Everything after the socket has been pointed somewhere.
void start() {
  ws.onEvent(onWsEvent);
  ws.setReconnectInterval(kReconnectMs);
  ws.enableHeartbeat(kHeartbeatMs, kHeartbeatTimeoutMs, kHeartbeatFails);
  if (task) return;
  inbox = xQueueCreate(kInboxLength, sizeof(Inbound));
  outbox = xQueueCreate(kOutboxLength, sizeof(char*));
  if (!inbox || !outbox ||
      xTaskCreatePinnedToCore(taskMain, "bridge", kTaskStack, nullptr, 1, &task, kTaskCore) != pdPASS) {
    LOG_ERR("bridge client: could not start its task");
    task = nullptr;
  }
}

}  // namespace

void begin(const char* host, uint16_t port, const char* token) {
  const String path = String("/ws?token=") + token + "&max_text=" + kMaxText;
  ws.begin(host, port, path.c_str());
  LOG_INFO("bridge client -> %s:%u", host, (unsigned)port);
  start();
}

void beginCloud(const char* host, uint16_t port, bool tls, const char* key, const char* bus) {
  String path = String("/ws?max_text=") + kMaxText;
  if (bus && *bus) path += String("&bus=") + bus;
  // The key goes in a header, not the address, so it stays out of server logs.
  sExtraHeaders = String("Authorization: Bearer ") + key;
  ws.setExtraHeaders(sExtraHeaders.c_str());
  if (tls) {
    ws.beginSslWithBundle(host, port, path.c_str(), kCaBundleStart,
                          (size_t)(kCaBundleEnd - kCaBundleStart), "arduino");
  } else {
    ws.begin(host, port, path.c_str());
  }
  LOG_INFO("bridge client -> %s://%s:%u bus=%s", tls ? "wss" : "ws", host, (unsigned)port,
           bus && *bus ? bus : "(none)");
  start();
}

void tick() {
  if (!inbox) return;
  Inbound item;
  for (uint8_t i = 0; i < kMaxPerTick && xQueueReceive(inbox, &item, 0) == pdTRUE; ++i) {
    switch (item.kind) {
      case Inbound::Connected:
        connected = true;
        if (sConnectionHandler) sConnectionHandler(true);
        break;
      case Inbound::Disconnected:
        connected = false;
        if (sConnectionHandler) sConnectionHandler(false);
        break;
      case Inbound::Text: {
        JsonDocument doc;
        const DeserializationError err = deserializeJson(doc, item.text, item.length);
        free(item.text);
        waitingBytes -= item.length;
        if (err) {
          LOG_WARN("json parse failed: %s", err.c_str());
          break;
        }
        if (sMessageHandler) sMessageHandler(doc);
        break;
      }
    }
  }
}

bool isConnected() { return connected; }

void onMessage(MessageHandler handler) { sMessageHandler = handler; }
void onConnection(ConnectionHandler handler) { sConnectionHandler = handler; }

bool sendRaw(const char* json) {
  if (!connected || !outbox || !json) return false;
  char* copy = strdup(json);
  if (!copy) return false;
  if (xQueueSend(outbox, &copy, 0) != pdTRUE) {
    free(copy);
    return false;
  }
  return true;
}

bool requestSessions() { return sendRaw("{\"type\":\"request_sessions\"}"); }

}  // namespace Bridge
