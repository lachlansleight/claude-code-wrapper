#include "src/core/DebugLog.h"
#include "src/app/EventRouter.h"
#include "src/app/SceneContextFill.h"
#include "src/app/StoredPreset.h"
#include "src/app/VerbSound.h"
#include "src/bridge/BridgeClient.h"
#include "src/bridge/BridgeDiscovery.h"
#include "src/bridge/CloudLink.h"
#include "src/face/FrameController.h"
#include "src/face/FrameEffective.h"
#include "src/face/LedSpotlight.h"
#include "src/face/SceneTypes.h"
#include "src/hal/Board.h"
#include "src/hal/CloudConfig.h"
#include "src/hal/Display.h"
#include "src/hal/Imu.h"
#include "src/hal/LedRing.h"
#include "src/hal/Motion.h"
#include "src/hal/MotionBehaviors.h"
#include "src/hal/Provisioning.h"
#include "src/hal/ProvisioningUI.h"
#include "src/hal/SerialDebugging.h"
#include "src/hal/Settings.h"
#include "src/hal/Sound.h"
#include "src/hal/Touch.h"
#include "src/hal/WiFiManager.h"

// Two board options this sketch cannot work without. See README.md.
#if !ARDUINO_USB_CDC_ON_BOOT
#error "Set Tools > USB CDC On Boot to Enabled: serial logs use the USB port, and the UART pins (GPIO43/44) drive the arm stepper."
#endif
#ifndef BOARD_HAS_PSRAM
#error "Set Tools > PSRAM to Enabled: the 360x360 framebuffer lives in PSRAM."
#endif

namespace {
Provisioning::Config gCfg;
CloudConfig::Config gCloud;
constexpr uint32_t kClockSyncMs = 15000;
constexpr uint32_t kSceneContextLogMs = 500;
constexpr uint32_t kBridgeNotFoundHoldMs = 3000;
uint32_t sLastSceneContextLogMs = 0;

// The way back to the built-in face when a preset has gone wrong and the
// robot cannot be reached any other way: the button on the back of the
// body, held down while the robot powers on.
bool escapeHeld() {
  pinMode(Board::kEscapeButton, INPUT_PULLUP);
  delay(10);
  // Half a second without a break, so a knock or a noisy pin is not enough.
  for (uint8_t i = 0; i < 20; ++i) {
    if (digitalRead(Board::kEscapeButton) != LOW) return false;
    delay(25);
  }
  return true;
}

void onBridgeScanProgress(uint16_t scanned, uint16_t total) {
  Display::drawSearchingForBridge(scanned, total);
}

// Reach the agent through a hosted bridge: nothing to find on this network,
// and the connection is made in the background, so the face comes up
// whether or not the internet does.
void startCloudBridge() {
  Display::drawCloudConnecting(gCloud.host.c_str());
  if (gCloud.tls) CloudLink::syncClock(kClockSyncMs);

  // A robot removed in the dashboard has a key that no longer works: pair
  // again rather than retry it for ever.
  if (gCloud.key.length() > 0 && CloudLink::checkKey(gCloud) == 0) {
    LOG_WARN("cloud: this robot's key was rejected; pairing again");
    CloudConfig::clearCredentials();
    gCloud.key = "";
    gCloud.device_id = "";
    gCloud.bus = "";
  }
  if (gCloud.key.length() == 0) CloudLink::pair(gCloud);

  EventRouter::begin();
  CloudLink::begin(&gCloud, &EventRouter::onBridgeMessage, &EventRouter::onBridgeConnection);
  Bridge::beginCloud(gCloud.host.c_str(), gCloud.port, gCloud.tls, gCloud.key.c_str(),
                     gCloud.bus.c_str());
}

// Reach the agent through a bridge on this network.
void startLocalBridge() {
  // The stored bridge host is only the last known good address: confirm
  // it, or sweep the subnet for wherever the bridge has moved to.
  Display::drawSearchingForBridge(0, 0);
  String bridgeHost;
  const bool bridgeFound = BridgeDiscovery::find(gCfg.bridge_host.c_str(), gCfg.bridge_port,
                                                 bridgeHost, &onBridgeScanProgress);
  if (bridgeFound && bridgeHost != gCfg.bridge_host) {
    gCfg.bridge_host = bridgeHost;
    Provisioning::setBridgeAddress(gCfg.bridge_host, gCfg.bridge_port);
  }
  if (!bridgeFound) {
    Display::drawBridgeNotFound();
    delay(kBridgeNotFoundHoldMs);
  }

  EventRouter::begin();
  CloudLink::begin(nullptr, &EventRouter::onBridgeMessage, &EventRouter::onBridgeConnection);
  if (bridgeFound) {
    Bridge::begin(gCfg.bridge_host.c_str(), gCfg.bridge_port, gCfg.bridge_token.c_str());
  } else {
    // Stay offline until reboot rather than sweep again: the bridge client
    // itself no longer blocks, but there is nowhere to point it.
    LOG_WARN("bridge not found, running offline in idle mode");
    EventRouter::startIdle();
  }
}

// The LED ring on the base shows the same colour as the ring on the face,
// scaled and spotlit as the face data's led_* fields say. Across a verb
// change it dissolves between the verbs (Face::ledRingBlendTick).
void updateLedRing(const Face::SceneContext& ctx, uint32_t now) {
  Face::ledRingBlendTick(ctx.effective_expression, now, ctx.verb_time_in_current_ms,
                         Face::smoothedEmotionParams());
  uint8_t r, g, b;
  Face::moodRingColor(r, g, b);
  Face::LedLight lights[Board::kLedRingCount];
  Face::ledRingBlendedLights(Board::kLedRingFrontTurns, Board::kLedRingClockwise, lights,
                             Board::kLedRingCount);
  for (uint8_t i = 0; i < Board::kLedRingCount; ++i) {
    LedRing::setPixel(i, r, g, b, lights[i].scale, lights[i].add);
  }
  LedRing::show();
}
}

