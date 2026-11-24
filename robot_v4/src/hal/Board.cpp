#include "Board.h"

#include <Arduino.h>
#include <Wire.h>

#include "../core/DebugLog.h"
#include "IoExpander.h"

namespace Board {

void begin() {
  // Keep the board powered when it is running from a battery. On USB power
  // this line does nothing.
  pinMode(kPowerHold, OUTPUT);
  digitalWrite(kPowerHold, HIGH);
  pinMode(kPowerButton, INPUT);

  Wire.begin(kI2cSda, kI2cScl, kI2cHz);
  Wire1.begin(kTouchSda, kTouchScl, kTouchI2cHz);

  IoExpander::begin();
  LOG_INFO("board ready (psram %u KB free)", (unsigned)(ESP.getFreePsram() / 1024));
}

void powerOff() {
  digitalWrite(kPowerHold, LOW);
}

bool powerButtonPressed() { return digitalRead(kPowerButton) == LOW; }

}  // namespace Board
