#include "servo_drive.h"
#include <cmath>

namespace asracs {
using namespace drive;
namespace {
float clampf(float v,float lo,float hi) { return v<lo?lo:v>hi?hi:v; }
float rawPulse(const ServoCalibration& c,bool left,float pitchDeg) {
  return left ? c.centerL+c.signL*c.usPerDegL*pitchDeg : c.centerR+c.signR*c.usPerDegR*pitchDeg;
}
bool plausibleServo(float center,float usPerDeg,int8_t sign) {
  return std::isfinite(center) && std::isfinite(usPerDeg) &&
    center>=CENTER_MIN_US && center<=CENTER_MAX_US &&
    usPerDeg>=US_PER_DEG_MIN && usPerDeg<=US_PER_DEG_MAX && (sign==1 || sign==-1);
}
// A stored record may hold one servo only (a LEFT or RIGHT run so far).
bool plausible(const ServoCalibration& c) {
  if (!c.haveL && !c.haveR) return false;
  if (c.haveL && !plausibleServo(c.centerL,c.usPerDegL,c.signL)) return false;
  if (c.haveR && !plausibleServo(c.centerR,c.usPerDegR,c.signR)) return false;
  return true;
}
}

bool servoCalibrationComplete(const ServoCalibration& c) {
  return c.haveL && c.haveR && plausibleServo(c.centerL,c.usPerDegL,c.signL) &&
    plausibleServo(c.centerR,c.usPerDegR,c.signR);
}
uint16_t servoPulseFor(const ServoCalibration& c,bool left,float pitchDeg) {
  return static_cast<uint16_t>(std::lround(clampf(rawPulse(c,left,pitchDeg),PULSE_MIN_US,PULSE_MAX_US)));
}

bool ServoDrive::loadCalibration(const ServoCalibration& value) {
  if (!plausible(value)) return false;
  cal_=value;
  cal_.valid=servoCalibrationComplete(cal_);
  return true;
}
bool ServoDrive::takeCalibration(ServoCalibration& value) {
  if (!newCal_) return false;
  value=cal_;
  newCal_=false;
  return true;
}
bool ServoDrive::beginCalibration(const DriveInputs& in,CalMode mode) {
  // Servo power only exists with the switch closed, so calibration needs it
  // closed (unlike IMU calibration). The model must start well inside the
  // limits so the travel guard cannot reach them.
  if (!in.enabled || !in.attitudeReady || !in.armed || state_==DRIVE_CALIBRATING ||
      !std::isfinite(in.pitchDeg) || mode>CAL_MODE_PAIR ||
      std::fabs(in.pitchDeg)>PITCH_LIMIT_DEG-CAL_TRAVEL_DEG) return false;
  if (mode==CAL_MODE_PAIR && !(cal_.haveL && cal_.haveR)) return false;
  const bool levelAttach=needsLevelStart(mode);
  if (levelAttach && std::fabs(in.pitchDeg)>CAL_UNMEASURED_LEVEL_DEG) return false;
  release();
  calLevelAttach_=levelAttach;
  attLost_=false;
  fault_=FAULT_NONE; detail_="";
  haveCommand_=false;
  mode_=mode;
  // Start from what is known (or the nominal SG90 mapping); a run only
  // changes the servos it measures.
  work_=cal_;
  work_.valid=false;
  state_=DRIVE_CALIBRATING;
  step_=CAL_SETTLE;
  calStart_=phaseStart_=in.ms;
  calStartPitch_=calTravelRef_=in.pitchDeg;
  calArrived_=false;
  return true;
}
void ServoDrive::setTarget(float pitchDeg,uint32_t ms) {
  if (!std::isfinite(pitchDeg)) return;
  const float t=clampf(pitchDeg,-PITCH_LIMIT_DEG,PITCH_LIMIT_DEG);
  if (std::fabs(t-target_)>0.01f) { arrived_=false; trackTiming_=false; }
  target_=t;
  commandMs_=ms;
  haveCommand_=true;
}
void ServoDrive::stop() {
  if (state_==DRIVE_CALIBRATING) step_=CAL_IDLE;
  release();
  haveCommand_=false;
  if (fault_==FAULT_LIMIT && std::fabs(lastPitch_)>PITCH_TRIP_DEG) return; // still beyond: keep it
  fault_=FAULT_NONE; detail_="";
  state_=DRIVE_OFF;
}
bool ServoDrive::setSpeed(float dps) {
  if (!std::isfinite(dps) || dps<SPEED_SETTING_MIN || dps>SPEED_SETTING_MAX) return false;
  speed_=dps;
  return true;
}
void ServoDrive::release() {
  engaged_=false;
  attLost_=false;
  arrived_=trackTiming_=false;
  out_={};
}
void ServoDrive::fail(DriveFault why,const char* detail) {
  fault_=why;
  detail_=detail;
  state_=DRIVE_FAULT;
  step_=CAL_IDLE;
  haveCommand_=false;
  release();
}
bool ServoDrive::ramp(float& value,float goal,float rate,float dt) {
  const float step=rate*dt;
  if (std::fabs(goal-value)<=step) { value=goal; return true; }
  value+=goal>value ? step : -step;
  return false;
}
void ServoDrive::emit(const ServoCalibration& c,float angle,uint8_t mask) {
  out_.left=(mask&1)!=0;
  out_.right=(mask&2)!=0;
  out_.leftUs=out_.left ? servoPulseFor(c,true,angle) : 0;
  out_.rightUs=out_.right ? servoPulseFor(c,false,angle) : 0;
}

DriveOutputs ServoDrive::tick(const DriveInputs& in) {
  const float dt=haveTick_ ? clampf(uint32_t(in.ms-lastMs_)*0.001f,0,0.1f) : 0.01f;
  lastMs_=in.ms;
  haveTick_=true;
  if (std::isfinite(in.pitchRateDps)) rate_=0.7f*rate_+0.3f*in.pitchRateDps;
  if (std::isfinite(in.pitchDeg)) lastPitch_=in.pitchDeg;
  out_={};
  // Re-armed: start from where the model is, with no target, so nothing snaps.
  if (in.enabled && !wasEnabled_) { target_=clampf(lastPitch_,-PITCH_LIMIT_DEG,PITCH_LIMIT_DEG); haveCommand_=false; release(); }
  wasEnabled_=in.enabled;
  // Interlocks come first and always win. Opening the switch is the reset.
  if (!in.enabled) {
    step_=CAL_IDLE;
    release();
    haveCommand_=false;
    fault_=FAULT_NONE; detail_="";
    state_=DRIVE_OFF;
    return out_;
  }
  if (in.imuFault) {
    if (state_!=DRIVE_FAULT || fault_!=FAULT_IMU) fail(FAULT_IMU);
    return out_;
  }
  if (!in.armed) {
    if (state_==DRIVE_CALIBRATING) fail(FAULT_INTERRUPTED,"NOT_ARMED");
    else if (state_!=DRIVE_FAULT) { release(); state_=DRIVE_OFF; }
    return out_;
  }
  if (!in.attitudeReady || !std::isfinite(in.pitchDeg)) {
    if (state_==DRIVE_CALIBRATING) {
      // Brief dropout: hold the commanded angle (no ramping, bounded pulses)
      // and resume; longer than CAL_IMU_GAP_MS stops the run.
      if (!attLost_) { attLost_=true; attLostMs_=in.ms; }
      if (uint32_t(in.ms-attLostMs_)>CAL_IMU_GAP_MS) { fail(FAULT_INTERRUPTED,"IMU_LOST"); return out_; }
      if (step_!=CAL_SETTLE) emit(work_,angle_,calMask());
      return out_;
    }
    if (engaged_ && cal_.valid && commandFresh(in.ms)) {
      // Same 0.5 s bridge while actively following: a single failed I2C read or
      // horn-jolt spike holds the current angle instead of dropping limp.
      if (!attLost_) { attLost_=true; attLostMs_=in.ms; }
      if (uint32_t(in.ms-attLostMs_)<=CAL_IMU_GAP_MS) {
        emit(cal_,angle_,3);
        state_=DRIVE_HOLDING;
        return out_;
      }
    }
    if (state_!=DRIVE_FAULT) { release(); state_=DRIVE_OFF; }
    return out_;
  }
  if (attLost_) {
    attLost_=false;
    calArrived_=false;
    if (arrived_) arrivedMs_=in.ms;
    trackTiming_=false;
  }
  if (std::fabs(in.pitchDeg)>PITCH_TRIP_DEG) {
    if (state_!=DRIVE_FAULT || fault_!=FAULT_LIMIT) fail(FAULT_LIMIT);
    return out_;
  }
  if (state_==DRIVE_FAULT) return out_;
  if (state_==DRIVE_CALIBRATING) { calibrationTick(in,dt); return out_; }
  if (!cal_.valid) { release(); state_=DRIVE_OFF; return out_; }
  if (!commandFresh(in.ms)) { release(); state_=DRIVE_READY; return out_; }
  // Soft start: the first commanded angle is where the model already is.
  if (!engaged_) {
    angle_=clampf(in.pitchDeg,-PITCH_LIMIT_DEG,PITCH_LIMIT_DEG);
    engaged_=true;
    arrived_=trackTiming_=false;
  }
  // Ramp: this is what sets the rotation speed of the positional servos.
  const bool there=ramp(angle_,target_,speed_,dt);
  if (there && !arrived_) { arrived_=true; arrivedMs_=in.ms; trackTiming_=false; }
  if (!there) arrived_=false;
  // The model must follow: once settled at the target, the measured pitch has
  // to stay within TRACK_TOL_DEG of the commanded angle.
  if (arrived_ && uint32_t(in.ms-arrivedMs_)>=TRACK_SETTLE_MS) {
    if (std::fabs(in.pitchDeg-angle_)>TRACK_TOL_DEG) {
      if (!trackTiming_) { trackTiming_=true; offSince_=in.ms; }
      else if (uint32_t(in.ms-offSince_)>=TRACK_MS) { fail(FAULT_STALL); return out_; }
    } else trackTiming_=false;
  }
  emit(cal_,angle_,3);
  state_=there ? DRIVE_HOLDING : DRIVE_MOVING;
  return out_;
}

// At the calibration goal: wait for the servo and model to settle, then
// average the measured pitch. True once the average is ready.
bool ServoDrive::settledMeasure(const DriveInputs& in,float& pitch) {
  if (!calArrived_) { calArrived_=true; calArrivedMs_=in.ms; measureSum_=0; measureCount_=0; }
  const uint32_t t=uint32_t(in.ms-calArrivedMs_);
  if (t<CAL_SETTLE_MS) return false;
  measureSum_+=in.pitchDeg; ++measureCount_;
  if (t<CAL_SETTLE_MS+CAL_MEASURE_MS) return false;
  pitch=measureSum_/measureCount_;
  calArrived_=false;
  return true;
}

// Positional-servo calibration. With the servo(s) under test driven by the
// current (or nominal) mapping, the model is ramped to start+6 and start-6
// degrees of commanded angle and the IMU measures where it really went. That
// gives, for each servo, the pulse per degree, the direction, and the pulse
// that holds the model level. The model then returns to where it started.
void ServoDrive::calibrationTick(const DriveInputs& in,float dt) {
  if (uint32_t(in.ms-calStart_)>CAL_TIMEOUT_MS) { fail(FAULT_TIMEOUT); return; }
  if (std::fabs(in.pitchDeg-calTravelRef_)>CAL_TRAVEL_DEG ||
      std::fabs(in.pitchDeg)>PITCH_LIMIT_DEG) { fail(FAULT_TRAVEL); return; }
  const uint8_t mask=calMask();
  switch (step_) {
    case CAL_SETTLE:
      // Signals off; the model must be still before the servos are attached.
      if (uint32_t(in.ms-phaseStart_)<500) return;
      if (std::fabs(rate_)>CAL_STILL_DPS) {
        if (uint32_t(in.ms-phaseStart_)>CAL_SETTLE_WAIT_MS) fail(FAULT_INTERRUPTED,"NOT_STILL");
        return;
      }
      // Soft start: command the angle the model is already at. That needs each
      // servo's direction; a servo never measured gets its level pulse instead
      // (the one pulse whose meaning does not depend on direction), and the
      // run only starts within CAL_UNMEASURED_LEVEL_DEG of level.
      angle_=calLevelAttach_ ? 0 : in.pitchDeg;
      step_=CAL_ATTACH; phaseStart_=in.ms;
      emit(work_,angle_,mask);
      return;
    case CAL_ATTACH:
      emit(work_,angle_,mask);
      if (uint32_t(in.ms-phaseStart_)<CAL_ATTACH_MS) return;
      // The measurement swings +/-CAL_STEP_DEG about where the attach left the
      // model, so guard travel from there. At the level pulse that can be
      // several degrees from the start: an SG90 horn only fits in ~17 degree
      // spline steps (the bench rig sat at -8 deg at 1500 us).
      calTravelRef_=in.pitchDeg;
      calGoal_=angle_+CAL_STEP_DEG; aUp_=calGoal_;
      step_=CAL_MEASURE_UP; calArrived_=false;
      return;
    case CAL_MEASURE_UP:
    case CAL_MEASURE_DOWN: {
      const bool up=step_==CAL_MEASURE_UP;
      const bool there=ramp(angle_,calGoal_,CAL_SPEED_DPS,dt);
      emit(work_,angle_,mask);
      float pitch=0;
      if (!there || !settledMeasure(in,pitch)) return;
      if (up) {
        pitchUp_=pitch;
        calGoal_=angle_-2*CAL_STEP_DEG; aDown_=calGoal_;
        step_=CAL_MEASURE_DOWN;
        return;
      }
      pitchDown_=pitch;
      const float k=(pitchUp_-pitchDown_)/(aUp_-aDown_);   // measured per commanded degree
      if (mode_==CAL_MODE_PAIR) {
        // Both servos already calibrated: the model must be where commanded.
        if (std::fabs(pitchUp_-aUp_)>CAL_VERIFY_TOL_DEG ||
            std::fabs(pitchDown_-aDown_)>CAL_VERIFY_TOL_DEG) { fail(FAULT_AXIS); return; }
      } else {
        if (std::fabs(k)<CAL_MIN_RESPONSE) { fail(FAULT_NO_ROTATION); return; }
        if (std::fabs(k)>CAL_MAX_RESPONSE) { fail(FAULT_AXIS); return; }
        for (int side=0;side<2;++side) {
          const bool left=side==0;
          if (!(mask&(left?1:2))) continue;
          const float pU=rawPulse(work_,left,aUp_), pD=rawPulse(work_,left,aDown_);
          const float perDeg=(pU-pD)/(pitchUp_-pitchDown_);       // us per measured degree
          const float center=pU+(0-pitchUp_)*(pD-pU)/(pitchDown_-pitchUp_);
          const float gain=std::fabs(perDeg);
          const int8_t sign=perDeg>0 ? 1 : -1;
          if (gain<US_PER_DEG_MIN || gain>US_PER_DEG_MAX) { fail(FAULT_AXIS); return; }
          if (center<CENTER_MIN_US || center>CENTER_MAX_US) { fail(FAULT_NO_STOP); return; }
          if (left) { work_.centerL=center; work_.usPerDegL=gain; work_.signL=sign; work_.haveL=true; }
          else { work_.centerR=center; work_.usPerDegR=gain; work_.signR=sign; work_.haveR=true; }
        }
      }
      // With the new mapping, commanded angle equals measured pitch, so
      // continue from the measured pitch: no jump.
      angle_=clampf(in.pitchDeg,-PITCH_LIMIT_DEG,PITCH_LIMIT_DEG);
      step_=CAL_RETURN; phaseStart_=in.ms; calArrived_=false;
      emit(work_,angle_,mask);
      return;
    }
    case CAL_RETURN: {
      const bool there=ramp(angle_,calStartPitch_,CAL_SPEED_DPS,dt);
      emit(work_,angle_,mask);
      if (uint32_t(in.ms-phaseStart_)>CAL_RETURN_MS) { fail(FAULT_STALL); return; }
      float pitch=0;
      if (!there || !settledMeasure(in,pitch)) return;
      if (std::fabs(pitch-calStartPitch_)>CAL_VERIFY_TOL_DEG) { fail(FAULT_STALL); return; }
      cal_=work_;
      cal_.valid=servoCalibrationComplete(cal_);
      newCal_=true;
      step_=CAL_IDLE;
      release();
      state_=cal_.valid ? DRIVE_READY : DRIVE_OFF;
      return;
    }
    case CAL_IDLE:
      state_=cal_.valid ? DRIVE_READY : DRIVE_OFF;
      return;
  }
}
}
