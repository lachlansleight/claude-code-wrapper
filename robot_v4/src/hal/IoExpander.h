#pragma once

#include <Arduino.h>

/**
 * @file IoExpander.h
 * @brief TCA9554PWR 8-bit I2C IO expander on the main I2C bus.
 *
 * The board routes its slow control lines through this chip: LCD reset,
 * touch reset, SD chip select, and the two IMU interrupt outputs. Pins are
 * addressed by bit number 0..7 (see the `kExio*` constants in Board.h).
 *
 * Every call is an I2C transaction, so this is for resets and status
 * lines, not for anything timed.
 */
namespace IoExpander {

/**
 * Drive the three output pins high (resets released, SD deselected) and
 * leave the rest as inputs. `Wire` must already be started (Board::begin).
 * Returns false if the chip does not answer.
 */
bool begin();

/// True once begin() has found the chip.
bool ready();

/// Set output @p bit high or low. Ignored if @p bit is not an output.
void write(uint8_t bit, bool high);

/// Read the level on @p bit (input or output). False if the read fails.
bool read(uint8_t bit);

/// Pulse an active-low reset line: low for @p lowMs, then high and wait @p settleMs.
void pulseResetLow(uint8_t bit, uint16_t lowMs, uint16_t settleMs);

}  // namespace IoExpander
