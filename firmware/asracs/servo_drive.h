#pragma once
#include <cstdint>

namespace asracs {
// Pitch positioning for the two mirrored SG90 180-degree positional servos on
// the common pitch shaft. A positional servo's pulse sets an ANGLE; it moves
// there at its own fixed internal speed (about 0.1 s per 60 deg). To control
// the rotation speed, this drive ramps the commanded angle toward the target
// at the speed setting (1..60 deg/s, 15 at boot), so the servos follow a slow,
// smooth path instead of jumping.
//
// Each servo has its own calibration: the pulse that holds the model level
// (center), its microseconds per degree and its direction. Both are driven to
// the same pitch, so with correct calibrations they agree and do not fight.
// The MPU6050 checks the result: if the model does not follow the commanded
// angle, the outputs are removed (FAULT_STALL).
//
// Soft start: whenever the signal comes on, the first commanded angle is the
// measured pitch, so a servo is told to hold where it already is and does not
// snap. With no fresh target (dashboard gone) the signals are removed and the
// servos go limp. Portable C++: no Arduino calls, tested natively.
namespace drive {
constexpr float DEFAULT_SPEED_DPS=15;        // ramp speed at boot
constexpr float SPEED_SETTING_MIN=1, SPEED_SETTING_MAX=60;
constexpr float PITCH_LIMIT_DEG=30;          // plan B: "Pitch limit, set in firmware: +/-30"
// Beyond this all outputs stop and latch. 40 deg (was 32): the model bounced past 32 deg at the
// +/-30 deg command limit and tripped (1 Dec 2026). Targets stay clamped to +/-30 deg.
constexpr float PITCH_TRIP_DEG=40;
constexpr uint32_t COMMAND_TIMEOUT_MS=500;   // signals off if the dashboard target goes stale
// Tracking check: once the ramp has arrived and settled, the measured pitch
// must stay within this of the commanded angle. 12 deg (was 6) accommodates
// the 10 deg overshoot margin up to PITCH_TRIP_DEG and linkage nonlinearity at
// +/-30 deg during sustained pull-ups while still catching a blocked shaft.
constexpr float TRACK_TOL_DEG=12;
constexpr uint32_t TRACK_SETTLE_MS=800, TRACK_MS=1500;
// SG90 nominal mapping (about 500..2400 us over 180 deg) until calibrated.
constexpr float NOMINAL_US_PER_DEG=10.5f;
constexpr uint16_t PULSE_MIN_US=500, PULSE_MAX_US=2500, PULSE_CENTER_US=1500;
constexpr float CENTER_MIN_US=1000, CENTER_MAX_US=2000;     // level pulse must be in here
constexpr float US_PER_DEG_MIN=5, US_PER_DEG_MAX=20;
// Calibration
constexpr float CAL_SPEED_DPS=8;             // ramp speed during calibration
constexpr float CAL_STEP_DEG=6;              // measure at start +/- this
constexpr float CAL_TRAVEL_DEG=12;           // abort if the model moves further from the start
constexpr float CAL_STILL_DPS=3;
// A servo that has never been measured has an unknown direction, so the only
// pulse that is safe to attach with is its level pulse. The model must start
// this close to level so that first attach moves it at most this far (an
// off-level attach with the direction guessed wrong snapped the model twice the
// distance the other way on the first bench, 23 Nov 2026).
constexpr float CAL_UNMEASURED_LEVEL_DEG=3;
constexpr float CAL_MIN_RESPONSE=0.3f;       // measured / commanded motion below this: not moving
constexpr float CAL_MAX_RESPONSE=3.0f;
constexpr float CAL_VERIFY_TOL_DEG=2.5f;     // pair check and return check
constexpr uint32_t CAL_ATTACH_MS=500, CAL_SETTLE_MS=700, CAL_MEASURE_MS=300;
constexpr uint32_t CAL_RETURN_MS=8000, CAL_TIMEOUT_MS=60000;
// The model must be still (CAL_STILL_DPS) before the servos attach; it may
// take this long to stop swinging after the switch closes or a flight stops.
constexpr uint32_t CAL_SETTLE_WAIT_MS=8000;
// A first attach snaps the model to the horns' level-pulse angle (8 deg at
// ~160 deg/s on the bench). A short IMU dropout from that jolt, or from servo
// current on the I2C wires, holds the run instead of failing it.
constexpr uint32_t CAL_IMU_GAP_MS=500;
}

enum DriveState : uint8_t {
  DRIVE_OFF=0,          // interlocks not met or servos not calibrated: no signal (limp)
  DRIVE_READY=1,        // calibrated and allowed, waiting for a fresh target: limp
  DRIVE_MOVING=2,       // ramping toward the target
  DRIVE_HOLDING=3,      // at the target, signal held
  DRIVE_CALIBRATING=4,
  DRIVE_FAULT=5         // latched; cleared by X or by opening the switch
};
enum DriveFault : uint8_t {
  FAULT_NONE=0,
  FAULT_TRAVEL=1,       // calibration: the model moved more than 12 deg from its start
  FAULT_STALL=2,        // the model did not follow the commanded angle (blocked, slipping horn)
  FAULT_NO_ROTATION=3,  // calibration: the shaft did not move with the servo(s)
  FAULT_AXIS=4,         // calibration: implausible response, or the two servos disagree
  FAULT_NO_STOP=5,      // calibration: level pulse outside 1000..2000 us (horn mounted off-centre)
  FAULT_INTERRUPTED=6,  // switch, IMU or stop during calibration, or model not still
  FAULT_LIMIT=7,        // pitch beyond +/-40 deg (PITCH_TRIP_DEG)
  FAULT_TIMEOUT=8,      // calibration took longer than 60 s
  FAULT_IMU=9           // five MPU6050 reads failed in a row; cleared by opening the switch
};
enum CalStep : uint8_t {
  CAL_IDLE=0, CAL_SETTLE=1, CAL_ATTACH=2, CAL_MEASURE_UP=3, CAL_MEASURE_DOWN=4, CAL_RETURN=5
};
// What a calibration run covers (BENCH_CAL_UNCOUPLED,id,mode).
//  BOTH   both servos on the shaft, calibrated together (assumes they match).
//  LEFT   left servo alone, right servo's horn off the dowel.
//  RIGHT  the same for the right servo.
//  PAIR   both horns on, both calibrated: checks that they agree (no change).
enum CalMode : uint8_t { CAL_MODE_BOTH=0, CAL_MODE_LEFT=1, CAL_MODE_RIGHT=2, CAL_MODE_PAIR=3 };

// sign +1: a higher pulse raises the nose. Mirrored servos normally have
// opposite signs.
struct ServoCalibration {
  float centerL=drive::PULSE_CENTER_US, centerR=drive::PULSE_CENTER_US;   // pulse at level
  float usPerDegL=drive::NOMINAL_US_PER_DEG, usPerDegR=drive::NOMINAL_US_PER_DEG;
  int8_t signL=1, signR=-1;
  bool haveL=false, haveR=false;      // that servo has been measured
  bool valid=false;                   // both measured: the rig may move
};
// True when both servos are measured with plausible values.
bool servoCalibrationComplete(const ServoCalibration& c);
// Pulse for one servo to put the shaft at pitchDeg.
uint16_t servoPulseFor(const ServoCalibration& c, bool left, float pitchDeg);

struct DriveInputs {
  uint32_t ms=0;
  bool enabled=false;        // physical switch closed and debounced
  bool attitudeReady=false;  // monitor ACTIVE: IMU calibrated and valid
  bool armed=false;          // switch opened at least once since boot
  bool imuFault=false;       // latched I2C fault (5 failed reads) until the switch opens
  float pitchDeg=0, pitchRateDps=0, rollRateDps=0, yawRateDps=0;
};
struct DriveOutputs {
  bool left=false, right=false;
  uint16_t leftUs=0, rightUs=0;
};

class ServoDrive {
 public:
  bool loadCalibration(const ServoCalibration& value);
  bool takeCalibration(ServoCalibration& value);   // once, after a successful run
  const ServoCalibration& calibration() const { return cal_; }
  // Starts a calibration run; false if the interlocks are not met, a run is
  // in progress, or PAIR is asked for before both servos are measured.
  bool beginCalibration(const DriveInputs& in,CalMode mode=CAL_MODE_BOTH);
  // True when a servo this mode drives has never been measured: the run then
  // attaches at the level pulse and needs the model within
  // CAL_UNMEASURED_LEVEL_DEG of level to start.
  bool needsLevelStart(CalMode mode) const {
    const uint8_t mask=maskFor(mode);
    return ((mask&1) && !cal_.haveL) || ((mask&2) && !cal_.haveR);
  }
  // Target pitch from the dashboard; clamped to +/-PITCH_LIMIT_DEG. Each call
  // also refreshes command freshness.
  void setTarget(float pitchDeg, uint32_t ms);
  // Stop now: cancels motion and calibration, clears a fault (except a pitch
  // limit trip while still beyond the limit). Motion needs a new target.
  void stop();
  bool setSpeed(float dps);
  DriveOutputs tick(const DriveInputs& in);

