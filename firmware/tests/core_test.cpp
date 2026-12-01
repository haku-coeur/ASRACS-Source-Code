#include "../asracs/core.h"
#include "../asracs/protocol.h"
#include "../asracs/flight_log.h"
#include "../asracs/retry.h"
#include <cassert>
#include <string>
#include <cmath>
#include <cstring>
#include <limits>
#include <cstdio>
using namespace asracs;

void runServoTests();   // servo_test.cpp

static Sample level() { return Sample{0,0,1,0,0,0,true}; }
static bool approx(float a,float b,float tolerance) { return std::fabs(a-b)<=tolerance; }
static Sample tilt(float pitchDeg,float rollDeg) {
  const float r=0.0174532925f;
  Sample s=level();
  s.ax=std::sin(pitchDeg*r);
  s.ay=std::sin(rollDeg*r)*std::cos(pitchDeg*r);
  s.az=std::cos(rollDeg*r)*std::cos(pitchDeg*r);
  return s;
}
static void activate(Monitor& m,uint32_t& ms,const Sample& s) {
  Calibration c{}; assert(m.loadCalibration(c));
  m.tick(ms,false,s); ms+=10;
  m.tick(ms,true,s); ms+=50;
  m.tick(ms,true,s); ms+=10;
  assert(m.state()==ACTIVE);
}

