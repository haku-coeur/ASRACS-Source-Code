// Native tests for the SG90 180 pitch drive against a simulated rig: two
// mirrored positional servos with different level pulses and gains on one
// shaft, and an ideal IMU reading the shaft pitch. The plant is a test model,
// not hardware evidence; bench results belong in docs/TESTING.md.
#include "../asracs/servo_drive.h"
#include <cassert>
#include <cmath>
#include <cstdio>
#include <string>
using namespace asracs;

namespace {
bool near(float a,float b,float tolerance) { return std::fabs(a-b)<=tolerance; }
// Ramp speed check: 5 % plus one pulse step (0.09 deg) per 100 ms window.

// Each positional servo turns its horn toward the angle its pulse asks for, at
// about 600 deg/s (SG90: 0.1 s per 60 deg). Both horns sit on one shaft: with
// both powered the shaft lands between them and the difference is how hard
// they fight. An unpowered servo is limp and is turned by the shaft.
struct Rig {
  float pitch=0, rate=0;
  float center[2]={1520,1475};   // pulse that puts each horn at 0 deg pitch
  float usPerDeg[2]={11.0f,10.0f};
  int sign[2]={1,-1};            // mirrored mounting
  bool attached[2]={true,true};
  bool blocked=false;
  float horn[2]={0,0};
  float maxFight=0, maxJump=0;
  void step(const DriveOutputs& o,float dt) {
    const bool on[2]={o.left,o.right};
    const uint16_t us[2]={o.leftUs,o.rightUs};
    for (int k=0;k<2;++k) {
      if (!on[k]) { if (attached[k]) horn[k]=pitch; continue; }
      const float goal=sign[k]*(us[k]-center[k])/usPerDeg[k];
      const float step=600*dt;
      horn[k]+=std::fmax(-step,std::fmin(step,goal-horn[k]));
    }
    float sum=0; int n=0;
    for (int k=0;k<2;++k) if (on[k] && attached[k]) { sum+=horn[k]; ++n; }
    if (n==2) maxFight=std::fmax(maxFight,std::fabs(horn[0]-horn[1]));
    const float before=pitch;
    if (n && !blocked) pitch=sum/n;
    maxJump=std::fmax(maxJump,std::fabs(pitch-before));
    rate=(pitch-before)/dt;
    for (int k=0;k<2;++k) if (attached[k] && !(on[k])) horn[k]=pitch;
  }
  DriveInputs inputs(uint32_t ms) const {
    DriveInputs in;
    in.ms=ms; in.enabled=in.attitudeReady=in.armed=true;
    in.pitchDeg=pitch; in.pitchRateDps=rate; in.rollRateDps=0.2f; in.yawRateDps=0.1f;
    return in;
  }
};

// Run the drive and rig for duration ms; command a target every 50 ms when
// commanding is true. Returns the largest speed seen, measured over 100 ms
// windows: pulses are whole microseconds (about 0.09 deg), so tick-to-tick
// motion alternates between one and two steps around the ramp speed.
float run(ServoDrive& d,Rig& rig,uint32_t& ms,uint32_t duration,bool commanding,float target) {
  float maxRate=0;
  float history[10]; int filled=0;
  for (uint32_t t=0;t<duration;t+=10) {
    if (commanding && ms%50==0) d.setTarget(target,ms);
    const DriveOutputs o=d.tick(rig.inputs(ms));
    rig.step(o,0.01f);
    if (filled==10) maxRate=std::fmax(maxRate,std::fabs(rig.pitch-history[t/10%10])/0.1f);
    history[t/10%10]=rig.pitch;
    if (filled<10) ++filled;
    ms+=10;
  }
  return maxRate;
}

void calibrateOn(ServoDrive& d,Rig& rig,uint32_t& ms,CalMode mode,bool* rightPulsed=nullptr,bool* leftPulsed=nullptr) {
  d.tick(rig.inputs(ms));
  assert(d.beginCalibration(rig.inputs(ms),mode));
  for (int i=0;i<8000 && d.state()==DRIVE_CALIBRATING;++i) {
    ms+=10;
    const DriveOutputs o=d.tick(rig.inputs(ms));
    if (rightPulsed && o.right) *rightPulsed=true;
    if (leftPulsed && o.left) *leftPulsed=true;
    rig.step(o,0.01f);
  }
}
// Left only (right horn off), then right only (left horn off), then both on.
void calibrateSingly(ServoDrive& d,Rig& rig,uint32_t& ms) {
  rig.attached[0]=true; rig.attached[1]=false;
  calibrateOn(d,rig,ms,CAL_MODE_LEFT);
  rig.attached[0]=false; rig.attached[1]=true;
  calibrateOn(d,rig,ms,CAL_MODE_RIGHT);
  rig.attached[0]=rig.attached[1]=true;
}
}

