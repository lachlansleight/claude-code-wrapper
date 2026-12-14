#include "Display.h"

#include <TFT_eSPI.h>
#include <esp_heap_caps.h>
#include <esp_memory_utils.h>

#include "../core/DebugLog.h"

namespace Display {

namespace {

static constexpr int16_t kW = 240;
static constexpr int16_t kH = 240;

// Display-level fallback colors so hal/Display has no hal/Settings dependency.
static constexpr uint16_t kBackground565 = 0x0000;
static constexpr uint16_t kForeground565 = 0xFFFF;
static constexpr uint16_t kAccent565 = 0xFD20;
static constexpr uint16_t kWarn565 = 0xF8E0;
static constexpr uint16_t kError565 = 0xF800;

TFT_eSPI tft;
TFT_eSprite fb(&tft);
bool fbReady = false;

void backlightInit() {
#ifdef TFT_BL
  ledcAttach(TFT_BL, 5000, 8);
  ledcWrite(TFT_BL, 255);
#endif
}

/// What the sprite asks calloc() for: the pixels plus one spare.
static constexpr size_t kFbBytes = ((size_t)kW * kH + 1) * 2;

/**
 * Allocate the framebuffer, in internal RAM.
 *
 * TFT_eSPI allocates a sprite with plain calloc(). With PSRAM on, the core
 * sends any allocation over CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL (4 KB) to
 * PSRAM first, and pushFrame()'s DMA cannot send from there. So that limit
 * is raised past the framebuffer's size while the sprite allocates, then
 * put back. An allocation under the limit still falls back to PSRAM when
 * internal RAM has no block big enough, so where it landed is checked too.
 */
bool createFramebuffer() {
  fb.setColorDepth(16);
#if CONFIG_SPIRAM
  const bool psram = psramFound();
  if (psram) heap_caps_malloc_extmem_enable(kFbBytes + 4096);
#endif
  fb.createSprite(kW, kH);
#if CONFIG_SPIRAM
  if (psram) heap_caps_malloc_extmem_enable(CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL);
#endif
  if (!fb.created()) {
    LOG_ERR("framebuffer alloc failed (%u bytes)", (unsigned)kFbBytes);
    return false;
  }
  if (!esp_ptr_internal(fb.getPointer())) {
    LOG_ERR("framebuffer is not in internal RAM (%u bytes, largest internal block %u); not using it",
            (unsigned)kFbBytes, (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL));
    fb.deleteSprite();
    return false;
  }
  LOG_INFO("framebuffer: %u bytes in internal RAM, %u KB of it left", (unsigned)kFbBytes,
           (unsigned)(heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024));
  return true;
}

}  // namespace

void setBrightness(uint8_t pct) {
#ifdef TFT_BL
  if (pct > 100) pct = 100;
  ledcWrite(TFT_BL, (uint32_t)pct * 255 / 100);
#else
  (void)pct;
#endif
}

void pushFrame() {
  if (!fbReady) return;
  tft.startWrite();
  tft.dmaWait();
  tft.pushImageDMA(0, 0, kW, kH, (uint16_t*)fb.getPointer());
  tft.dmaWait();
  tft.endWrite();
}

TFT_eSprite& sprite() { return fb; }
bool ready() { return fbReady; }

void begin() {
  tft.init();
  tft.setRotation(0);
  tft.fillScreen(kBackground565);
  tft.initDMA();

  fbReady = createFramebuffer();
  if (!fbReady) {
    backlightInit();
    return;
  }
  fb.fillSprite(kBackground565);

  backlightInit();

  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kForeground565, kBackground565);
  fb.setTextSize(3);
  fb.drawString("Sultana", kW / 2, kH / 2 - 10);
  fb.setTextSize(2);
  fb.drawString("Booting", kW / 2, kH / 2 + 15);
  fb.setTextDatum(TL_DATUM);
  for (int16_t rad = 110; rad <= 115; ++rad) fb.drawCircle(120, 120, rad, kAccent565);
  pushFrame();
}

void drawConnecting(const char* ssid) {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kForeground565, kBackground565);
  fb.setTextSize(2);
  fb.drawString("Connecting to", kW / 2, kH / 2 - 12);
  fb.setTextColor(kAccent565, kBackground565);
  fb.drawString(ssid && *ssid ? ssid : "?", kW / 2, kH / 2 + 14);
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

void drawFailedToConnect() {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kError565, kBackground565);
  fb.setTextSize(2);
  fb.drawString("Failed to", kW / 2, kH / 2 - 12);
  fb.drawString("Connect", kW / 2, kH / 2 + 14);
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

void drawSearchingForBridge(uint16_t scanned, uint16_t total) {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kForeground565, kBackground565);
  fb.setTextSize(2);
  fb.drawString("Searching for", kW / 2, kH / 2 - 12);
  fb.drawString("Bridge Server", kW / 2, kH / 2 + 14);
  if (total > 0) {
    char progress[16];
    snprintf(progress, sizeof(progress), "%u/%u", (unsigned)scanned, (unsigned)total);
    fb.setTextColor(kAccent565, kBackground565);
    fb.drawString(progress, kW / 2, kH / 2 + 46);
  }
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

void drawBridgeNotFound() {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kError565, kBackground565);
  fb.setTextSize(2);
  fb.drawString("Bridge Server", kW / 2, kH / 2 - 12);
  fb.drawString("Not Found", kW / 2, kH / 2 + 14);
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

void drawCloudConnecting(const char* host) {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kForeground565, kBackground565);
  fb.setTextSize(2);
  fb.drawString("Connecting to", kW / 2, kH / 2 - 12);
  // A host name is longer than a line of the larger text is wide.
  fb.setTextSize(1);
  fb.setTextColor(kAccent565, kBackground565);
  fb.drawString(host && *host ? host : "?", kW / 2, kH / 2 + 12);
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

void drawCloudUnreachable(const char* host) {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kError565, kBackground565);
  fb.setTextSize(2);
  fb.drawString("Can't reach", kW / 2, kH / 2 - 12);
  fb.setTextSize(1);
  fb.drawString(host && *host ? host : "?", kW / 2, kH / 2 + 12);
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

void drawPairingCode(const char* code, const char* site) {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextColor(kForeground565, kBackground565);
  fb.setTextSize(1);
  fb.drawString("Add this robot at", kW / 2, kH / 2 - 46);
  fb.drawString(site && *site ? site : "the dashboard", kW / 2, kH / 2 - 32);
  // "ABCD-EFGH" at size 3 is 162 px wide: inside the round panel at its middle.
  fb.setTextSize(3);
  fb.setTextColor(kAccent565, kBackground565);
  fb.drawString(code && *code ? code : "----", kW / 2, kH / 2);
  fb.setTextSize(1);
  fb.setTextColor(kForeground565, kBackground565);
  fb.drawString("with this code", kW / 2, kH / 2 + 32);
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

void drawPortalScreen(const char* ssid, const char* ip) {
  if (!fbReady) return;
  fb.fillSprite(kBackground565);
  fb.setTextDatum(MC_DATUM);
  fb.setTextSize(2);
  fb.setTextColor(kWarn565, kBackground565);
  fb.drawString("CONFIG MODE", kW / 2, kH / 2 - 36);
  fb.setTextColor(kForeground565, kBackground565);
  fb.drawString(ssid && *ssid ? ssid : "robot", kW / 2, kH / 2);
  fb.setTextSize(1);
  fb.drawString(ip && *ip ? ip : "-", kW / 2, kH / 2 + 28);
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

}  // namespace Display
