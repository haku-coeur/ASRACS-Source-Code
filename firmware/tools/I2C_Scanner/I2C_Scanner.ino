// ASRACS diagnostic: stand-alone I2C scanner for the MPU6050 on GPIO21/22.
// No ASRACS code. Upload, open Serial Monitor at 115200 baud. Every 2 s it
// prints the idle level of SDA/SCL and every address that answers.
// Re-upload ASRACS_ESP32.ino afterwards.
#include <Arduino.h>
#include <Wire.h>

const int SDA_PIN = 21, SCL_PIN = 22;

void setup() {
  // Servo pins safe and quiet.
  pinMode(27, OUTPUT); digitalWrite(27, LOW);
  pinMode(13, OUTPUT); digitalWrite(13, LOW);
  Serial.begin(115200);
  delay(500);
  Serial.println("ASRACS I2C scanner");
}

void loop() {
  // 1. Idle line levels with only the board's pull-ups (internal ones off).
  Wire.end();
  pinMode(SDA_PIN, INPUT); pinMode(SCL_PIN, INPUT);
  delay(5);
  int sdaNoPull = digitalRead(SDA_PIN), sclNoPull = digitalRead(SCL_PIN);
  pinMode(SDA_PIN, INPUT_PULLUP); pinMode(SCL_PIN, INPUT_PULLUP);
  delay(5);
  int sdaPull = digitalRead(SDA_PIN), sclPull = digitalRead(SCL_PIN);
  Serial.printf("lines: SDA=%s SCL=%s (external pull-ups) | SDA=%s SCL=%s (with ESP32 pull-ups)\n",
    sdaNoPull ? "HIGH" : "LOW", sclNoPull ? "HIGH" : "LOW",
    sdaPull ? "HIGH" : "LOW", sclPull ? "HIGH" : "LOW");

  // 2. Scan every address.
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);
  Wire.setTimeOut(50);
  int found = 0;
  for (uint8_t a = 1; a < 127; ++a) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission(true) == 0) {
      ++found;
      Serial.printf("  device at 0x%02X", a);
      // WHO_AM_I (register 0x75) for MPU-family chips.
      Wire.beginTransmission(a); Wire.write(0x75);
      if (Wire.endTransmission(true) == 0 && Wire.requestFrom(a, (uint8_t)1) == 1)
        Serial.printf("  WHO_AM_I=0x%02X", Wire.read());
      Serial.println();
    }
  }
  if (!found) Serial.println("  no I2C device answered");
  Serial.println("---");
  delay(2000);
}