void testSingleServoCalibration() {
  Rig rig; ServoDrive d; uint32_t ms=0;
  assert(d.speed()==drive::DEFAULT_SPEED_DPS && drive::DEFAULT_SPEED_DPS==15);
  // Left alone: the right servo never gets a pulse; half-calibrated stays off.
  rig.attached[1]=false;
  bool rightPulsed=false;
  calibrateOn(d,rig,ms,CAL_MODE_LEFT,&rightPulsed);
  ServoCalibration c=d.calibration();
  assert(d.fault()==FAULT_NONE && d.state()==DRIVE_OFF && !rightPulsed);
  assert(c.haveL && !c.haveR && !c.valid);
  assert(near(c.centerL,1520,3) && near(c.usPerDegL,11.0f,0.35f) && c.signL==1);
  assert(std::fabs(rig.pitch)<drive::CAL_VERIFY_TOL_DEG);        // returned to the start
  assert(rig.maxJump<2.5f);                                      // soft start: no snap
  ServoCalibration half;
  assert(d.takeCalibration(half) && half.haveL && !half.haveR && !d.takeCalibration(half));
  // Half a calibration moves nothing.
  rig.attached[1]=true;
  for (int i=0;i<100;++i) { d.setTarget(10,ms); const DriveOutputs o=d.tick(rig.inputs(ms)); assert(!o.left && !o.right); ms+=10; }
  // Right alone completes it, with the mirrored direction found, not assumed.
  rig.attached[0]=false;
  bool leftPulsed=false;
  calibrateOn(d,rig,ms,CAL_MODE_RIGHT,nullptr,&leftPulsed);
  c=d.calibration();
  assert(!leftPulsed && d.state()==DRIVE_READY && c.valid);
  assert(near(c.centerR,1475,3) && near(c.usPerDegR,10.0f,0.3f) && c.signR==-1);
  assert(near(c.centerL,1520,3));                                // left kept from its own run
  // Stored and reloaded.
  ServoDrive reloaded;
  assert(reloaded.loadCalibration(c) && reloaded.calibration().valid);
  ServoCalibration bad=c; bad.centerL=2200;
  assert(!reloaded.loadCalibration(bad));
  ServoCalibration nothing;
  assert(!reloaded.loadCalibration(nothing));
}

void testBothAndPairCalibration() {
  // Two well-matched servos can be calibrated together.
  Rig rig; rig.center[0]=1510; rig.center[1]=1490; rig.usPerDeg[0]=rig.usPerDeg[1]=10.5f;
  ServoDrive d; uint32_t ms=0;
  calibrateOn(d,rig,ms,CAL_MODE_BOTH);
  ServoCalibration c=d.calibration();
  assert(d.state()==DRIVE_READY && c.valid && c.signL==1 && c.signR==-1);
  assert(near(c.centerL,1510,6) && near(c.centerR,1490,6));
  // Pair check passes when both are right, and leaves the values alone.
  Rig mixed; ServoDrive e; uint32_t ms2=0;
  assert(!e.beginCalibration(mixed.inputs(ms2),CAL_MODE_PAIR));   // not calibrated yet
  calibrateSingly(e,mixed,ms2);
  const ServoCalibration before=e.calibration();
  calibrateOn(e,mixed,ms2,CAL_MODE_PAIR);
  assert(e.state()==DRIVE_READY && e.fault()==FAULT_NONE);
  assert(e.calibration().centerL==before.centerL && e.calibration().centerR==before.centerR);
  // A horn that slipped on its spline after calibration: the pair disagrees.
  mixed.center[1]+=60;
  calibrateOn(e,mixed,ms2,CAL_MODE_PAIR);
  assert(e.state()==DRIVE_FAULT && e.fault()==FAULT_AXIS);
}

