#include "storage.h"
#include <Preferences.h>
namespace asracs {
static uint32_t crc32(const uint8_t* data,size_t n) {
  uint32_t c=0xffffffffu;
  for (size_t i=0;i<n;++i) { c^=data[i]; for (int b=0;b<8;++b) c=(c>>1)^((c&1)?0xedb88320u:0); }
  return ~c;
}
struct SavedCalibration { uint32_t version; Calibration data; uint32_t crc; };
static_assert(sizeof(SavedCalibration)==28, "NVS record layout changed");
bool loadCalibration(Calibration& data) {
  Preferences p;
  if (!p.begin("asracs",true)) return false;
  SavedCalibration c{};
  bool ok=p.getBytesLength("cal")==sizeof(c) && p.getBytes("cal",&c,sizeof(c))==sizeof(c) &&
          c.version==1 && c.crc==crc32(reinterpret_cast<const uint8_t*>(&c),sizeof(c)-4);
  p.end();
  if (ok) data=c.data;
  return ok;
}
bool saveCalibration(const Calibration& data) {
  Preferences p;
  if (!p.begin("asracs",false)) return false;
  SavedCalibration c{1,data,0};
  c.crc=crc32(reinterpret_cast<const uint8_t*>(&c),sizeof(c)-4);
  bool ok=p.putBytes("cal",&c,sizeof(c))==sizeof(c);
  p.end();
  return ok;
}
// Servo calibration record, version 3 (0.9.0, SG90 positional servos): per
// servo the pulse that holds the model level, microseconds per degree and
// direction. Records from the MG90S 360 firmware (versions 1 and 2) describe
// continuous servos and are ignored, so the rig asks for a new calibration.
struct SavedServo {
  uint32_t version;
  float centerL, usPerDegL, centerR, usPerDegR;
  int8_t signL, signR;
  uint8_t haveL, haveR;
  uint32_t crc;
};
static_assert(sizeof(SavedServo)==28, "NVS servo record layout changed");
bool loadServoCalibration(ServoCalibration& data) {
  Preferences p;
  if (!p.begin("asracs",true)) return false;
  SavedServo c{};
  const bool ok=p.getBytesLength("srv")==sizeof(c) && p.getBytes("srv",&c,sizeof(c))==sizeof(c) &&
    c.version==3 && c.crc==crc32(reinterpret_cast<const uint8_t*>(&c),sizeof(c)-4);
  p.end();
  if (!ok) return false;
  data=ServoCalibration{};
  data.centerL=c.centerL; data.usPerDegL=c.usPerDegL; data.centerR=c.centerR; data.usPerDegR=c.usPerDegR;
  data.signL=c.signL; data.signR=c.signR;
  data.haveL=c.haveL==1; data.haveR=c.haveR==1;
  return true;   // ServoDrive::loadCalibration checks plausibility and completeness
}
bool saveServoCalibration(const ServoCalibration& data) {
  Preferences p;
  if (!p.begin("asracs",false)) return false;
  SavedServo c{3,data.centerL,data.usPerDegL,data.centerR,data.usPerDegR,
    data.signL,data.signR,uint8_t(data.haveL),uint8_t(data.haveR),0};
  c.crc=crc32(reinterpret_cast<const uint8_t*>(&c),sizeof(c)-4);
  bool ok=p.putBytes("srv",&c,sizeof(c))==sizeof(c);
  p.end();
  return ok;
}
}
