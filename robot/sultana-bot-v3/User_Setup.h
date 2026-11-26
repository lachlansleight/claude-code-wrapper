  // TFT_eSPI configuration for sultana-bot-v3.
//
// HOW TO USE
// ----------
// TFT_eSPI takes its driver and pins from a file called User_Setup.h, at
// compile time. arduino-cli (which the Arduino IDE 2 builds with) puts the
// sketch folder first on the include path, for libraries too, so this copy
// is the one that gets compiled and there is nothing to install.
//
// A toolchain that doesn't do that reads the User_Setup.h in TFT_eSPI's own
// library folder instead (e.g. Documents/Arduino/libraries/TFT_eSPI/). If
// the display stays blank or the wrong driver is built, replace that file
// with this one and recompile.

#define USER_SETUP_INFO "sultana-bot-v3 GC9A01 round TFT on ESP32-S3"

// ---- Driver ----------------------------------------------------------------
#define GC9A01_DRIVER

#define TFT_WIDTH   240
#define TFT_HEIGHT  240

// ---- SPI bus ---------------------------------------------------------------
// USE_HSPI_PORT selects SPI2 on the S3. Required for stable DMA on this MCU
// — without it, only the first frame renders. See ../../docs/firmware/CONFIG_AND_HAL.md.
#define USE_HSPI_PORT

// ---- Pins (ESP32-S3) -------------------------------------------------------
// MISO unused — display is write-only from the MCU's side.
#define TFT_MISO  -1
#define TFT_MOSI   9
#define TFT_SCLK   7
#define TFT_DC     4
#define TFT_CS     2
#define TFT_RST    1
// This breakout has no BL pin — backlight is hardwired to VCC, no PWM
// control. Display::setBrightness() is a no-op.

// ---- Fonts -----------------------------------------------------------------
// Built-in fonts compiled into TFT_eSPI. Keep the set small until we know
// which we actually use; each font costs flash.
#define LOAD_GLCD     // 6x8 default font
#define LOAD_FONT2    // 16-px sans (used for body text)
#define LOAD_FONT4    // 26-px sans (large header / status)
#define LOAD_GFXFF    // Adafruit_GFX free fonts compatibility
#define SMOOTH_FONT

// ---- Motors ----------------------------------------------------------------
// Not a TFT_eSPI setting: hal/Motion.cpp reads this file too. Uncomment to
// build a robot whose arm servo is never started and never moves, for
// running from a supply the servo would brown out (a USB port, say).
// #define DISABLE_MOTORS

// ---- SPI clock -------------------------------------------------------------
// 80 MHz works on short, well-grounded wiring; drop to 40 MHz if you see
// glitches or tearing.
#define SPI_FREQUENCY       80000000
#define SPI_READ_FREQUENCY  20000000