void testFirstCalibrationDirectionUnknown() {
  // The first bench (23 Nov 2026): both servos turn opposite to the nominal
  // guess. Off level, attaching "at the current angle" with the wrong direction
  // snapped the model to the mirror angle (-10 -> +10) and the run aborted.
  Rig rig; rig.center[0]=1502.5f; rig.center[1]=1497.5f; rig.usPerDeg[0]=rig.usPerDeg[1]=13.8f;
  rig.sign[0]=-1; rig.sign[1]=1;
  ServoDrive d; uint32_t ms=0;
  rig.pitch=-10; rig.horn[0]=rig.horn[1]=-10;
  d.tick(rig.inputs(ms));
  assert(d.needsLevelStart(CAL_MODE_BOTH) && d.needsLevelStart(CAL_MODE_LEFT));
  assert(!d.beginCalibration(rig.inputs(ms),CAL_MODE_BOTH));          // refused off level
  // Within 3 deg it attaches at the level pulse: a small, bounded move.
  rig.pitch=-2.5f; rig.horn[0]=rig.horn[1]=-2.5f; rig.maxJump=0;
  calibrateOn(d,rig,ms,CAL_MODE_BOTH);
  const ServoCalibration c=d.calibration();
  assert(d.state()==DRIVE_READY && d.fault()==FAULT_NONE && c.valid);
  assert(c.signL==-1 && c.signR==1);
  assert(near(c.centerL,1502.5f,3) && near(c.centerR,1497.5f,3) && near(c.usPerDegL,13.8f,0.5f));
  assert(rig.maxJump<=drive::CAL_UNMEASURED_LEVEL_DEG+0.1f);
  assert(std::fabs(rig.pitch+2.5f)<drive::CAL_VERIFY_TOL_DEG);         // returned to the start
  // Once measured the direction is known: a rerun may start off level and
  // attaches at the current angle with no snap.
  assert(!d.needsLevelStart(CAL_MODE_BOTH));
  rig.pitch=-10; rig.horn[0]=rig.horn[1]=-10; rig.maxJump=0;
  calibrateOn(d,rig,ms,CAL_MODE_BOTH);
  assert(d.state()==DRIVE_READY && d.fault()==FAULT_NONE && d.calibration().signL==-1);
  assert(rig.maxJump<1.0f);
  // Second bench run: the horns sit 6.6 deg nose-down at 1500 us (an SG90 horn
  // fits only in ~17 deg spline steps). The level-pulse attach drops the model
  // to -6.6 deg and the +/-6 measurement swings about there; the travel guard
  // must count from the attach point, not from the +0.6 deg start (TRAVEL before).
  {
    Rig offset; offset.center[0]=1589; offset.center[1]=1411; offset.usPerDeg[0]=offset.usPerDeg[1]=13.5f;
    offset.pitch=0.6f; offset.horn[0]=offset.horn[1]=0.6f;
    ServoDrive f; uint32_t ms3=0;
    calibrateOn(f,offset,ms3,CAL_MODE_BOTH);
    const ServoCalibration& g=f.calibration();
    assert(f.state()==DRIVE_READY && f.fault()==FAULT_NONE && g.valid);
    assert(near(g.centerL,1589,4) && near(g.centerR,1411,4) && g.signL==1 && g.signR==-1);
    assert(std::fabs(offset.pitch-0.6f)<drive::CAL_VERIFY_TOL_DEG);    // back at the start
  }
  // Left measured, right not: a right-only run still needs level, left-only does not.
  ServoDrive e; ServoCalibration half=c; half.haveR=false; half.valid=false;
  assert(e.loadCalibration(half));
  assert(!e.needsLevelStart(CAL_MODE_LEFT) && e.needsLevelStart(CAL_MODE_RIGHT));
}