  DriveState state() const { return state_; }
  DriveFault fault() const { return fault_; }
  // Why an INTERRUPTED fault happened ("NOT_STILL", "IMU_LOST", "NOT_ARMED"),
  // or "" for other faults; reported to the dashboard as N,servo,DETAIL.
  const char* faultDetail() const { return detail_; }
  CalStep calStep() const { return step_; }
  CalMode calMode() const { return mode_; }
  float target() const { return target_; }
  float speed() const { return speed_; }
  float commandedAngle() const { return angle_; }   // the ramped angle being output
  bool commandFresh(uint32_t ms) const {
    return haveCommand_ && uint32_t(ms-commandMs_)<=drive::COMMAND_TIMEOUT_MS;
  }
  const DriveOutputs& outputs() const { return out_; }
 private:
  void fail(DriveFault why,const char* detail="");
  void release();
  // Moves value toward goal by at most rate*dt; true once it is there.
  static bool ramp(float& value,float goal,float rate,float dt);
  void emit(const ServoCalibration& c,float angle,uint8_t mask);
  void calibrationTick(const DriveInputs& in,float dt);
  static uint8_t maskFor(CalMode mode) {
    return mode==CAL_MODE_LEFT ? 1 : mode==CAL_MODE_RIGHT ? 2 : 3;
  }
  uint8_t calMask() const { return maskFor(mode_); }
  bool settledMeasure(const DriveInputs& in,float& pitch);

