// ASCS provenance: complementary IMU fusion follows ASCS firmware/anti_stall/imu.cpp
// (propagated through Euler-angle kinematics). The flight model, envelope and
// advisory moved to the dashboard's Demo engine in 0.8; the servos are driven
// by servo_drive.cpp under the interlocks in asracs.ino.
#include "core.h"
#include <cmath>

namespace asracs {
static float clamp(float v, float lo, float hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
static bool goodSample(const Sample& s) {
  if (!s.valid || !std::isfinite(s.ax) || !std::isfinite(s.ay) || !std::isfinite(s.az) ||
      !std::isfinite(s.gx) || !std::isfinite(s.gy) || !std::isfinite(s.gz)) return false;
  float mag = std::sqrt(s.ax*s.ax+s.ay*s.ay+s.az*s.az);
  return mag > 0.3f && mag < 2.5f &&
    std::fabs(s.gx)<250 && std::fabs(s.gy)<250 && std::fabs(s.gz)<250;
}
bool Monitor::loadCalibration(const Calibration& c) {
  const float values[]={c.pitchLevel,c.rollLevel,c.gxBias,c.gyBias,c.gzBias};
  for (float value : values) if (!std::isfinite(value)) return false;
  // Level offsets are removed by angle subtraction, a small-angle mounting
  // correction. Larger offsets indicate a mis-mounted sensor and are refused.
  if (std::fabs(c.pitchLevel)>15 || std::fabs(c.rollLevel)>15 ||
      std::fabs(c.gxBias)>20 || std::fabs(c.gyBias)>20 || std::fabs(c.gzBias)>20) return false;
  calibration_=c;
  calibrated_=true;
  attitudeInitialized_=gravityLimited_=gravityExcursion_=false;
  return true;
}
bool Monitor::beginCalibration() {
  if (enabled_ || calibrating_) return false;
  calibrating_=true;
  calibrated_=false;
  attitudeInitialized_=gravityLimited_=gravityExcursion_=false;
  newCalibration_=false;
  calCount_=0;
  calSums_={};
  calLastMs_=0;
  calGxSq_=calGySq_=calGzSq_=0;
  calFail_="";
  calPitchMin_=calRollMin_=1000; calPitchMax_=calRollMax_=-1000;
  state_=KILLED;
  return true;
}
void Monitor::failCalibration(const char* reason) {
  calFail_=reason;
  calibrating_=false;
  calibrated_=false;
  ++errors_;
}
bool Monitor::takeCalibration(Calibration& c) {
  if (!newCalibration_) return false;
  c=calibration_;
  newCalibration_=false;
  return true;
}
void Monitor::tick(uint32_t ms, bool switchLow, const Sample& sample) {
  // Open/high is immediate. Closed/low must remain stable for 30 ms.
  if (!switchLow) {
    enabled_=false;
    lowPending_=false;
    sawOpen_=true;
  }
  else if (!enabled_) {
    if (!lowPending_) {
      lowPending_=true;
      lowSince_=ms;
    }
    else if (uint32_t(ms-lowSince_)>=SWITCH_DEBOUNCE_MS) enabled_=true;
  }
  float dt=0.01f;
  if (haveTick_) dt=clamp(uint32_t(ms-lastTickMs_)*0.001f,0.001f,0.05f);
  lastTickMs_=ms;
  haveTick_=true;
  bool good=goodSample(sample);
  bool wasValid=sensorValid_;
  if (good) {
    haveSample_=true;
    lastSampleMs_=ms;
  }
  sensorValid_=good && haveSample_ && uint32_t(ms-lastSampleMs_)<=100;
  gravityLimited_=false;
  if (calibrating_) {
    // One stationary sample per scheduler tick; no delay or blocking loop.
    // A resting MPU6050 can read several deg/s of gyro offset (the datasheet
    // allows +/-20), so the offset itself is not motion: it is averaged out as
    // the bias. Motion is a jump between consecutive samples, or a spread over
    // the whole window (checked below).
    const char* why=nullptr;
    if (switchLow) why="SWITCH_CLOSED";
    else if (!good) why="BAD_SAMPLE";
    else if (calCount_ && uint32_t(ms-calLastMs_)>100) why="SAMPLE_GAP";
    else if (std::fabs(sample.gx)>20 || std::fabs(sample.gy)>20 || std::fabs(sample.gz)>20) why="GYRO_OFFSET";
    else if (calCount_ && (std::fabs(sample.gx-prevGx_)>3 || std::fabs(sample.gy-prevGy_)>3 ||
                           std::fabs(sample.gz-prevGz_)>3)) why="MOTION";
    else if (std::fabs(std::sqrt(sample.ax*sample.ax+sample.ay*sample.ay+sample.az*sample.az)-1)>0.12f) why="GRAVITY";
    if (why) {
      failCalibration(why);
    } else {
      prevGx_=sample.gx; prevGy_=sample.gy; prevGz_=sample.gz;
      constexpr float rad=57.2957795f;
      float samplePitch=std::atan2(sample.ax,std::sqrt(sample.ay*sample.ay+sample.az*sample.az))*rad;
      float sampleRoll=std::atan2(sample.ay,sample.az)*rad;
      calSums_.pitchLevel += samplePitch;
      calSums_.rollLevel += sampleRoll;
      if (samplePitch<calPitchMin_) calPitchMin_=samplePitch;
      if (samplePitch>calPitchMax_) calPitchMax_=samplePitch;
      if (sampleRoll<calRollMin_) calRollMin_=sampleRoll;
      if (sampleRoll>calRollMax_) calRollMax_=sampleRoll;
      calSums_.gxBias += sample.gx;
      calSums_.gyBias += sample.gy;
      calSums_.gzBias += sample.gz;
      calGxSq_ += sample.gx*sample.gx;
      calGySq_ += sample.gy*sample.gy;
      calGzSq_ += sample.gz*sample.gz;
      calLastMs_=ms;
      if (++calCount_==200) {
        calibration_={calSums_.pitchLevel/200,calSums_.rollLevel/200,
          calSums_.gxBias/200,calSums_.gyBias/200,calSums_.gzBias/200};
        calibrating_=false;
        bool unstableGyro=(calGxSq_/200-calibration_.gxBias*calibration_.gxBias>0.25f) ||
                          (calGySq_/200-calibration_.gyBias*calibration_.gyBias>0.25f) ||
                          (calGzSq_/200-calibration_.gzBias*calibration_.gzBias>0.25f);
        if (calPitchMax_-calPitchMin_>2 || calRollMax_-calRollMin_>2) {
          failCalibration("TILT_MOVED");
        } else if (unstableGyro) {
          failCalibration("GYRO_NOISE");
        } else if (loadCalibration(calibration_)) {
          newCalibration_=true;
        } else {
          failCalibration("MOUNT_OVER_15");
        }
        pitch_=roll_=pitchRate_=rollRate_=0;
      }
    }
  } else if (calibrated_ && good) {
    constexpr float rad=57.2957795f;
    const float magnitude=std::sqrt(sample.ax*sample.ax+sample.ay*sample.ay+sample.az*sample.az);
    const bool gravityPlausible=std::fabs(magnitude-1.0f)<=0.25f;
    // Body rates (aircraft convention) from the X-forward, Y-left, Z-up sensor.
    const float p=sample.gx-calibration_.gxBias;
    const float q=-(sample.gy-calibration_.gyBias);
    const float r=-(sample.gz-calibration_.gzBias);
    rollRate_=p;
    pitchRate_=q;
    yawRate_=r;
    // Euler-angle kinematics: body rates are not Euler rates once banked.
    const float sinRoll=std::sin(roll_/rad), cosRoll=std::cos(roll_/rad);
    const float tanPitch=std::tan(clamp(pitch_,-85,85)/rad);
    const float pitchDot=q*cosRoll-r*sinRoll;
    const float rollDot=p+tanPitch*(q*sinRoll+r*cosRoll);
    if (gravityPlausible) {
      const float ap=std::atan2(sample.ax,std::sqrt(sample.ay*sample.ay+sample.az*sample.az))*rad-calibration_.pitchLevel;
      const float ar=std::atan2(sample.ay,sample.az)*rad-calibration_.rollLevel;
      if (!attitudeInitialized_) { pitch_=ap; roll_=ar; }
      else {
        // 0.98/0.02 at 100 Hz: about 0.5 s crossover time constant.
        pitch_=0.98f*(pitch_+pitchDot*dt)+0.02f*ap;
        roll_=0.98f*(roll_+rollDot*dt)+0.02f*ar;
      }
      attitudeInitialized_=true;
      gravityExcursion_=false;
    } else {
      if (!gravityExcursion_) { gravityExcursion_=true; gravitySinceMs_=ms; }
      // 25 scheduler periods at 100 Hz: short bench continuity only. A
      // single IMU cannot validate gyro drift during sustained acceleration.
      if (attitudeInitialized_ && uint32_t(ms-gravitySinceMs_)<=250) {
        pitch_+=pitchDot*dt;
        roll_+=rollDot*dt;
        gravityLimited_=true;
      } else {
        sensorValid_=false;
        attitudeInitialized_=false;
      }
    }
    if (sensorValid_ && (!std::isfinite(pitch_) || !std::isfinite(roll_) ||
        std::fabs(pitch_)>90 || std::fabs(roll_)>180)) {
      sensorValid_=false;
      attitudeInitialized_=false;
      pitch_=roll_=pitchRate_=rollRate_=yawRate_=0;
    }
  } else if (!good) {
    if (!haveSample_ || uint32_t(ms-lastSampleMs_)>250) {
      attitudeInitialized_=false;
      gravityExcursion_=false;
    }
  }
  if (!sensorValid_) gravityLimited_=false;
  if (!sensorValid_ && wasValid) ++errors_;
  if (!enabled_) state_=KILLED;
  else if (calibrating_) state_=CALIBRATING;
  else if (!calibrated_ || !sensorValid_) state_=SENSOR_FAULT;
  else state_=ACTIVE;
}
bool statusLedOn(State state,DriveState drive,uint32_t) {
  return state==ACTIVE && drive!=DRIVE_FAULT;
}
Sample mountSample(const Sample& in,uint8_t noseAxis,int8_t pitchSign,int8_t rollSign) {
  Sample s=in;
  if (noseAxis==1) {      // chip Y forward: rotate 90 degrees about Z
    s.ax=in.ay; s.ay=-in.ax; s.gx=in.gy; s.gy=-in.gx;
  }
  if (pitchSign<0) { s.ax=-s.ax; s.gy=-s.gy; }   // pitch: X tilt, rate about Y
  if (rollSign<0) { s.ay=-s.ay; s.gx=-s.gx; }    // roll: Y tilt, rate about X
  return s;
}
}