void testCalibrationRidesOutDropouts() {
  // A 300 ms IMU dropout mid-measurement (attach jolt, servo current on the
  // I2C wires) holds the commanded angle and the run completes.
  Rig rig; ServoDrive d; uint32_t ms=0;
  d.tick(rig.inputs(ms));
  assert(d.beginCalibration(rig.inputs(ms),CAL_MODE_BOTH));
  int dropTicks=0;
  for (int i=0;i<8000 && d.state()==DRIVE_CALIBRATING;++i) {
    ms+=10; DriveInputs in=rig.inputs(ms);
    if (d.calStep()==CAL_MEASURE_UP && dropTicks<30) { in.attitudeReady=false; ++dropTicks; }
    const DriveOutputs o=d.tick(in);
    if (!in.attitudeReady) assert(o.left && o.right);           // held, not released
    rig.step(o,0.01f);
  }
  assert(dropTicks==30 && d.state()==DRIVE_READY && d.fault()==FAULT_NONE && d.calibration().valid);
  // Longer than 500 ms: stopped with the reason, outputs off.
  Rig r2; ServoDrive e; ms=0;
  e.tick(r2.inputs(ms));
  assert(e.beginCalibration(r2.inputs(ms),CAL_MODE_BOTH));
  for (int i=0;i<8000 && e.state()==DRIVE_CALIBRATING;++i) {
    ms+=10; DriveInputs in=r2.inputs(ms);
    if (e.calStep()>=CAL_ATTACH) in.attitudeReady=false;
    r2.step(e.tick(in),0.01f);
  }
  assert(e.fault()==FAULT_INTERRUPTED && std::string(e.faultDetail())=="IMU_LOST");
  assert(!e.outputs().left && !e.outputs().right);
  // A model that keeps moving: waits up to 8 s for it to settle, then NOT_STILL.
  Rig r3; ServoDrive f; ms=0;
  f.tick(r3.inputs(ms));
  assert(f.beginCalibration(r3.inputs(ms),CAL_MODE_BOTH));
  const uint32_t started=ms;
  for (int i=0;i<2000 && f.state()==DRIVE_CALIBRATING;++i) { ms+=10; DriveInputs in=r3.inputs(ms); in.pitchRateDps=6; f.tick(in); }
  assert(f.fault()==FAULT_INTERRUPTED && std::string(f.faultDetail())=="NOT_STILL" && ms-started>=8000);
  f.stop();
  assert(std::string(f.faultDetail()).empty());
}

void testPositioningAndRamp() {
  Rig rig; ServoDrive d; uint32_t ms=0;
  calibrateSingly(d,rig,ms);
  assert(d.state()==DRIVE_READY);
  rig.maxFight=0;
  // Ramped at the 15 deg/s default; arrives and holds with the signal on.
  float maxRate=run(d,rig,ms,3000,true,20);
  assert(near(rig.pitch,20,0.6f) && d.state()==DRIVE_HOLDING);
  assert(maxRate<=15*1.05f+1);
  assert(rig.maxFight<1.0f);                    // calibrated servos agree: no fighting
  assert(d.outputs().left && d.outputs().right);
  // A slower ramp: 5 deg/s.
  assert(d.setSpeed(5));
  maxRate=run(d,rig,ms,7000,true,-10);
  assert(near(rig.pitch,-10,0.6f) && maxRate<=5*1.05f+1);
  // Speed range 1..60 deg/s.
  assert(!d.setSpeed(0.5f) && !d.setSpeed(61) && d.setSpeed(60) && d.speed()==60);
  maxRate=run(d,rig,ms,1000,true,10);
  assert(near(rig.pitch,10,0.6f) && maxRate<=60*1.05f+1);
  d.setSpeed(15);
  // Targets are clamped to the +/-30 degree limit.
  d.setTarget(45,ms); assert(d.target()==drive::PITCH_LIMIT_DEG);
  d.setTarget(NAN,ms); assert(d.target()==drive::PITCH_LIMIT_DEG);
  // No fresh target: signals off, servos limp.
  run(d,rig,ms,600,false,0);
  assert(d.state()==DRIVE_READY && !d.outputs().left && !d.outputs().right);
  // While limp the model is moved by hand; the next target starts from there
  // (soft start), so the servos do not snap back to the old angle first.
  rig.pitch=7; rig.horn[0]=rig.horn[1]=7;
  rig.maxJump=0;
  run(d,rig,ms,40,true,7);
  assert(rig.maxJump<0.8f && near(d.commandedAngle(),7,0.5f));
  run(d,rig,ms,2000,true,0);
  assert(near(rig.pitch,0,0.6f));
}

