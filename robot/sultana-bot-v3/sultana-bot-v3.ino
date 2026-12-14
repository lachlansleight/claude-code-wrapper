#include "src/core/DebugLog.h"
#include "src/app/EventRouter.h"
#include "src/app/SceneContextFill.h"
#include "src/app/StoredPreset.h"
#include "src/bridge/BridgeClient.h"
#include "src/bridge/BridgeDiscovery.h"
#include "src/bridge/CloudLink.h"
#include "src/face/FrameController.h"
#include "src/face/FrameEffective.h"
#include "src/face/SceneTypes.h"
#include "src/hal/CloudConfig.h"
#include "src/hal/Display.h"
#include "src/hal/Motion.h"
#include "src/hal/MotionBehaviors.h"
#include "src/hal/Provisioning.h"
#include "src/hal/ProvisioningUI.h"
#include "src/hal/SerialDebugging.h"
#include "src/hal/Settings.h"
#include "src/hal/WiFiManager.h"

namespace {
Provisioning::Config gCfg;
CloudConfig::Config gCloud;
constexpr uint32_t kClockSyncMs = 15000;
constexpr uint32_t kSceneContextLogMs = 500;
constexpr uint32_t kBridgeNotFoundHoldMs = 3000;
uint32_t sLastSceneContextLogMs = 0;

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
}

void setup() {
  Serial.begin(115200);
  delay(500);
  SerialDebugging::displayStartMessage();
  delay(1000);

  // The board has 8 MB of PSRAM, which only a build with PSRAM=opi turns on.
  // Frames waiting from the bridge are kept there (src/bridge/BridgeClient.cpp).
  if (psramFound()) {
    LOG_INFO("psram: %u KB", (unsigned)(ESP.getPsramSize() / 1024));
  } else {
    LOG_WARN("psram: none found. Build with PSRAM=opi (see README); without it, waiting bridge frames "
             "share internal RAM with the framebuffer, WiFi and TLS.");
  }

  Settings::begin();
  Display::begin();
  // Which face: a preset this robot downloaded and kept, if it follows a
  // hosted bridge, or else the built-in. Decided here, before anything
  // reads the preset, and without waiting for any network. This robot has
  // no button to set a preset aside with: its escape is /preset-builtin
  // over serial.
  CloudConfig::load(gCloud);
  StoredPreset::begin(gCloud.enabled);
  Motion::begin();
  MotionBehaviors::begin();
  Face::begin();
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

  LOG_INFO("sultana-bot-v3 ready");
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
  MotionBehaviors::tick(ctx);
  Motion::tick();
  Face::tick(ctx);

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