static void testProtocol() {
  Command c;
  assert(parseCommand("Q,1",c)==ParseError::NONE && c.verb=='Q' && c.id==1);
  assert(parseCommand("P,65535",c)==ParseError::NONE);
  assert(parseCommand("C,2",c)==ParseError::NONE);
  // Servo calibration has no single-letter verb: only the explicit word.
  assert(parseCommand("A,3",c)==ParseError::VERB);
  assert(parseCommand("BENCH_CAL_UNCOUPLED",c)==ParseError::NONE && c.verb=='A' && c.id==0 && c.mode==0);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3",c)==ParseError::NONE && c.verb=='A' && c.id==3 && c.mode==0);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3,1",c)==ParseError::NONE && c.mode==1);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3,2",c)==ParseError::NONE && c.mode==2);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3,3",c)==ParseError::NONE && c.mode==3);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3,4",c)==ParseError::RANGE);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3,-1",c)==ParseError::RANGE);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3,01",c)==ParseError::RANGE);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,3,1,2",c)==ParseError::FRAME);
  assert(parseCommand("BENCH_CAL_UNCOUPLED,0",c)==ParseError::ID);
  assert(parseCommand("BENCH_CAL_UNCOUPLEDX",c)==ParseError::VERB);
  assert(parseCommand("BENCH_CAL",c)==ParseError::VERB);
  assert(parseCommand("X,4",c)==ParseError::NONE && c.verb=='X');
  assert(parseCommand("S,5,12.5",c)==ParseError::NONE && c.value==12.5f);
  assert(parseCommand("S,5,-90",c)==ParseError::NONE && c.value==-90);
  assert(parseCommand("S,5,90.1",c)==ParseError::RANGE);
  assert(parseCommand("S,5,NaN",c)==ParseError::RANGE);
  assert(parseCommand("S,5,inf",c)==ParseError::RANGE);
  assert(parseCommand("S,5,0x10",c)==ParseError::RANGE);
  assert(parseCommand("S,5, 1",c)==ParseError::RANGE);
  assert(parseCommand("S,5",c)==ParseError::FRAME);
  assert(parseCommand("S,5,1,2",c)==ParseError::FRAME);
  assert(parseCommand("G,6,15",c)==ParseError::NONE && c.value==15);
  assert(parseCommand("G,6,1",c)==ParseError::NONE && parseCommand("G,6,60",c)==ParseError::NONE);
  assert(parseCommand("G,6,0.5",c)==ParseError::RANGE);
  assert(parseCommand("G,6,61",c)==ParseError::RANGE);
  assert(parseCommand("L,7,0,16",c)==ParseError::NONE && c.cursor==0 && c.count==16);
  assert(parseCommand("L,7,4294967295,0",c)==ParseError::NONE && c.cursor==UINT32_MAX);
  assert(parseCommand("L,7,0,17",c)==ParseError::RANGE);
  assert(parseCommand("L,7,4294967296,1",c)==ParseError::RANGE);
  assert(parseCommand("L,7,0",c)==ParseError::FRAME);
  // Protocol v2 virtual-configuration commands are retired in v3.
  assert(parseCommand("V,42,0,0,1000,80,0.5,1",c)==ParseError::VERB);
  assert(parseCommand("U,9,16,0,0,1000,80,0.7,1",c)==ParseError::VERB);
  assert(parseCommand("Q,0",c)==ParseError::ID);
  assert(parseCommand("Q,65536",c)==ParseError::ID);
  assert(parseCommand("Z,1",c)==ParseError::VERB);
  assert(parseCommand("SS,1",c)==ParseError::VERB);
  LineReader r; const char* good="Q,3\r\n";
  bool done=false; for (const char* p=good;*p;++p) done=r.push(*p)||done;
  assert(done && std::strcmp(r.line(),"Q,3")==0);
  for (int i=0;i<100;++i) assert(!r.push('A'));
  assert(!r.push('\n') && r.takeOverflow());
  for (const char* p="Q,4\n";*p;++p) done=r.push(*p);
  assert(done && std::strcmp(r.line(),"Q,4")==0);
  done=false;
  for (const char* p="Q,5\r\r\n";*p;++p) done=r.push(*p)||done;
  assert(!done && r.takeOverflow());
  for (int i=0;i<96;++i) assert(!r.push('A'));
  assert(!r.push('\r'));
  assert(r.push('\n') && std::strlen(r.line())==96);
  const char malformed[]={'Q',',','1','\0','X','\n'};
  done=false;
  for (char ch : malformed) done=r.push(ch)||done;
  assert(!done && r.takeOverflow());
}
static void calibrate(Monitor& m,uint32_t start=0) {
  assert(m.beginCalibration());
  for (uint32_t i=0;i<200;++i) m.tick(start+i*10,false,level());
  assert(m.calibrated() && !m.calibrating());
  Calibration c; assert(m.takeCalibration(c));
  assert(std::fabs(c.pitchLevel)<0.001);
}
static void testSwitchCalibrationAndFault() {
  Monitor m;
  m.tick(0,false,level()); assert(m.killed() && !m.calibrated());
  m.tick(10,true,level()); assert(m.killed());
  m.tick(39,true,level()); assert(m.killed());                      // 30 ms debounce
  m.tick(40,true,level()); assert(!m.killed() && m.state()==SENSOR_FAULT);
  m.tick(41,false,level()); assert(m.killed() && m.state()==KILLED); // opening kills at once
  calibrate(m,100);
  m.tick(2100,true,level()); m.tick(2150,true,level());
  assert(m.state()==ACTIVE);
  Sample bad=level(); bad.ax=std::numeric_limits<float>::quiet_NaN();
  m.tick(2160,true,bad); assert(!m.sensorValid() && m.state()==SENSOR_FAULT);
  m.tick(2170,true,level()); assert(m.state()==ACTIVE);
  m.tick(2180,false,level()); assert(m.state()==KILLED);
  assert(m.beginCalibration()); // calibration can begin while killed
  m.tick(2190,false,bad); assert(!m.calibrated() && !m.calibrating());
  Monitor moving;
  assert(moving.beginCalibration());
  for (int i=0;i<100;++i) moving.tick(i*10,false,level());
  Sample motion=level(); motion.gx=4;
  moving.tick(1000,false,motion);
  assert(!moving.calibrating() && !moving.calibrated());
  assert(std::string(moving.calibrationFailure())=="MOTION");
  // A still sensor with a typical clone-chip gyro offset (6, -8, 4 deg/s) calibrates.
  Monitor offsetGyro;
  assert(offsetGyro.beginCalibration());
  Sample biased=level(); biased.gx=6; biased.gy=-8; biased.gz=4;
  for (int i=0;i<210;++i) offsetGyro.tick(i*10,false,biased);
  assert(offsetGyro.calibrated() && !offsetGyro.calibrating());
  // Beyond the datasheet's +/-20 deg/s it is refused, with a reason.
  Monitor broken; assert(broken.beginCalibration());
  Sample huge=level(); huge.gy=25;
  broken.tick(0,false,huge);
  assert(!broken.calibrated() && std::string(broken.calibrationFailure())=="GYRO_OFFSET");
  Monitor closed; assert(closed.beginCalibration());
  closed.tick(0,true,level());
  assert(std::string(closed.calibrationFailure())=="SWITCH_CLOSED");
  Monitor skewed; assert(skewed.beginCalibration());
  Sample notOneG=level(); notOneG.az=0.6f;
  skewed.tick(0,false,notOneG);
  assert(std::string(skewed.calibrationFailure())=="GRAVITY");
  Monitor tilted; Calibration offset{}; offset.pitchLevel=-45;
  assert(!tilted.loadCalibration(offset)); // mis-mounted sensor refused
}
static void testArmingAndLink() {
  // A switch already closed at power-up enables monitoring after debounce but
  // never arms the servos until it has been opened once.
  Monitor m; Calibration c{}; assert(m.loadCalibration(c));
  m.tick(0,true,level()); m.tick(60,true,level());
  assert(m.state()==ACTIVE && !m.armed());
  m.tick(70,false,level()); assert(m.killed() && m.armed());
  m.tick(80,true,level()); m.tick(130,true,level());
  assert(m.state()==ACTIVE && m.armed());
  // Heartbeat window across the uint32 wrap.
  Monitor w; assert(w.loadCalibration(c));
  uint32_t near=0xfffffff0u;
  w.tick(near,false,level()); w.tick(near+10,true,level());
  w.tick(near+60,true,level()); assert(w.state()==ACTIVE && w.armed());
  w.hostSeen(near); assert(w.link(near+1000)); assert(!w.link(near+1501));
}
static void testLog() {
  FlightLog log;
  for (uint32_t i=1;i<=300;++i) log.append(i*1000,0,ACTIVE,4096,level(),2,0,5,1500,1480);
  assert(log.count()==256 && log.oldest()==45 && log.next()==301 && log.overwritten()==44);
  LogEntry row;
  assert(!log.read(44,row) && log.read(45,row) && row.ms==45000);
  assert(row.targetDeg==5 && row.leftUs==1500 && row.rightUs==1480 && row.pitch==2);
  assert(log.read(300,row) && row.index==300 && !log.read(301,row));
}
static void testGravityConfidence() {
  Calibration c{};
  Sample accelerated=level(); accelerated.ax=0.8f;
  Monitor noReference; assert(noReference.loadCalibration(c));
  noReference.tick(0,false,accelerated);
  noReference.tick(10,true,accelerated);
  noReference.tick(60,true,accelerated);
  assert(noReference.state()==SENSOR_FAULT && !noReference.sensorValid());
  noReference.tick(70,true,level());
  assert(noReference.state()==ACTIVE && noReference.sensorValid());
  Sample pulse=accelerated; pulse.gx=10;
  const float originalRoll=noReference.roll();
  for (uint32_t ms=80;ms<=320;ms+=10) noReference.tick(ms,true,pulse);
  assert(noReference.state()==ACTIVE && noReference.gravityLimited());
  assert(noReference.roll()>originalRoll+1.5f);
  noReference.tick(340,true,pulse);
  assert(noReference.state()==SENSOR_FAULT && !noReference.sensorValid());
  noReference.tick(350,true,level());
  assert(noReference.state()==ACTIVE && !noReference.gravityLimited());
  assert(std::fabs(noReference.roll())<0.001f); // reacquired from gravity
  noReference.tick(360,false,level());
  assert(noReference.state()==KILLED);
}
static void testEulerKinematics() {
  // Coordinated level turn at 30 deg bank and 10 deg/s heading rate:
  // body q = 5 deg/s, r = 8.66 deg/s, yet Euler pitch rate is zero.
  Monitor m; uint32_t ms=0; activate(m,ms,tilt(0,30));
  Sample turning=tilt(0,30);
  turning.gy=-5.0f;            // sensor Y is left: q = -gy
  turning.gz=-8.660254f;       // sensor Z is up:   r = -gz
  for (int i=0;i<300;++i) { m.tick(ms,true,turning); ms+=10; }
  assert(approx(m.pitch(),0,0.2f) && approx(m.roll(),30,0.2f));
  assert(approx(m.pitchRate(),5,0.001f) && approx(m.yawRate(),8.660254f,0.001f));
}
static void testStatusLed() {
  // Steady: on while armed and healthy, off when killed or faulted.
  for (uint32_t t=0;t<1000;t+=37) {
    for (DriveState s : {DRIVE_OFF,DRIVE_READY,DRIVE_MOVING,DRIVE_HOLDING,DRIVE_CALIBRATING})
      assert(statusLedOn(ACTIVE,s,t));
    assert(!statusLedOn(ACTIVE,DRIVE_FAULT,t));
    for (State s : {KILLED,CALIBRATING,SENSOR_FAULT}) assert(!statusLedOn(s,DRIVE_OFF,t));
  }
  // IMU mounting map: chip Y forward, and sign flips.
  Sample raw; raw.ax=0.1f; raw.ay=0.2f; raw.az=0.97f; raw.gx=1; raw.gy=2; raw.gz=3; raw.valid=true;
  Sample same=mountSample(raw,0,1,1);
  assert(same.ax==raw.ax && same.ay==raw.ay && same.gx==raw.gx && same.gy==raw.gy && same.valid);
  Sample y=mountSample(raw,1,1,1);
  assert(y.ax==raw.ay && y.ay==-raw.ax && y.gx==raw.gy && y.gy==-raw.gx && y.az==raw.az && y.gz==raw.gz);
  Sample flipped=mountSample(raw,0,-1,-1);
  assert(flipped.ax==-raw.ax && flipped.gy==-raw.gy && flipped.ay==-raw.ay && flipped.gx==-raw.gx);
}
static void testStandaloneMonitor() {
  // Ten minutes with no host: the monitor keeps its own schedule and attitude,
  // the link is reported down, and the switch still kills immediately.
  Monitor m; uint32_t ms=0; activate(m,ms,tilt(4,0));
  for (int i=0;i<60000;++i) { m.tick(ms,true,tilt(4,0)); ms+=10; }
  assert(m.state()==ACTIVE && !m.link(ms) && approx(m.pitch(),4,0.1f));
  m.tick(ms,false,tilt(4,0));
  assert(m.state()==KILLED);
}
static void testImuNoise() {
  // Deterministic noise: accel +/-0.02 g and gyro +/-0.5 deg/s uniform at
  // rest. The complementary filter must hold attitude within 0.5 degrees.
  uint32_t seed=12345;
  const auto noise=[&seed](float amplitude) {
    seed=seed*1664525u+1013904223u;
    return amplitude*((seed>>8)*(2.0f/16777216.0f)-1);
  };
  Monitor m; uint32_t ms=0; activate(m,ms,tilt(3,0));
  float worst=0;
  for (int i=0;i<3000;++i) {
    Sample s=tilt(3,0);
    s.ax+=noise(0.02f); s.ay+=noise(0.02f); s.az+=noise(0.02f);
    s.gx+=noise(0.5f); s.gy+=noise(0.5f); s.gz+=noise(0.5f);
    m.tick(ms,true,s); ms+=10;
    if (i>100) worst=std::fmax(worst,std::fmax(std::fabs(m.pitch()-3),std::fabs(m.roll())));
    assert(m.state()==ACTIVE);
  }
  assert(worst<0.5f);
}
static void testRetryGate() {
  // A disconnected IMU is retried immediately once, then at most every 100 ms:
  // 11 attempts over one simulated second of 10 ms ticks, not 101.
  RetryGate gate(100);
  for (uint32_t ms=0;ms<=1000;ms+=10) gate.attempt(ms);
  assert(gate.attempts()==11);
  assert(!gate.attempt(1050) && gate.attempt(1100));
  // Success re-arms an immediate attempt for the next failure, across wrap.
  gate.succeeded();
  assert(gate.attempt(1105));
  RetryGate wrap(100);
  assert(wrap.attempt(0xfffffff0u) && !wrap.attempt(0x40u) && wrap.attempt(0x60u));
}
int main() {
  testProtocol();
  testSwitchCalibrationAndFault();
  testArmingAndLink();
  testLog();
  testGravityConfidence();
  testEulerKinematics();
  testStatusLed();
  testStandaloneMonitor();
  testImuNoise();
  testRetryGate();
  std::puts("firmware native tests: 10 suites passed (protocol v6, switch and IMU calibration, arming and link, RAM log, IMU confidence, Euler kinematics, LED, standalone monitor, IMU noise, IMU retry back-off)");
  runServoTests();
}