void testInterlocksAndFaults() {
  Rig rig; ServoDrive d; uint32_t ms=0;
  calibrateSingly(d,rig,ms);
  auto blockedBy=[&](void (*change)(DriveInputs&)) {
    for (int i=0;i<30;++i) { d.setTarget(10,ms); DriveInputs in=rig.inputs(ms); change(in);
      const DriveOutputs o=d.tick(in); assert(!o.left && !o.right); ms+=10; }
  };
  blockedBy([](DriveInputs& in) { in.enabled=false; });
  blockedBy([](DriveInputs& in) { in.attitudeReady=false; });
  blockedBy([](DriveInputs& in) { in.armed=false; });
  // Re-armed: target re-synced to the measured pitch, nothing moves until a new target.
  rig.pitch=4; rig.horn[0]=rig.horn[1]=4;
  DriveInputs off=rig.inputs(ms); off.enabled=false; d.tick(off); ms+=10;
  for (int i=0;i<30;++i) { const DriveOutputs o=d.tick(rig.inputs(ms)); assert(!o.left && !o.right); ms+=10; }
  assert(near(d.target(),4,0.01f));
  // IMU fault: latched, X cannot clear it, opening the switch does.
  DriveInputs bad=rig.inputs(ms); bad.imuFault=true;
  d.tick(bad); ms+=10;
  assert(d.state()==DRIVE_FAULT && d.fault()==FAULT_IMU);
  d.stop(); d.tick(bad); ms+=10; assert(d.fault()==FAULT_IMU);
  DriveInputs open=rig.inputs(ms); open.enabled=false; d.tick(open); ms+=10;
  assert(d.state()==DRIVE_OFF && d.fault()==FAULT_NONE);
  // No trip inside the 40 degree margin (a bounce past the 30 degree command limit),
  // and re-arming there clamps target() to +/-30 deg so D frames stay valid.
  rig.pitch=35; rig.horn[0]=rig.horn[1]=35;
  DriveInputs openHigh=rig.inputs(ms); openHigh.enabled=false; d.tick(openHigh); ms+=10;
  d.tick(rig.inputs(ms)); ms+=10;
  assert(d.fault()!=FAULT_LIMIT && near(d.target(),drive::PITCH_LIMIT_DEG,0.01f));
  // Trip beyond 40 degrees; stop() cannot clear it until back inside +/-40 deg.
  rig.pitch=40.5f;
  d.tick(rig.inputs(ms)); ms+=10;
  assert(d.fault()==FAULT_LIMIT && !d.outputs().left);
  d.stop(); assert(d.fault()==FAULT_LIMIT);
  rig.pitch=35; rig.horn[0]=rig.horn[1]=35;
  d.tick(rig.inputs(ms)); ms+=10; d.stop(); assert(d.fault()==FAULT_NONE);
  rig.pitch=20; rig.horn[0]=rig.horn[1]=20;
  d.tick(rig.inputs(ms)); ms+=10;
  // Active following bridges a brief (< 500 ms) IMU dropout by holding the
  // current angle instead of going limp, and releases after > 500 ms.
  run(d,rig,ms,1500,true,20);
  assert(d.state()==DRIVE_HOLDING && d.outputs().left && d.outputs().right);
  for (int i=0;i<30;++i) {
    if (ms%50==0) d.setTarget(20,ms);
    DriveInputs gap=rig.inputs(ms); gap.attitudeReady=false;
    const DriveOutputs o=d.tick(gap);
    assert(o.left && o.right && d.state()==DRIVE_HOLDING);
    rig.step(o,0.01f); ms+=10;
  }
  run(d,rig,ms,200,true,20);
  assert(d.state()==DRIVE_HOLDING && d.fault()==FAULT_NONE);
  for (int i=0;i<55;++i) {
    if (ms%50==0) d.setTarget(20,ms);
    DriveInputs gap=rig.inputs(ms); gap.attitudeReady=false;
    rig.step(d.tick(gap),0.01f); ms+=10;
  }
  assert(d.state()==DRIVE_OFF && !d.outputs().left && !d.outputs().right);
  // High-angle overshoot inside the 40 deg trip margin (38 deg at a 30 deg
  // command) stays within the 12 deg tracking tolerance during a pull-up hold.
  rig.pitch=30; rig.horn[0]=rig.horn[1]=30;
  run(d,rig,ms,500,true,30);
  rig.blocked=true; rig.pitch=38;
  run(d,rig,ms,3000,true,30);
  assert(d.fault()==FAULT_NONE && d.state()==DRIVE_HOLDING);
  rig.blocked=false;
  // A blocked shaft (> 12 deg off): the model does not follow, the drive lets go.
  rig.pitch=0; rig.horn[0]=rig.horn[1]=0; rig.blocked=true;
  uint32_t t=0;
  for (;t<8000 && d.state()!=DRIVE_FAULT;t+=50) run(d,rig,ms,50,true,15);
  assert(d.fault()==FAULT_STALL && !d.outputs().left && !d.outputs().right);
  rig.blocked=false;
  // Not calibrated: never a pulse. Calibration refused when not armed or tilted.
  ServoDrive fresh; uint32_t ms2=0; Rig idle;
  for (int i=0;i<200;++i) { fresh.setTarget(10,ms2); const DriveOutputs o=fresh.tick(idle.inputs(ms2)); assert(!o.left && !o.right); ms2+=10; }
  assert(fresh.state()==DRIVE_OFF);
  DriveInputs notArmed=idle.inputs(ms2); notArmed.armed=false;
  assert(!fresh.beginCalibration(notArmed));
  Rig tilted; tilted.pitch=19;
  assert(!fresh.beginCalibration(tilted.inputs(ms2)));
}

