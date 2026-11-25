#include "Display.h"

#include <TFT_eSPI.h>
#include <driver/spi_master.h>
#include <esp_heap_caps.h>
#include <esp_lcd_io_spi.h>
#include <esp_lcd_panel_io.h>
#include <string.h>

#include "../core/DebugLog.h"
#include "../core/ScreenGeometry.h"
#include "Board.h"
#include "IoExpander.h"
#include "St77916Init.h"

namespace Display {

namespace {

constexpr int16_t kW = Screen::kWidth;
constexpr int16_t kH = Screen::kHeight;

// Display-level fallback colors so hal/Display has no hal/Settings dependency.
constexpr uint16_t kBackground565 = 0x0000;
constexpr uint16_t kForeground565 = 0xFFFF;
constexpr uint16_t kAccent565 = 0xFD20;
constexpr uint16_t kWarn565 = 0xF8E0;
constexpr uint16_t kError565 = 0xF800;

// The boot screens use TFT_eSPI's 6x8 GLCD font, which only scales by whole
// numbers: size 3 here is exactly 1.5x the size 2 the 240 px panel used.
constexpr uint8_t kTextSizeTitle = 5;
constexpr uint8_t kTextSizeBody = 3;
constexpr uint8_t kTextSizeSmall = 2;
constexpr int16_t kLineOffset = Screen::px(13);  // half the gap between two body lines

// ---- ST77916 over QSPI ------------------------------------------------------
//
// Every transfer starts with a 32-bit header: an opcode byte, then a 24-bit
// address that carries the LCD command in its middle byte. Commands and
// their parameters go out on one data line; pixel data on four.

constexpr spi_host_device_t kHost = SPI2_HOST;
// Waveshare's example runs the panel at 80 MHz. Drop to 40 MHz if the image
// shows sparkles or torn bands.
constexpr uint32_t kPixelClockHz = 80 * 1000 * 1000;
constexpr uint32_t kIdReadClockHz = 3 * 1000 * 1000;

constexpr uint32_t kOpWriteCmd = 0x02;
constexpr uint32_t kOpReadCmd = 0x0B;
constexpr uint32_t kOpWriteColor = 0x32;

constexpr uint8_t kCmdSwReset = 0x01;
constexpr uint8_t kCmdReadId = 0x04;
constexpr uint8_t kCmdColumnSet = 0x2A;
constexpr uint8_t kCmdRowSet = 0x2B;
constexpr uint8_t kCmdMemoryWrite = 0x2C;
constexpr uint8_t kCmdMadctl = 0x36;
constexpr uint8_t kCmdColmod = 0x3A;

constexpr int qspiHeader(uint32_t opcode, uint8_t cmd) {
  return (int)((opcode << 24) | ((uint32_t)cmd << 8));
}

// ---- Frame transfer -----------------------------------------------------------
//
// The sprite lives in PSRAM (360*360*2 bytes does not fit in internal RAM),
// and the SPI driver can only DMA from internal RAM. So a frame goes out as
// horizontal bands, each copied into one of two internal buffers first. One
// SPI transaction can carry at most 32 KB on the ESP32-S3; a band is under
// that.
constexpr int16_t kBandRows = 36;
constexpr size_t kBandBytes = (size_t)kW * kBandRows * 2;
static_assert(kH % kBandRows == 0, "bands must tile the panel");
static_assert(kBandBytes <= 32 * 1024, "band exceeds one SPI transaction");

constexpr uint32_t kBacklightHz = 5000;
constexpr uint8_t kBacklightBits = 10;

TFT_eSPI tft;  // never initialised: only the sprite's drawing code is used
TFT_eSprite fb(&tft);
bool fbReady = false;

esp_lcd_panel_io_handle_t io = nullptr;
uint8_t* bandBuf[2] = {nullptr, nullptr};
uint32_t bandCounter = 0;
uint8_t brightnessPct = 100;

bool openIo(uint32_t clockHz) {
  esp_lcd_panel_io_spi_config_t cfg = {};
  cfg.cs_gpio_num = Board::kLcdCs;
  cfg.dc_gpio_num = -1;
  cfg.spi_mode = 0;
  cfg.pclk_hz = clockHz;
  cfg.trans_queue_depth = 10;
  cfg.lcd_cmd_bits = 32;
  cfg.lcd_param_bits = 8;
  cfg.flags.quad_mode = 1;
  return esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)kHost, &cfg, &io) == ESP_OK;
}

bool sendCommand(uint8_t cmd, const uint8_t* data, size_t len) {
  return esp_lcd_panel_io_tx_param(io, qspiHeader(kOpWriteCmd, cmd), data, len) == ESP_OK;
}

bool sendInitTable(const uint8_t* table, size_t size) {
  size_t i = 0;
  while (i + 3 <= size) {
    const uint8_t cmd = table[i];
    const uint8_t len = table[i + 1];
    const uint8_t delayMs = table[i + 2];
    if (i + 3 + len > size) return false;
    if (!sendCommand(cmd, len ? &table[i + 3] : nullptr, len)) return false;
    if (delayMs) delay(delayMs);
    i += 3 + (size_t)len;
  }
  return i == size;
}

