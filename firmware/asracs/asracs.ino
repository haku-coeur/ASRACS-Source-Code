#include <Arduino.h>
#include <esp_task_wdt.h>
#include <esp_random.h>
#include <esp_system.h>
#include "core.h"
#include "servo_drive.h"
#include "protocol.h"
#include "imu.h"
#include "storage.h"
#include "hal.h"
#include "config.h"
#include "flight_log.h"
#include <cmath>

// ASRACS Version B controller, firmware 0.9.0, protocol v6. The dashboard's Demo
// engine flies the virtual aircraft; this controller measures the model's
// pitch with the MPU6050 and positions it with the two SG90 180 servos,
// enforcing every interlock locally so a lost or crashed dashboard can only
// stop the servos, never move them.
using namespace asracs;
namespace {
Monitor monitor;
ServoDrive servos;
LineReader reader;
uint32_t bootId=0, seq=0, drops=0, nextTick=0, lastTelemetry=0, lastLog=0;
Sample lastSample;
FlightLog flightLog;
// The previous reset was abnormal (watchdog, panic or brownout).
bool abnormalReset=false, logInitialized=false, servoReportPending=true;
// Five MPU6050 reads failed in a row (imu.cpp). Holds the servos off until
// the switch is opened.
bool imuFaultLatched=false, wasKilled=true;
const char* calFailureReported="";
const char* servoDetailReported="";
esp_reset_reason_t resetReason=ESP_RST_UNKNOWN;
State loggedState=KILLED;
DriveState loggedDrive=DRIVE_OFF;
DriveFault loggedFault=FAULT_NONE;
CalStep loggedStep=CAL_IDLE;
uint32_t loggedHealthFlags=0;
struct Retrieval {
  bool active=false;
  bool header=true;
  uint16_t id=0;
  uint32_t cursor=0, end=0, snapshotOldest=0, snapshotNext=0, lastProgress=0;
} retrieval;

DriveInputs driveInputs(uint32_t ms) {
  DriveInputs in;
  in.ms=ms;
  in.enabled=!monitor.killed();
  in.attitudeReady=monitor.state()==ACTIVE;
  in.armed=monitor.armed();
  in.imuFault=imuFaultLatched;
  in.pitchDeg=monitor.pitch();
  in.pitchRateDps=monitor.pitchRate();
  in.rollRateDps=monitor.rollRate();
  in.yawRateDps=monitor.yawRate();
  return in;
}
uint32_t diagnosticFlags(uint32_t ms) {
  uint32_t flags=0;
  if (!monitor.sensorValid()) flags|=1;
  if (!monitor.calibrated()) flags|=2;
  if (monitor.killed()) flags|=4;
  if (!monitor.link(ms)) flags|=8;
  if (lastSample.valid) {
    float magnitude=std::sqrt(lastSample.ax*lastSample.ax+
      lastSample.ay*lastSample.ay+lastSample.az*lastSample.az);
    if (!std::isfinite(magnitude) || std::fabs(magnitude-1)>0.25f) flags|=32;
  }
  if (flightLog.overwritten()>0) flags|=64;
  if (monitor.gravityLimited()) flags|=512;
  if (!monitor.armed()) flags|=1024;        // switch not opened since power-up
  if (abnormalReset) flags|=2048;
  if (!servos.calibration().valid) flags|=4096;
  if (servos.outputs().left || servos.outputs().right) flags|=8192;
  if (imuFaultLatched) flags|=16384;
  return flags;
}
float clean(float value) { return std::isfinite(value) ? value : 0; }

bool sendLine(const char* line,size_t n) {
  if (n==0 || n>512 || Serial.availableForWrite()<static_cast<int>(n)) return false;
  return Serial.write(reinterpret_cast<const uint8_t*>(line),n)==n;
}
void sendIdentity() {
  char b[64]; int n=snprintf(b,sizeof(b),"I,ASRACS,6,B,%lu,SERVO180\n",static_cast<unsigned long>(bootId));
  if (n>0 && n<int(sizeof(b))) sendLine(b,n);
}
const char* resetName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "POWERON";
    case ESP_RST_EXT: return "EXT";
    case ESP_RST_SW: return "SW";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_INT_WDT: return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT: return "WDT";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_SDIO: return "SDIO";
    default: return "UNKNOWN";
  }
}
// N,cal,REASON: why an IMU calibration failed (MOTION, GYRO_OFFSET, ...).
void sendCalNotice(const char* reason) {
  char b[48]; int n=snprintf(b,sizeof(b),"N,cal,%s\n",reason);
  if (n>0 && n<int(sizeof(b))) sendLine(b,n);
}
// N,servo,NOT_STILL | IMU_LOST | NOT_ARMED: why a servo calibration stopped.
void sendServoNotice(const char* detail) {
  char b[48]; int n=snprintf(b,sizeof(b),"N,servo,%s\n",detail);
  if (n>0 && n<int(sizeof(b))) sendLine(b,n);
}
// N,imu,NONE | WHO70_AT68 ...: what the MPU6050 answered, for the event log.
void sendImuNotice() {
  char b[48]; int w=imuWhoAmI(); int n;
  if (w<0) n=snprintf(b,sizeof(b),"N,imu,NO_ANSWER\n");
  else n=snprintf(b,sizeof(b),"N,imu,WHO%02X_AT%02X\n",unsigned(w),unsigned(imuAddress()));
  if (n>0 && n<int(sizeof(b))) sendLine(b,n);
}
// N: a notice line for the log; the dashboard records it as an event.
void sendResetReason() {
  char b[48]; int n=snprintf(b,sizeof(b),"N,reset,%s\n",resetName(resetReason));
  if (n>0 && n<int(sizeof(b))) sendLine(b,n);
}
void sendTelemetry(uint32_t ms) {
  // D: 25 fields after the type, protocol v4 (docs/PROTOCOL.md). Pitch is the
  // only measured flight quantity; everything else virtual lives in the
  // dashboard engine.
  const DriveOutputs& o=servos.outputs();
  char b[256];
  int n=snprintf(b,sizeof(b),
    "D,%lu,%lu,%u,%u,%u,%u,%u,%.3f,%.3f,%.3f,%.3f,%u,%lu,%lu,%lu,%u,%u,%u,%u,%u,%.2f,%u,%u,%.1f,%u\n",
    static_cast<unsigned long>(seq++),static_cast<unsigned long>(ms),
    unsigned(monitor.state()),unsigned(monitor.killed()),unsigned(monitor.sensorValid()),
    unsigned(monitor.calibrated()),unsigned(monitor.calibrating()),
    clean(monitor.pitch()),clean(monitor.roll()),clean(monitor.pitchRate()),clean(monitor.rollRate()),
    unsigned(monitor.link(ms)),static_cast<unsigned long>(drops),
    static_cast<unsigned long>(monitor.errors()),static_cast<unsigned long>(diagnosticFlags(ms)),
    unsigned(monitor.armed()),unsigned(servos.state()),unsigned(servos.calibration().valid),
    unsigned(servos.calStep()),unsigned(servos.fault()),clean(servos.target()),
    unsigned(o.left ? o.leftUs : 0),unsigned(o.right ? o.rightUs : 0),clean(servos.speed()),
    unsigned(servos.calMode()));
  if (n<=0 || n>=int(sizeof(b)) || !sendLine(b,n)) ++drops;
}
bool sendServoReport() {
  const ServoCalibration& c=servos.calibration();
  // W,3: per servo the level pulse (us), us per degree and direction.
  char b[160];
  int n=snprintf(b,sizeof(b),"W,3,%u,%u,%u,%.1f,%.2f,%d,%.1f,%.2f,%d,%.0f\n",
    unsigned(c.valid),unsigned(c.haveL),unsigned(c.haveR),
    clean(c.centerL),clean(c.usPerDegL),int(c.signL),
    clean(c.centerR),clean(c.usPerDegR),int(c.signR),drive::PITCH_LIMIT_DEG);
  return n>0 && n<int(sizeof(b)) && sendLine(b,n);
}
bool reply(uint16_t id,const char* code,bool ok) {
  char b[48]; int n=snprintf(b,sizeof(b),"%c,%u,%s\n",ok?'K':'E',unsigned(id),code);
  return n>0 && n<int(sizeof(b)) && sendLine(b,n);
}
void appendLog(uint32_t ms,uint8_t kind) {
  const DriveOutputs& o=servos.outputs();
  // Logged flags: low 16 bits diagnostic, bits 16-19 drive state, 20-27 fault.
  const uint32_t flags=(diagnosticFlags(ms)&0xffffu)|(uint32_t(servos.state())<<16)|
    (uint32_t(servos.fault())<<20);
  flightLog.append(ms,kind,monitor.state(),flags,lastSample,monitor.pitch(),monitor.roll(),
    servos.target(),o.left ? o.leftUs : 0,o.right ? o.rightUs : 0);
}
void serviceRetrieval(uint32_t ms) {
  if (!retrieval.active) return;
  if (uint32_t(ms-retrieval.lastProgress)>1500) {
    retrieval.active=false;
    return;
  }
  char b[256];
  int n=0;
  if (retrieval.header) {
    n=snprintf(b,sizeof(b),"H,1,%lu,%lu,%lu,%u,1\n",
      static_cast<unsigned long>(bootId),
      static_cast<unsigned long>(retrieval.snapshotOldest),
      static_cast<unsigned long>(retrieval.snapshotNext),unsigned(FlightLog::CAPACITY));
  } else if (retrieval.cursor!=retrieval.end) {
    LogEntry row;
    if (!flightLog.read(retrieval.cursor,row)) {
      reply(retrieval.id,"GAP",false);
      retrieval.active=false;
      return;
    }
    n=snprintf(b,sizeof(b),
      "R,2,%lu,%lu,%u,%u,%lu,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,%.3f,%.2f,%u,%u\n",
      static_cast<unsigned long>(row.index),static_cast<unsigned long>(row.ms),
      unsigned(row.kind),unsigned(row.state),static_cast<unsigned long>(row.flags),
      clean(row.raw.ax),clean(row.raw.ay),clean(row.raw.az),
      clean(row.raw.gx),clean(row.raw.gy),clean(row.raw.gz),
      clean(row.pitch),clean(row.roll),clean(row.targetDeg),
      unsigned(row.leftUs),unsigned(row.rightUs));
  } else {
    retrieval.active=false;
    return;
  }
  if (n>0 && n<int(sizeof(b)) && sendLine(b,n)) {
    retrieval.lastProgress=ms;
    if (retrieval.header) retrieval.header=false;
    else ++retrieval.cursor;
    if (!retrieval.header && retrieval.cursor==retrieval.end) retrieval.active=false;
  }
}
void command(const char* line,uint32_t ms) {
  Command c;
  ParseError error=parseCommand(line,c);
  if (error!=ParseError::NONE) {
    monitor.addError();
    const char* names[]={"OK","FRAME","ID","VERB","RANGE"};
    reply(error==ParseError::RANGE ? c.id : 0,names[unsigned(error)],false);
    return;
  }
  monitor.hostSeen(ms);
  switch (c.verb) {
    case 'L': {
      if (retrieval.active && uint32_t(ms-retrieval.lastProgress)<=1500) {
        reply(c.id,"BUSY",false); return;
      }
      uint32_t cursor=c.cursor==0 ? flightLog.oldest() : c.cursor;
      if (c.count>0 && cursor!=flightLog.next()) {
        LogEntry row;
        if (!flightLog.read(cursor,row)) { reply(c.id,"GAP",false); return; }
      }
      if (!reply(c.id,"L",true)) return;
      uint32_t snapshotNext=flightLog.next();
      uint32_t remaining=snapshotNext-cursor;
      uint32_t requested=c.count<remaining ? c.count : remaining;
      retrieval={true,true,c.id,cursor,cursor+requested,
        flightLog.oldest(),snapshotNext,ms};
      return;
    }
    case 'C':   // IMU calibration: switch open, so the servos have no power
      if (!monitor.killed() || switchLow()) { reply(c.id,"KILLED",false); return; }
      if (!monitor.beginCalibration()) { reply(c.id,"BUSY",false); return; }
      break;
    case 'A': { // servo calibration: switch closed (servo power), IMU ready, armed
      if (monitor.killed()) { reply(c.id,"SWITCH",false); return; }
      if (!monitor.armed()) { reply(c.id,"ARM",false); return; }
      if (monitor.state()!=ACTIVE) { reply(c.id,"IMU",false); return; }
      if (std::fabs(monitor.pitch())>drive::PITCH_LIMIT_DEG-drive::CAL_TRAVEL_DEG) {
        reply(c.id,"LEVEL",false); return;
      }
      if (c.mode==CAL_MODE_PAIR && !(servos.calibration().haveL && servos.calibration().haveR)) {
        reply(c.id,"PAIR",false); return;   // pair check needs both servos calibrated first
      }
      // A servo never measured attaches at its level pulse: start near level.
      if (c.mode<=CAL_MODE_PAIR && servos.needsLevelStart(CalMode(c.mode)) &&
          std::fabs(monitor.pitch())>drive::CAL_UNMEASURED_LEVEL_DEG) {
        reply(c.id,"NEAR_LEVEL",false); return;
      }
      if (!servos.beginCalibration(driveInputs(ms),CalMode(c.mode))) { reply(c.id,"BUSY",false); return; }
      break;
    }
    case 'S': servos.setTarget(c.value,ms); break;
    case 'X': servos.stop(); break;
    case 'G':
      if (!servos.setSpeed(c.value)) { reply(c.id,"RANGE",false); return; }
      break;
    default: break;
  }
  char code[2]={c.verb,0}; reply(c.id,code,true);
  if (c.verb=='Q') { sendIdentity(); sendResetReason(); sendImuNotice(); sendTelemetry(ms); servoReportPending=true; }
}
}
void setup() {
  initSafePins();                         // D27, D13, D2 OUTPUT LOW before anything else
  resetReason=esp_reset_reason();
  abnormalReset=resetReason==ESP_RST_PANIC || resetReason==ESP_RST_INT_WDT ||
    resetReason==ESP_RST_TASK_WDT || resetReason==ESP_RST_WDT || resetReason==ESP_RST_BROWNOUT;
  Serial.setTxBufferSize(2048);
  Serial.begin(115200);
  bootId=esp_random();
  esp_task_wdt_config_t watchdog={.timeout_ms=3000,.idle_core_mask=0,.trigger_panic=true};
  // Arduino core 3.x has already started the task watchdog: reconfigure it,
  // and initialize only if it is not running (avoids an error line at boot).
  esp_err_t wd=esp_task_wdt_reconfigure(&watchdog);
  if (wd==ESP_ERR_INVALID_STATE) wd=esp_task_wdt_init(&watchdog);
  if (wd!=ESP_OK || esp_task_wdt_add(nullptr)!=ESP_OK) monitor.addError();
  Calibration stored;
  if (!loadCalibration(stored) || !monitor.loadCalibration(stored)) monitor.addError();
  ServoCalibration servoStored;
  if (loadServoCalibration(servoStored)) servos.loadCalibration(servoStored);
  if (!initImu()) monitor.addError();
  nextTick=micros(); sendIdentity(); sendResetReason();
}
void loop() {
  esp_task_wdt_reset();
  uint32_t now=micros();
  if (int32_t(now-nextTick)>=0) {
    nextTick+=LOOP_PERIOD_US;
    if (int32_t(now-nextTick)>=0) nextTick=now+LOOP_PERIOD_US;
    uint32_t ms=millis();
    // Each cycle samples the physical switch before any serial work.
    lastSample=mountSample(readImu(),IMU_NOSE_AXIS,IMU_PITCH_SIGN,IMU_ROLL_SIGN);
    monitor.tick(ms,switchLow(),lastSample);
    // Kill: servo signals off at once (the drive also zeroes its integrators
    // and, on re-arm, restarts from the measured pitch with no target).
    if (monitor.killed()) {
      if (!wasKilled) servoOff();
      imuFaultLatched=false;
    }
    wasKilled=monitor.killed();
    if (takeImuFault()) {                 // 5 failed reads: bus already recovered and re-init tried
      servoOff();
      monitor.addError();
      if (!monitor.killed()) imuFaultLatched=true;
    }
    Calibration value;
    if (monitor.takeCalibration(value) && !saveCalibration(value)) monitor.addError();
    if (calFailureReported!=monitor.calibrationFailure()) {   // new failure reason: tell the dashboard
      calFailureReported=monitor.calibrationFailure();
      if (*calFailureReported) sendCalNotice(calFailureReported);
    }
    // Interlocks are evaluated inside the drive on every tick: switch open,
    // IMU not ready, switch not seen open since boot, stale target, pitch trip.
    const DriveOutputs& o=servos.tick(driveInputs(ms));
    servoPulse(true,o.left,o.leftUs);
    servoPulse(false,o.right,o.rightUs);
    if (servoDetailReported!=servos.faultDetail()) {   // why a calibration was interrupted
      servoDetailReported=servos.faultDetail();
      if (*servoDetailReported) sendServoNotice(servoDetailReported);
    }
    ServoCalibration servoValue;
    if (servos.takeCalibration(servoValue)) {
      if (!saveServoCalibration(servoValue)) monitor.addError();
      servoReportPending=true;
    }
    setStatusLed(statusLedOn(monitor.state(),servos.state(),ms));
    const uint32_t healthFlags=diagnosticFlags(ms)&(1u|2u|4u|8u|64u|512u|1024u|2048u|4096u);
    if (!logInitialized || monitor.state()!=loggedState || servos.state()!=loggedDrive ||
        servos.fault()!=loggedFault || servos.calStep()!=loggedStep ||
        healthFlags!=loggedHealthFlags) {
      appendLog(ms,1);
      logInitialized=true;
      loggedState=monitor.state(); loggedDrive=servos.state(); loggedFault=servos.fault();
      loggedStep=servos.calStep(); loggedHealthFlags=healthFlags;
      if (servos.calStep()==CAL_IDLE) servoReportPending=true;
    }
    if (uint32_t(ms-lastLog)>=1000) { lastLog=ms; appendLog(ms,0); }
    if (uint32_t(ms-lastTelemetry)>=TELEMETRY_PERIOD_MS) { lastTelemetry=ms; sendTelemetry(ms); }
    if (servoReportPending && sendServoReport()) servoReportPending=false;
  }
  // Bound parsing work to 32 bytes/iteration so serial traffic cannot starve acquisition.
  for (int i=0;i<32 && Serial.available()>0;++i) {
    if (reader.push(char(Serial.read()))) command(reader.line(),millis());
    if (reader.takeOverflow()) { monitor.addError(); reply(0,"FRAME",false); }
  }
  serviceRetrieval(millis());
}