void testCalibrationFailsSafe() {
  // No servo turns the shaft (horn left off by mistake): NO_ROTATION, nothing saved.
  {
    Rig rig; rig.attached[0]=false; rig.attached[1]=false;
    ServoDrive d; uint32_t ms=0;
    calibrateOn(d,rig,ms,CAL_MODE_LEFT);
    assert(d.state()==DRIVE_FAULT && d.fault()==FAULT_NO_ROTATION && !d.calibration().haveL);
  }
  // A horn fitted far off-centre: the first pulse swings the model and the
  // travel guard (or the centre range check) stops it, nothing saved.
  {
    Rig rig; rig.attached[1]=false; rig.center[0]=1720;
    ServoDrive d; uint32_t ms=0;
    calibrateOn(d,rig,ms,CAL_MODE_LEFT);
    assert(d.state()==DRIVE_FAULT && (d.fault()==FAULT_TRAVEL || d.fault()==FAULT_NO_STOP));
    assert(!d.outputs().left && !d.calibration().haveL);
  }
  // Same-handed mounting is measured, not assumed mirrored.
  {
    Rig rig; rig.sign[1]=1;
    ServoDrive d; uint32_t ms=0;
    calibrateSingly(d,rig,ms);
    assert(d.calibration().valid && d.calibration().signL==1 && d.calibration().signR==1);
    run(d,rig,ms,2500,true,12);
    assert(near(rig.pitch,12,0.6f) && rig.maxFight<1.0f);
  }
  // The model moving when calibration starts: INTERRUPTED.
  {
    Rig rig; ServoDrive d; uint32_t ms=0;
    d.tick(rig.inputs(ms));
    assert(d.beginCalibration(rig.inputs(ms),CAL_MODE_BOTH));
    for (int i=0;i<1000 && d.state()==DRIVE_CALIBRATING;++i) {   // waits up to CAL_SETTLE_WAIT_MS
      ms+=10; DriveInputs in=rig.inputs(ms); in.pitchRateDps=10; d.tick(in);
    }
    assert(d.fault()==FAULT_INTERRUPTED && std::string(d.faultDetail())=="NOT_STILL");
  }
}

void testNoHostNoMotion() {
  // Ten minutes powered, calibrated and armed with no dashboard: no pulse.
  Rig rig; ServoDrive d; uint32_t ms=0;
  calibrateSingly(d,rig,ms);
  for (int i=0;i<60000;++i) {
    const DriveOutputs o=d.tick(rig.inputs(ms));
    assert(!o.left && !o.right);
    ms+=10;
  }
  assert(d.state()==DRIVE_READY);
}

void runServoTests() {
  testSingleServoCalibration();
  testBothAndPairCalibration();
  testFirstCalibrationDirectionUnknown();
  testCalibrationRidesOutDropouts();
  testPositioningAndRamp();
  testInterlocksAndFaults();
  testCalibrationFailsSafe();
  testNoHostNoMotion();
  std::puts("servo drive tests: 8 suites passed (single-servo calibration, both and pair calibration, first calibration with unknown direction, IMU dropout and settle wait, positioning and ramp, interlocks and faults, fail-safe calibration, no host no motion)");
}
