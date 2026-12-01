// Adapted from ASCS firmware/anti_stall/imu.cpp for ESP32 GPIO21/22.
// Assumed mount: chip up, X toward nose, Y toward left wing. Verify signs on
// the assembled rig before relying on attitude. WHO_AM_I: 0x68 is a genuine
// MPU6050; clone boards sold as GY-521 often carry a compatible MPU6500 / 9250
// family chip (0x70, 0x71, 0x73, 0x98) with the same accel/gyro registers.
#include "imu.h"
#include "config.h"
#include "retry.h"
#include <Arduino.h>
#include <Wire.h>
#include <cstdint>
namespace asracs {
static bool ready=false;
static bool faultEvent=false;
static uint8_t addr=MPU_ADDRESS;   // 0x68 (AD0 low) or 0x69 (AD0 high)
static int16_t lastWho=-1;         // last WHO_AM_I read, -1 = no answer
static uint8_t lastAddr=0;
// Clone boards report many IDs (0x68, 0x70, 0x71, 0x73, 0x75, 0x98 ...), so any
// answer other than a floating bus (0x00 / 0xFF) is accepted. Whether the chip
// really is an MPU6050-compatible IMU is then judged by its data: samples must
// pass the acceleration-norm and range checks in core.cpp, or the IMU stays invalid.
static bool whoAccepted(uint8_t w) { return w!=0x00 && w!=0xFF; }
static uint8_t failures=0;
// A missing sensor is re-initialized at most every 100 ms: with the 50 ms
// Wire timeout, retrying every 10 ms tick would starve the loop.
static RetryGate reinit(100);
static bool writeReg(uint8_t reg,uint8_t value) {
  Wire.beginTransmission(addr);
  Wire.write(reg); Wire.write(value);
  return Wire.endTransmission(true)==0;
}
static bool readReg(uint8_t reg,uint8_t* buf,size_t n) {
  Wire.beginTransmission(addr); Wire.write(reg);
  if (Wire.endTransmission(true)!=0 || Wire.requestFrom(addr,static_cast<uint8_t>(n))!=n) return false;
  for (size_t i=0;i<n;++i) buf[i]=Wire.read();
  return true;
}
static int16_t raw16(const uint8_t* b) { return int16_t((uint16_t(b[0])<<8)|b[1]); }
// Frees a slave holding SDA low mid-byte: 16 SCL clocks, then a STOP.
// About 0.2 ms of bit-banging; no delay() and no loop on bus state.
static void recoverBus() {
  Wire.end();
  pinMode(PIN_IMU_SDA,INPUT_PULLUP);
  pinMode(PIN_IMU_SCL,OUTPUT_OPEN_DRAIN);
  digitalWrite(PIN_IMU_SCL,HIGH);
  for (int i=0;i<16;++i) {
    digitalWrite(PIN_IMU_SCL,LOW); delayMicroseconds(5);
    digitalWrite(PIN_IMU_SCL,HIGH); delayMicroseconds(5);
  }
  pinMode(PIN_IMU_SDA,OUTPUT_OPEN_DRAIN);
  digitalWrite(PIN_IMU_SDA,LOW); delayMicroseconds(5);
  digitalWrite(PIN_IMU_SDA,HIGH); delayMicroseconds(5);
  pinMode(PIN_IMU_SDA,INPUT_PULLUP);
  pinMode(PIN_IMU_SCL,INPUT_PULLUP);
}
bool initImu() {
  Wire.begin(PIN_IMU_SDA,PIN_IMU_SCL);
  Wire.setClock(IMU_I2C_HZ);
  Wire.setTimeOut(IMU_I2C_TIMEOUT_MS);
  ready=false;
  lastWho=-1;
  // AD0 is unconnected on some boards: try both addresses.
  for (const uint8_t candidate : {uint8_t(MPU_ADDRESS),uint8_t(MPU_ADDRESS+1)}) {
    addr=candidate;
    uint8_t who=0;
    if (!readReg(0x75,&who,1)) continue;
    lastWho=who; lastAddr=candidate;
    if (!whoAccepted(who)) continue;
    ready=writeReg(0x6b,0) && writeReg(0x1a,3) && writeReg(0x1b,0) && writeReg(0x1c,0);
    if (ready) break;
  }
  if (!ready) addr=MPU_ADDRESS;
  return ready;
}
int imuWhoAmI() { return lastWho; }
uint8_t imuAddress() { return lastAddr; }
bool takeImuFault() { const bool v=faultEvent; faultEvent=false; return v; }
static void readFailed() {
  ready=false;
  if (++failures<IMU_FAIL_LIMIT) return;
  // Five in a row: report the fault (the caller cuts the servos and latches
  // it), clear the bus and start the MPU6050 again at 100 kHz.
  failures=0;
  faultEvent=true;
  recoverBus();
  if (initImu()) reinit.succeeded();
}
Sample readImu() {
  Sample s;
  if (!ready) {
    if (!reinit.attempt(millis())) return s;
    if (!initImu()) { readFailed(); return s; }
    reinit.succeeded();
  }
  uint8_t b[14];
  if (!readReg(0x3b,b,sizeof(b))) { readFailed(); return s; }
  const int offsets[]={0,2,4,8,10,12};
  for (int i : offsets) {
    int16_t raw=raw16(b+i);
    if (raw==INT16_MIN || raw==INT16_MAX) return s;   // saturated: invalid, not a bus fault
  }
  failures=0;
  s.ax=raw16(b)/16384.0f; s.ay=raw16(b+2)/16384.0f; s.az=raw16(b+4)/16384.0f;
  s.gx=raw16(b+8)/131.0f; s.gy=raw16(b+10)/131.0f; s.gz=raw16(b+12)/131.0f;
  s.valid=true;
  return s;
}
}
