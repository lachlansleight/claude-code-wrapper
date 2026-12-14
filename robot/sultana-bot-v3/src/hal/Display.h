#pragma once

#include <Arduino.h>

class TFT_eSprite;

/**
 * @file Display.h
 * @brief 240×240 GC9A01 round TFT driver, sprite framebuffer and DMA push.
 *
 * Wraps the underlying `TFT_eSPI` library so that the rest of the firmware
 * never talks to the panel directly. The implementation maintains a single
 * 16 bpp `TFT_eSprite` framebuffer (240×240×2 bytes) which **must live in
 * internal SRAM**, since PSRAM is not DMA-safe for SPI master writes on
 * the ESP32-S3. The board's PSRAM is on, and a plain allocation this size
 * would go there, so begin() places the framebuffer in internal RAM itself
 * and refuses to use one that landed anywhere else. All renderers draw into
 * this sprite; pushFrame() then blits it to the panel via DMA.
 *
 * Pin selection is baked in at compile time via `robot/sultana-bot-v3/User_Setup.h`
 * (see TFT_eSPI docs); the runtime `config.h` cannot override it. The
 * pre-canned full-screen UI states (boot, WiFi connecting / failed,
 * bridge search / not found, hosted bridge and pairing, portal) live here so they can run before
 * the face renderer is available.
 *
 * The TFT backlight, if wired to `TFT_BL`, is driven via LEDC PWM and is
 * controllable through setBrightness().
 */
namespace Display {

/**
 * Initialize the panel and DMA, allocate the sprite framebuffer, light
 * the backlight, draw a "Sultana / Booting" splash and push it. Logs
 * `LOG_ERR` and leaves ready() == false if the framebuffer allocation
 * fails or lands outside internal RAM. Must be called once from `setup()`,
 * early, while internal RAM still has a block that size.
 */
void begin();

/**
 * Set the backlight intensity as a percentage 0..100. Clamped to 100. No
 * effect if `TFT_BL` is not defined in the User_Setup.
 */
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
 * DMA the current sprite contents to the panel. Brackets the transfer
 * with `startWrite/endWrite` and waits for the previous DMA to finish
 * first. Called once per frame from FrameController::tick.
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

/// Full-screen "Connecting to <host>" splash, for a hosted bridge.
void drawCloudConnecting(const char* host);

/// Full-screen "Can't reach <host>" error, for a hosted bridge.
void drawCloudUnreachable(const char* host);

/**
 * Full-screen pairing code: the code to type into the dashboard at
 * @p site to add this robot to an account. Stays up until pairing is done.
 */
void drawPairingCode(const char* code, const char* site);

}  // namespace Display