bool panelBegin() {
  IoExpander::pulseResetLow(Board::kExioLcdReset, 10, 50);

  spi_bus_config_t bus = {};
  bus.data0_io_num = Board::kLcdD0;
  bus.data1_io_num = Board::kLcdD1;
  bus.sclk_io_num = Board::kLcdSck;
  bus.data2_io_num = Board::kLcdD2;
  bus.data3_io_num = Board::kLcdD3;
  bus.data4_io_num = -1;
  bus.data5_io_num = -1;
  bus.data6_io_num = -1;
  bus.data7_io_num = -1;
  bus.max_transfer_sz = (int)kBandBytes;
  bus.flags = SPICOMMON_BUSFLAG_MASTER;
  if (spi_bus_initialize(kHost, &bus, SPI_DMA_CH_AUTO) != ESP_OK) {
    LOG_ERR("lcd: spi bus init failed");
    return false;
  }

  // The board has shipped with two panel revisions that need different
  // init sequences. Tell them apart by the ID register, read slowly.
  uint8_t id[4] = {0, 0, 0, 0};
  if (!openIo(kIdReadClockHz)) {
    LOG_ERR("lcd: panel io (id read) failed");
    return false;
  }
  const bool idRead =
      esp_lcd_panel_io_rx_param(io, qspiHeader(kOpReadCmd, kCmdReadId), id, sizeof(id)) == ESP_OK;
  esp_lcd_panel_io_del(io);
  io = nullptr;

  if (!openIo(kPixelClockHz)) {
    LOG_ERR("lcd: panel io failed");
    return false;
  }

  const bool rev2 = idRead && id[0] == 0x00 && id[1] == 0x02 && id[2] == 0x7F && id[3] == 0x7F;
  LOG_INFO("lcd: id %02X %02X %02X %02X%s -> %s init", id[0], id[1], id[2], id[3],
           idRead ? "" : " (read failed)", rev2 ? "rev2" : "default");

  bool ok = sendCommand(kCmdSwReset, nullptr, 0);
  delay(120);
  // RGB order. Mirroring both axes (MY | MX) turns the picture 180 degrees.
  const uint8_t madctl = Board::kScreenRotated180 ? 0xC0 : 0x00;
  const uint8_t colmod = 0x55;  // 16 bits per pixel
  ok = ok && sendCommand(kCmdMadctl, &madctl, 1);
  ok = ok && sendCommand(kCmdColmod, &colmod, 1);
  ok = ok && (rev2 ? sendInitTable(St77916::kInitRev2, sizeof(St77916::kInitRev2))
                   : sendInitTable(St77916::kInitDefault, sizeof(St77916::kInitDefault)));
  if (!ok) LOG_ERR("lcd: init sequence failed");
  return ok;
}

void backlightWrite(uint8_t pct) {
  const uint32_t maxDuty = (1u << kBacklightBits) - 1;
  ledcWrite(Board::kLcdBacklight, (uint32_t)pct * maxDuty / 100);
}

void drawCentered(const char* text, int16_t y, uint8_t size, uint16_t color) {
  fb.setTextSize(size);
  fb.setTextColor(color, kBackground565);
  fb.drawString(text, kW / 2, y);
}

void beginScreen() {
  fb.fillSprite(kBackground565);
  fb.setTextFont(1);
  fb.setTextDatum(MC_DATUM);
}

void endScreen() {
  fb.setTextDatum(TL_DATUM);
  pushFrame();
}

}  // namespace

void setBrightness(uint8_t pct) {
  if (pct > 100) pct = 100;
  brightnessPct = pct;
  backlightWrite(pct);
}

void pushFrame() {
  if (!fbReady) return;
  const uint8_t* src = (const uint8_t*)fb.getPointer();
  const uint8_t columns[4] = {0, 0, (uint8_t)((kW - 1) >> 8), (uint8_t)((kW - 1) & 0xFF)};

  for (int16_t y = 0; y < kH; y = (int16_t)(y + kBandRows)) {
    // Alternate buffers: the band queued last time may still be on the
    // wire, and the next sendCommand() waits for it to finish.
    uint8_t* buf = bandBuf[bandCounter & 1u];
    ++bandCounter;
    memcpy(buf, src + (size_t)y * kW * 2, kBandBytes);

    const int16_t yEnd = (int16_t)(y + kBandRows - 1);
    const uint8_t rows[4] = {(uint8_t)(y >> 8), (uint8_t)(y & 0xFF), (uint8_t)(yEnd >> 8),
                             (uint8_t)(yEnd & 0xFF)};
    sendCommand(kCmdColumnSet, columns, sizeof(columns));
    sendCommand(kCmdRowSet, rows, sizeof(rows));
    esp_lcd_panel_io_tx_color(io, qspiHeader(kOpWriteColor, kCmdMemoryWrite), buf, kBandBytes);
  }
}

