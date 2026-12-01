#include "hal.h"
#include "config.h"
#include <Arduino.h>
namespace asracs {
// Servo pulses use the ESP32 core's LEDC PWM directly (core 3.x API), one
// fixed channel per servo, 50 Hz at 16 bits: 0.31 us per step. Until 0.9.0
// this went through the ESP32Servo library, which runs at 10 bits (19.5 us,
// about 1.4 degrees of SG90 travel per step, so slow ramps jerked) and whose
// setTimerWidth() on an attached servo frees the LEDC channel and leaves the
// pin with no PWM at all.
static bool attachedLeft=false, attachedRight=false;
void initSafePins() {
  pinMode(PIN_SERVO_LEFT,OUTPUT); pinMode(PIN_SERVO_RIGHT,OUTPUT); pinMode(PIN_STATUS_LED,OUTPUT);
  digitalWrite(PIN_SERVO_LEFT,LOW); digitalWrite(PIN_SERVO_RIGHT,LOW); digitalWrite(PIN_STATUS_LED,LOW);
  pinMode(PIN_SWITCH_SENSE,INPUT_PULLUP);
}
bool switchLow() { return digitalRead(PIN_SWITCH_SENSE)==LOW; }
void setStatusLed(bool on) { digitalWrite(PIN_STATUS_LED,on?HIGH:LOW); }
// Pulse width in LEDC counts: us * 2^bits / period, rounded.
static uint32_t pulseCounts(uint16_t us) {
  const uint32_t period=1000000UL/SERVO_FREQUENCY_HZ;
  return (uint32_t(us)*(1UL<<SERVO_TIMER_BITS)+period/2)/period;
}
// No signal: the servo goes limp. Once attached, a channel is never detached:
// in core 3.3.x, detaching the last channel on a timer pauses and
// deconfigures that timer, and a later attach does not resume it. The first
// re-attach after a calibration then drove the bench servos with a frozen,
// invalid signal and they thrashed (23 Nov 2026). Duty 0 instead gives a
// steady LOW line with no pulses; the pulse in progress still ends normally.
static void release(bool& attached,uint8_t pin) {
  if (attached && ledcWrite(pin,0)) return;
  if (attached) { ledcDetach(pin); attached=false; }   // write failed: drop to a plain pin
  pinMode(pin,OUTPUT);
  digitalWrite(pin,LOW);
}
void servoOff() {
  release(attachedLeft,PIN_SERVO_LEFT);
  release(attachedRight,PIN_SERVO_RIGHT);
}
void servoPulse(bool left,bool on,uint16_t us) {
  bool& attached=left ? attachedLeft : attachedRight;
  const uint8_t pin=left ? PIN_SERVO_LEFT : PIN_SERVO_RIGHT;
  if (on && us>=SERVO_MIN_US && us<=SERVO_MAX_US) {
    if (!attached)
      attached=ledcAttachChannel(pin,SERVO_FREQUENCY_HZ,SERVO_TIMER_BITS,
                                 left ? SERVO_CHANNEL_LEFT : SERVO_CHANNEL_RIGHT);
    if (attached && ledcWrite(pin,pulseCounts(us))) return;
  }
  release(attached,pin);
}
}
