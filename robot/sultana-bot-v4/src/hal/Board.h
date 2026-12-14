#pragma once

#include <stdint.h>

/**
 * @file Board.h
 * @brief Pin map for the Waveshare ESP32-S3-Touch-LCD-1.85 and the parts
 *        wired to it.
 *
 * Everything in the "on the board" section is fixed by the PCB. The numbers
 * come from Waveshare's wiki pin tables, their ESP-IDF example
 * (github.com/waveshareteam/ESP32-S3-Touch-LCD-1.85) and the Rev 2.1
 * schematic in that repo; the three agree.
 *
 * The "wired to the board" section at the bottom is this robot's own wiring
 * and is the only part meant to be edited. The board exposes just four
 * spare GPIOs:
 *
 *   - GPIO43 and GPIO44 on the 4-pin UART header (with 3V3 and GND),
 *   - GPIO12 and GPIO13 as bare test pads (TP1 "IO12", TP2 "IO13") beside
 *     the BOOT button.
 *
 * The USB-C socket is the ESP32-S3's native USB (GPIO19/20), so the UART
 * header is free as long as "USB CDC On Boot" is enabled for serial logs.
 */
namespace Board {

// ---- On the board -----------------------------------------------------------

// Display: ST77916, 360x360, QSPI on SPI2.
static constexpr int kLcdSck = 40;
static constexpr int kLcdD0 = 46;
static constexpr int kLcdD1 = 45;
static constexpr int kLcdD2 = 42;
static constexpr int kLcdD3 = 41;
static constexpr int kLcdCs = 21;
static constexpr int kLcdTe = 18;         ///< Tearing-effect output from the panel (unused).
static constexpr int kLcdBacklight = 5;   ///< PWM, active high.
// LCD reset is on the IO expander (kExioLcdReset).

// Main I2C bus (Wire): IO expander, IMU, RTC. Also on the 4-pin I2C header.
static constexpr int kI2cSda = 11;
static constexpr int kI2cScl = 10;
static constexpr uint32_t kI2cHz = 400000;

// Touch I2C bus (Wire1): the CST816 has a bus to itself.
static constexpr int kTouchSda = 1;
static constexpr int kTouchScl = 3;
static constexpr int kTouchInt = 4;       ///< Active low while a touch is reported.
static constexpr uint32_t kTouchI2cHz = 400000;
// Touch reset is on the IO expander (kExioTouchReset).

// I2C addresses.
static constexpr uint8_t kAddrIoExpander = 0x20;  ///< TCA9554PWR.
static constexpr uint8_t kAddrTouch = 0x15;       ///< CST816.
static constexpr uint8_t kAddrImu = 0x6B;         ///< QMI8658.
static constexpr uint8_t kAddrRtc = 0x51;         ///< PCF85063 (unused).

// IO expander outputs, as TCA9554 bit numbers (Waveshare's "EXIO n" is bit n-1).
static constexpr uint8_t kExioTouchReset = 0;  ///< EXIO1, active low.
static constexpr uint8_t kExioLcdReset = 1;    ///< EXIO2, active low.
static constexpr uint8_t kExioSdCs = 2;        ///< EXIO3 (unused).
static constexpr uint8_t kExioImuInt2 = 3;     ///< EXIO4, input.
static constexpr uint8_t kExioImuInt1 = 4;     ///< EXIO5, input.

// Speaker: PCM5101 I2S DAC into an APA2068 amplifier. No MCLK, no mute
// pin; loudness is also set by the volume pot on the board.
static constexpr int kSpeakerBclk = 48;
static constexpr int kSpeakerLrck = 38;
static constexpr int kSpeakerDout = 47;

// Microphone: ICS-43434 I2S MEMS mic (older boards: MSM261S4030H0R).
static constexpr int kMicSck = 15;
static constexpr int kMicWs = 2;
static constexpr int kMicSd = 39;

// Power. On battery the board only stays on while kPowerHold is high; the
// PWR button reads low while pressed.
static constexpr int kPowerButton = 6;
static constexpr int kPowerHold = 7;
static constexpr int kBatteryAdc = 8;  ///< ADC1 channel 7, through a 3:1 divider (unused).

static constexpr int kBootButton = 0;
/// A momentary button on the back of the body, to ground (test pad TP2).
/// Held at power-on it sends the robot back to the built-in face. Not built
/// yet: with nothing connected the pin's pull-up reads as "not held".
static constexpr int kEscapeButton = 13;

// SD card (unused): SCK 14, CMD/MOSI 17, D0/MISO 16, CS on kExioSdCs.
// RTC interrupt (unused): GPIO9.

// ---- Wired to the board -----------------------------------------------------

// WS2812B ring, 8 LEDs, on the base. Data on test pad TP1.
static constexpr int kLedRingData = 12;
static constexpr uint8_t kLedRingCount = 8;
/// Where the front of the robot is on the ring, in turns from LED 0 (the
/// first on the data line) in the direction the LEDs are numbered: 0.125 is
/// LED 1, 0.0625 halfway between LEDs 0 and 1. Lines the face data's
/// spotlight position 0 up with the front, so the ring can go in at any
/// rotation.
static constexpr float kLedRingFrontTurns = 0.0f;
/// True if the LEDs are numbered clockwise seen from above, false if
/// anticlockwise (the ring was fitted upside down).
static constexpr bool kLedRingClockwise = true;

// VID6606 stepper driver for the X27.168 arm motor, on the UART header.
// DIR is on GPIO43 rather than STEP because the ROM bootloader prints on
// GPIO43 (U0TXD) at reset: noise on DIR is harmless, noise on STEP would
// move the motor.
static constexpr int kStepperStep = 44;
static constexpr int kStepperDir = 43;
/// VID6606 RESET (active low). -1: RESET is tied to VDD, not to a GPIO. The
/// only other spare pin, test pad TP2 (GPIO13), is kept for a button on the
/// back of the body.
static constexpr int kStepperReset = -1;

// The board sits in the body upside down, so the display and the touch
// coordinates are turned 180 degrees to put "up" on the screen at the top
// of the robot. Set to false if the board is mounted the other way up.
// The IMU is not corrected: its axes stay the chip's own.
static constexpr bool kScreenRotated180 = true;

// ---- Bring-up ---------------------------------------------------------------

/**
 * Latch battery power on, start both I2C buses and the IO expander. Call
 * first in `setup()`, before any other HAL module: the display and touch
 * resets go through the expander.
 */
void begin();

/// Release the battery power latch. Only turns the board off when it is
/// running from the battery; on USB power nothing happens.
void powerOff();

/// True while the PWR button is held.
bool powerButtonPressed();

}  // namespace Board