  ServoCalibration cal_, work_;
  DriveState state_=DRIVE_OFF;
  DriveFault fault_=FAULT_NONE;
  CalStep step_=CAL_IDLE;
  CalMode mode_=CAL_MODE_BOTH;
  DriveOutputs out_;
  float speed_=drive::DEFAULT_SPEED_DPS;
  float target_=0, angle_=0, lastPitch_=0, rate_=0;
  bool engaged_=false;       // signal on, angle_ valid
  bool haveCommand_=false, haveTick_=false, newCal_=false, wasEnabled_=false;
  uint32_t commandMs_=0, lastMs_=0, arrivedMs_=0, offSince_=0;
  bool arrived_=false, trackTiming_=false;
  // calibration state
  uint32_t calStart_=0, phaseStart_=0;
  float calStartPitch_=0, calGoal_=0, aUp_=0, aDown_=0, pitchUp_=0, pitchDown_=0;
  bool calArrived_=false;
  bool calLevelAttach_=false;   // this run attaches at the level pulse (servo not yet measured)
  float calTravelRef_=0;        // travel guard reference: the start, then where the attach left the model
  const char* detail_="";
  bool attLost_=false;          // IMU attitude lost during a calibration run
  uint32_t attLostMs_=0;
  uint32_t calArrivedMs_=0;
  float measureSum_=0;
  uint16_t measureCount_=0;
};
}