void setup() {
  Serial.begin(115200);
  delay(500);
  SerialDebugging::displayStartMessage();
  delay(1000);

  Board::begin();
  Settings::begin();
  Display::begin();
  LedRing::begin();
  LedRing::bootAnimation();
  // Nothing uses touch or the IMU yet; starting them here means a missing
  // or faulty part shows up in the boot log. The microphone stays off.
  Touch::begin();
  Imu::begin();
  Sound::begin();
  // Which face: a preset this robot downloaded and kept, if it follows a
  // hosted bridge, or else the built-in. Decided here, before anything
  // reads the preset, and without waiting for any network.
  CloudConfig::load(gCloud);
  StoredPreset::begin(gCloud.enabled, escapeHeld() ? "set aside with the button on the robot" : nullptr);
  VerbSound::begin();
  Motion::begin();
  MotionBehaviors::begin();
  Face::begin();
  Face::ledRingBlendReset();
  ProvisioningUI::begin();

  const bool hasProvisioned = Provisioning::load(gCfg);
  const bool forcePortal = Provisioning::consumeOneTimePortalRequest();
  if (!hasProvisioned || forcePortal || Provisioning::shouldEnterPortal()) {
    Provisioning::runPortal(gCfg);
  }

  // Try remembered networks most-recent-first. If no list exists yet,
  // fall back to the legacy single provisioned entry from gCfg.
  Provisioning::NetEntry nets[Provisioning::kMaxKnownNetworks];
  size_t netCount = Provisioning::loadNetworks(nets, Provisioning::kMaxKnownNetworks);
  if (netCount == 0 && gCfg.wifi_ssid.length() > 0) {
    nets[0].ssid = gCfg.wifi_ssid;
    nets[0].password = gCfg.wifi_password;
    nets[0].bridge_host = gCfg.bridge_host;
    nets[0].bridge_port = gCfg.bridge_port;
    nets[0].bridge_token = gCfg.bridge_token;
    netCount = 1;
  }

  bool wifiUp = false;
  for (size_t i = 0; i < netCount; ++i) {
    LOG_INFO("wifi attempt %u/%u: \"%s\"",
             (unsigned)(i + 1),
             (unsigned)netCount,
             nets[i].ssid.c_str());
    Display::drawConnecting(nets[i].ssid.c_str());
    if (!WifiMgr::tryConnect(nets[i].ssid.c_str(), nets[i].password.c_str(), 15000)) {
      continue;
    }

    gCfg.wifi_ssid = nets[i].ssid;
    gCfg.wifi_password = nets[i].password;
    gCfg.bridge_host = nets[i].bridge_host;
    gCfg.bridge_port = nets[i].bridge_port;
    gCfg.bridge_token = nets[i].bridge_token;
    Provisioning::rememberNetwork(nets[i]);
    wifiUp = true;
    break;
  }

  if (!wifiUp) {
    Display::drawFailedToConnect();
    LOG_WARN("wifi connect failed on all remembered networks, entering provisioning portal");
    Provisioning::runPortal(gCfg);
  }

  if (gCloud.enabled) startCloudBridge();
  else startLocalBridge();

  LOG_INFO("sultana-bot-v4 ready");
}

void loop() {
  SerialDebugging::tick();
  WifiMgr::tick(gCfg.wifi_ssid.c_str(), gCfg.wifi_password.c_str());
  Bridge::tick();
  CloudLink::tick();
  EventRouter::tick();

  Face::SceneContext ctx;
  SceneContextFill::fill(ctx);
  const uint32_t now = millis();
  StoredPreset::tick(now);
  Face::tickEffectiveParams(ctx, now);
  VerbSound::tick(ctx);
  MotionBehaviors::tick(ctx);
  Motion::tick();
  Face::tick(ctx);
  updateLedRing(ctx, now);

  #if DEBUG_SERIAL_VERBOSE
  if (now - sLastSceneContextLogMs >= kSceneContextLogMs) {
    sLastSceneContextLogMs = now;
    LOG_INFO(
        "[ctx] expr=%s V=%d A=%d latch=%s pend=%s rw=%u/%u ws=%d st=%.40s",
        Face::expressionName(ctx.effective_expression),
        (int)(ctx.mood_v * 100.0f), (int)(ctx.mood_a * 100.0f), ctx.latched_session[0] ? ctx.latched_session : "-",
        ctx.pending_permission[0] ? ctx.pending_permission : "-", (unsigned)ctx.read_tools_this_turn,
        (unsigned)ctx.write_tools_this_turn, ctx.ws_connected ? 1 : 0, ctx.status_line);
  }
  #endif

  delay(10);
}
