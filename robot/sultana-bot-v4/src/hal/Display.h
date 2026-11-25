#pragma once

#include <Arduino.h>

class TFT_eSprite;

/**
 * @file Display.h
 * @brief 360×360 ST77916 round LCD: sprite framebuffer and QSPI push.
 *
 * The rest of the firmware never talks to the panel directly. All
 * renderers draw into one 16 bpp `TFT_eSprite` (360×360×2 bytes, in
 * PSRAM); pushFrame() then sends it to the panel.
 *
 * `TFT_eSPI` is used **only** for the sprite and its drawing code. It
 * cannot drive this panel (ST77916 over QSPI), so the `TFT_eSPI` object
 * is never initialised and the pins in the library's `User_Setup.h` are
 * not used. The only things that matter in that file are the fonts:
 * `LOAD_GLCD`, `LOAD_FONT2` and `LOAD_FONT4`. The panel itself is driven
 * through ESP-IDF's `esp_lcd` panel IO, with pins from `Board.h`.
 *
 * The pre-canned full-screen UI states (boot, WiFi connecting / failed,
 * bridge search / not found, portal) live here so they can run before
 * the face renderer is available.
 *
 * Needs PSRAM enabled in the Arduino board options, and Board::begin()
 * called first (the panel's reset line is on the IO expander).
 */
namespace Display {

/**
 * Reset and initialise the panel, allocate the sprite framebuffer, light
 * the backlight, draw a "Sultana / Booting" splash and push it. Logs
 * `LOG_ERR` and leaves ready() == false if the panel or the framebuffer
 * allocation fails. Must be called once from `setup()`, after
 * Board::begin().
 */
void begin();

/// Set the backlight intensity as a percentage 0..100. Clamped to 100.
void setBrightness(uint8_t pct);

/**
 * Get a reference to the shared sprite framebuffer. Renderers draw into
 * this sprite each frame; the result is committed by pushFrame().
 */
TFT_eSprite& sprite();

/**
 * True once the framebuffer has been allocated successfully. If false,
 * pushFrame() and the sprite()-backed draw helpers below are no-ops.
 */
bool ready();

/**
 * Send the current sprite contents to the panel, as a series of
 * horizontal bands. Returns once the last band is queued, so the sprite
 * may be redrawn straight away. Called once per frame from
 * FrameController::tick.
 */
void pushFrame();

/**
 * Draw a full-screen "CONFIG MODE" notice with the AP SSID and IP. Used
 * by ProvisioningUI as the portal state handler. Safe to call before the
 * face renderer is ready.
 */
void drawPortalScreen(const char* ssid, const char* ip);

/// Full-screen "Connecting to <ssid>" splash. Drawn during boot WiFi attempts.
void drawConnecting(const char* ssid);

/// Full-screen "Failed to Connect" splash. Shown when all known networks fail.
void drawFailedToConnect();

/**
 * Full-screen "Searching for Bridge Server" splash, drawn during boot
 * bridge discovery. With @p total > 0 a `scanned/total` progress line is
 * added underneath (the subnet sweep); pass 0/0 for the plain splash.
 */
void drawSearchingForBridge(uint16_t scanned, uint16_t total);

/// Full-screen "Bridge Server Not Found" error. Shown when discovery fails.
void drawBridgeNotFound();

/// Full-screen "Connecting to <host>" splash for a hosted bridge.
void drawCloudConnecting(const char* host);

/// Full-screen "Can't reach <host>" notice, while pairing keeps trying.
void drawCloudUnreachable(const char* host);

/**
 * Full-screen pairing notice: the code to type into the dashboard, in
 * large letters, and the site to type it at. Shown until someone does.
 */
void drawPairingCode(const char* code, const char* site);

}  // namespace Display
