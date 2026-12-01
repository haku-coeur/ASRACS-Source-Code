#pragma once
#include "servo_drive.h"
#include <cstdint>

namespace asracs {
enum State : uint8_t { KILLED=0, CALIBRATING=1, SENSOR_FAULT=2, ACTIVE=3 };
// D4 has no hardware debounce capacitor. Closing must be stable this long
// before the switch counts as armed; opening kills at once.
constexpr uint32_t SWITCH_DEBOUNCE_MS=30;
struct Sample {
  float ax=0, ay=0, az=0, gx=0, gy=0, gz=0; // g and degrees/s, sensor X fwd, Y left, Z up
  bool valid=false;
};
struct Calibration {
  float pitchLevel=0, rollLevel=0, gxBias=0, gyBias=0, gzBias=0;
};
// Switch, IMU and attitude monitor. Since firmware 0.8 the flight model runs
// in the dashboard's Demo engine; the controller measures the model's pitch,
// enforces the interlocks and positions the servos (servo_drive.h).
class Monitor {
 public:
  void tick(uint32_t ms, bool switchLow, const Sample& sample);
  bool beginCalibration(); // caller must enforce killed state
  bool takeCalibration(Calibration& value);
  bool loadCalibration(const Calibration& value);
  State state() const { return state_; }
  bool killed() const { return !enabled_; }
  // The switch has been seen open at least once since boot. Servos never move
  // on a switch that was already closed at power-up.
  bool armed() const { return sawOpen_; }
  bool sensorValid() const { return sensorValid_; }
  bool gravityLimited() const { return gravityLimited_; }
  bool calibrated() const { return calibrated_; }
  bool calibrating() const { return calibrating_; }
  // Why the last IMU calibration failed (e.g. GYRO_STEP), or "" if none yet.
  const char* calibrationFailure() const { return calFail_; }
  float pitch() const { return pitch_; }
  float roll() const { return roll_; }
  float pitchRate() const { return pitchRate_; } // body q, deg/s, nose up positive
  float rollRate() const { return rollRate_; }   // body p, deg/s, right wing down positive
  float yawRate() const { return yawRate_; }     // body r, deg/s, nose right positive
  uint32_t errors() const { return errors_; }
  void addError() { ++errors_; }
  void hostSeen(uint32_t ms) { lastHostMs_=ms; hostSeen_=true; }
  bool link(uint32_t ms) const { return hostSeen_ && uint32_t(ms-lastHostMs_) <= 1500; }
 private:
  void failCalibration(const char* reason);
  Calibration calibration_;
  State state_=KILLED;
  bool enabled_=false, lowPending_=false, sawOpen_=false, sensorValid_=false, calibrated_=false;
  bool calibrating_=false, newCalibration_=false, hostSeen_=false, haveTick_=false, haveSample_=false;
  bool attitudeInitialized_=false, gravityLimited_=false, gravityExcursion_=false;
  uint32_t gravitySinceMs_=0;
  uint32_t lowSince_=0, lastHostMs_=0, lastTickMs_=0, lastSampleMs_=0, calLastMs_=0;
  uint16_t calCount_=0;
  Calibration calSums_;
  float calGxSq_=0, calGySq_=0, calGzSq_=0;
  float prevGx_=0, prevGy_=0, prevGz_=0;
  const char* calFail_="";
  float calPitchMin_=1000, calPitchMax_=-1000, calRollMin_=1000, calRollMax_=-1000;
  float pitch_=0, roll_=0, pitchRate_=0, rollRate_=0, yawRate_=0;
  uint32_t errors_=0;
};
// Local annunciation for the B-E1 on-board LED (D2), so state is visible
// without the dashboard. Returns whether the LED is lit at time ms.
// D2: on while the rig is armed and healthy (switch closed, IMU ACTIVE, no
// servo or IMU fault); off when killed or faulted.
bool statusLedOn(State state, DriveState drive, uint32_t ms);
// Maps the chip axes to the body frame (X nose, Y left wing) for any mount:
// noseAxis 0 = chip X forward, 1 = chip Y forward; signs flip pitch / roll.
Sample mountSample(const Sample& s, uint8_t noseAxis, int8_t pitchSign, int8_t rollSign);
}