TFT_eSprite& sprite() { return fb; }
bool ready() { return fbReady; }

void begin() {
  // Backlight off until there is a clean frame to show.
  ledcAttach(Board::kLcdBacklight, kBacklightHz, kBacklightBits);
  backlightWrite(0);

  if (!panelBegin()) return;

  for (uint8_t*& buf : bandBuf) {
    buf = (uint8_t*)heap_caps_malloc(kBandBytes, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
  }
  fb.setColorDepth(16);
  fb.createSprite(kW, kH);
  fbReady = fb.created() && bandBuf[0] && bandBuf[1];
  if (!fbReady) {
    LOG_ERR("framebuffer alloc failed (%d bytes; is PSRAM enabled in the board options?)",
            kW * kH * 2);
    return;
  }

  fb.fillSprite(kBackground565);
  pushFrame();
  backlightWrite(brightnessPct);

  beginScreen();
  drawCentered("Sultana", kH / 2 - Screen::px(10), kTextSizeTitle, kForeground565);
  drawCentered("Booting", kH / 2 + Screen::px(18), kTextSizeBody, kForeground565);
  for (int16_t rad = Screen::px(110); rad <= Screen::px(115); ++rad) {
    fb.drawCircle(kW / 2, kH / 2, rad, kAccent565);
  }
  endScreen();
}

void drawConnecting(const char* ssid) {
  if (!fbReady) return;
  beginScreen();
  drawCentered("Connecting to", kH / 2 - kLineOffset, kTextSizeBody, kForeground565);
  drawCentered(ssid && *ssid ? ssid : "?", kH / 2 + kLineOffset, kTextSizeBody, kAccent565);
  endScreen();
}

void drawFailedToConnect() {
  if (!fbReady) return;
  beginScreen();
  drawCentered("Failed to", kH / 2 - kLineOffset, kTextSizeBody, kError565);
  drawCentered("Connect", kH / 2 + kLineOffset, kTextSizeBody, kError565);
  endScreen();
}

void drawSearchingForBridge(uint16_t scanned, uint16_t total) {
  if (!fbReady) return;
  beginScreen();
  drawCentered("Searching for", kH / 2 - kLineOffset, kTextSizeBody, kForeground565);
  drawCentered("Bridge Server", kH / 2 + kLineOffset, kTextSizeBody, kForeground565);
  if (total > 0) {
    char progress[16];
    snprintf(progress, sizeof(progress), "%u/%u", (unsigned)scanned, (unsigned)total);
    drawCentered(progress, kH / 2 + Screen::px(46), kTextSizeBody, kAccent565);
  }
  endScreen();
}

void drawBridgeNotFound() {
  if (!fbReady) return;
  beginScreen();
  drawCentered("Bridge Server", kH / 2 - kLineOffset, kTextSizeBody, kError565);
  drawCentered("Not Found", kH / 2 + kLineOffset, kTextSizeBody, kError565);
  endScreen();
}

void drawCloudConnecting(const char* host) {
  if (!fbReady) return;
  beginScreen();
  drawCentered("Connecting to", kH / 2 - kLineOffset, kTextSizeBody, kForeground565);
  drawCentered(host && *host ? host : "?", kH / 2 + kLineOffset, kTextSizeSmall, kAccent565);
  endScreen();
}

void drawCloudUnreachable(const char* host) {
  if (!fbReady) return;
  beginScreen();
  drawCentered("Can't reach", kH / 2 - kLineOffset, kTextSizeBody, kError565);
  drawCentered(host && *host ? host : "?", kH / 2 + kLineOffset, kTextSizeSmall, kError565);
  endScreen();
}

void drawPairingCode(const char* code, const char* site) {
  if (!fbReady) return;
  beginScreen();
  drawCentered("Add this robot at", kH / 2 - Screen::px(52), kTextSizeSmall, kForeground565);
  drawCentered(site && *site ? site : "the dashboard", kH / 2 - Screen::px(34), kTextSizeSmall,
               kForeground565);
  drawCentered(code && *code ? code : "----", kH / 2, kTextSizeTitle, kAccent565);
  drawCentered("with this code", kH / 2 + Screen::px(34), kTextSizeSmall, kForeground565);
  endScreen();
}

void drawPortalScreen(const char* ssid, const char* ip) {
  if (!fbReady) return;
  beginScreen();
  drawCentered("CONFIG MODE", kH / 2 - Screen::px(36), kTextSizeBody, kWarn565);
  drawCentered(ssid && *ssid ? ssid : "robot", kH / 2, kTextSizeBody, kForeground565);
  drawCentered(ip && *ip ? ip : "-", kH / 2 + Screen::px(28), kTextSizeSmall, kForeground565);
  endScreen();
}

}  // namespace Display
