#pragma once
#include <cstdint>
namespace asracs {
// First thing in setup(): D27, D13 and D2 OUTPUT LOW, D4 INPUT_PULLUP.
void initSafePins();
bool switchLow();
void setStatusLed(bool on);
// Servo signal outputs. on=false removes the PWM signal and holds the pin LOW,
// which stops a continuous servo dead. This is the only function in the
// firmware that generates a servo pulse (checked by tests/single-sketch).
void servoPulse(bool left,bool on,uint16_t us);
// Both servos: detach, then hold D27 and D13 LOW. Never produces a pulse.
void servoOff();
}
