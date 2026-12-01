// Connected-mode link to the ESP32 servo rig (rig protocol v3). The browser
// Demo engine flies the aircraft; this link reads the rig's measured pitch,
// switch and servo state, streams the engine's pitch command, and runs the
// IMU and servo calibrations. All safety interlocks are enforced on the ESP32;
// nothing here can move a servo the device does not allow.
import { parseRigLine, rigCommand, DRIVE_FAULTS, CAL_STEPS, CAL_MODES, RIG_PROTOCOL_VERSION } from '../communication/protocol.js';

const REJECTIONS = Object.freeze({
  KILLED: 'open the physical switch first (servos unpowered) and keep the model still',
  SWITCH: 'close the physical switch first: the servos need power',
  ARM: 'open and close the physical switch once: it was already closed at power-up',
  IMU: 'calibrate the IMU first and wait for valid attitude',
  LEVEL: 'bring the model within ±18° of level first',
  NEAR_LEVEL: 'a servo has not been measured yet, so its direction is unknown: open the switch, set the model level by hand (within ±3°, see Pitch · IMU), close the switch and retry',
  BUSY: 'a calibration is already running',
  PAIR: 'calibrate each servo first (left only, then right only)',
  RANGE: 'value outside the accepted range',
});
const VERBS = Object.freeze({ C: 'IMU calibration', A: 'Servo calibration', G: 'Servo speed', X: 'Stop servos' });

export class RigLink {
  constructor({ onChange = () => {}, onEvent = () => {}, onIncompatible = () => {},
    clock = () => performance.now(), timeoutMs = 1800, staleMs = 1000, targetIntervalMs = 40,
    imuGapMs = 150 } = {}) {
    Object.assign(this, { onChange, onEvent, onIncompatible, clock, timeoutMs, staleMs, targetIntervalMs, imuGapMs });
    this.nextId = 1;
    this.detach();
  }

  attach(send) {
    if (typeof send !== 'function') throw new TypeError('send');
    this.detach();
    this.send = send;
    this.emit();
  }

  detach() {
    for (const pending of this.pending?.values?.() ?? []) clearTimeout(pending.timer);
    this.send = null;
    this.identity = null;
    this.telemetry = null;
    this.report = null;
    this.lastAt = 0;
    this.lastSeq = null;
    this.stale = true;
    this.lastValidImuAt = -Infinity;
    this.lastValidPitch = null;
    this.imuGapBridged = false;
    this.pending = new Map();
    this.lastTargetAt = -Infinity;
    this.lastTarget = null;
    this.held = false;     // dashboard Stop: no targets until Resume
    this.emit();
  }

  emit() { this.onChange(this); }
  id() { const id = this.nextId; this.nextId = id === 65535 ? 1 : id + 1; return id; }
  get compatible() { return !!this.identity && !!this.send; }
  get fresh() { return !!this.telemetry && !this.stale && this.clock() - this.lastAt < this.staleMs; }
  // Bridges 1-2 frames of transient single-sample I2C / horn-jolt IMU dropouts
  // while the switch stays closed and no fault is latched.
  get imuReady() {
    const d = this.telemetry;
    if (!this.fresh || !d || d.killed || !d.calibrated || d.calibrating) return false;
    if (d.state === 3 && d.sensorValid) return true;
    return d.state === 2 && d.fault === 0 && this.lastValidPitch !== null &&
      this.clock() - this.lastValidImuAt < this.imuGapMs;
  }
  get attitudeValid() {
    const d = this.telemetry;
    if (!this.fresh || !d || !d.calibrated || d.calibrating) return false;
    return d.sensorValid || this.imuReady;
  }
  get effectivePitch() {
    const d = this.telemetry;
    if (!this.fresh || !d) return NaN;
    return d.sensorValid ? d.pitch : this.imuReady ? this.lastValidPitch : NaN;
  }
  get effectivePitchRate() {
    const d = this.telemetry;
    if (!this.fresh || !d) return 0;
    return d.sensorValid ? d.pitchRate : 0;
  }
  // The rig will follow targets: switch closed and armed, IMU ready, servos
  // calibrated, no fault, no calibration running and no dashboard Stop held.
  get followReady() {
    const d = this.telemetry;
    return this.imuReady && !!d && d.armed && d.servoCalibrated &&
      d.drive !== 4 && d.drive !== 5 && !this.held;
  }

  transmit(line) {
    if (!this.send) return false;
    try {
      Promise.resolve(this.send(line)).catch(error => this.onEvent(`Rig write failed: ${error.message}`, 'error'));
      return true;
    } catch (error) { this.onEvent(`Rig write failed: ${error.message}`, 'error'); return false; }
  }

  request(verb, line) {
    if (!this.compatible) return false;
    const id = this.id();
    const timer = setTimeout(() => {
      if (!this.pending.delete(id)) return;
      this.onEvent(`${VERBS[verb]}: no acknowledgement. Refresh the rig state before retrying.`, 'warning');
      this.emit();
    }, this.timeoutMs);
    this.pending.set(id, { verb, timer });
    if (!this.transmit(line(id))) { clearTimeout(timer); this.pending.delete(id); return false; }
    this.emit();
    return true;
  }

  query() { return this.send ? this.transmit(rigCommand.query(this.id())) : false; }
  heartbeat() { if (this.compatible) this.transmit(rigCommand.ping(this.id())); }
  busy(verb) { return [...this.pending.values()].some(item => item.verb === verb); }

  requestImuCalibration() {
    const d = this.telemetry;
    if (!this.fresh || !d.killed || d.calibrating || this.busy('C')) return false;
    return this.request('C', rigCommand.calibrate);
  }
  // mode: 0 both servos, 1 left only, 2 right only, 3 pair check (needs both
  // servos calibrated).
  requestServoCalibration(mode = 0) {
    const d = this.telemetry;
    if (!this.fresh || d.killed || !d.armed || d.state !== 3 || d.drive === 4 || this.busy('A')) return false;
    if (mode === 3 && !(this.report?.haveL && this.report?.haveR)) return false;
    this.lastCalMode = mode;
    return this.request('A', id => rigCommand.servoCalibrate(id, mode));
  }
  // Stop: X makes the rig drop its target and turn the outputs off at once.
  // The hold keeps the target stream (and so the Connected flight) paused
  // until resumeServos(); without it the next 25 Hz target would restart the
  // servos. The physical switch remains the hard stop.
  stopServos() {
    if (!this.held) { this.held = true; this.emit(); }
    return this.request('X', rigCommand.stop);
  }
  resumeServos() {
    if (!this.held) return false;
    this.held = false;
    this.onEvent('Servos resumed: the rig follows the flight again.', 'info');
    this.emit();
    return true;
  }
  setSpeed(dps) {
    try { rigCommand.speed(1, dps); } catch { return false; }
    return this.request('G', id => rigCommand.speed(id, dps));
  }
  // Fire-and-forget target stream; the rig stops 500 ms after the last one.
  sendTarget(pitchDeg) {
    if (!this.followReady || !Number.isFinite(pitchDeg)) return false;
    const now = this.clock();
    if (now - this.lastTargetAt < this.targetIntervalMs) return false;
    this.lastTargetAt = now;
    this.lastTarget = pitchDeg;
    return this.transmit(rigCommand.target(this.id(), pitchDeg));
  }

  // Returns the parsed message (H/R/K/E are also routed to the log reader by
  // the caller), or null for a rejected line.
  receive(raw) {
    if (!this.send) return null;
    const message = parseRigLine(raw);
    if (!message) {
      if (typeof raw === 'string' && raw.startsWith('I,')) {
        const version = Number(raw.split(',')[2]);
        // Say which side is out of date: a dashboard tab opened before an
        // update refuses newer firmware, and reflashing would not help.
        this.onEvent(Number.isInteger(version) && version > RIG_PROTOCOL_VERSION
          ? `The rig runs newer firmware (protocol v${version}) than this dashboard (v${RIG_PROTOCOL_VERSION}). Restart the dashboard (npm start) and reload this page with Ctrl+Shift+R.`
          : `The rig runs older firmware (protocol v${Number.isInteger(version) ? version : '?'}); this dashboard needs v${RIG_PROTOCOL_VERSION}. Upload the current ASRACS_ESP32.ino sketch.`, 'error');
        this.onIncompatible();
      } else this.onEvent('Rejected a malformed or unknown rig frame.', 'warning');
      return null;
    }
    if (message.type === 'I') {
      if (this.identity && this.identity.bootId !== message.bootId) {
        for (const pending of this.pending.values()) clearTimeout(pending.timer);
        this.pending.clear();
        this.telemetry = null; this.report = null; this.lastSeq = null; this.stale = true;
        this.lastValidImuAt = -Infinity; this.lastValidPitch = null; this.imuGapBridged = false;
        this.onEvent(`Device restarted (boot ${message.bootId}). Servos stopped; if the switch is closed, open it once to re-arm.`, 'warning');
      }
      this.identity = message;
      this.emit();
      return message;
    }
    if (message.type === 'D') {
      if (!this.identity) return null;
      if (this.lastSeq !== null) {
        const delta = (message.seq - this.lastSeq) >>> 0;
        if (delta === 0 || delta >= 0x80000000) return null;
      }
      const previous = this.telemetry;
      this.lastSeq = message.seq;
      this.telemetry = message;
      this.lastAt = this.clock();
      this.stale = false;
      if (message.killed || !message.calibrated || message.calibrating || message.fault !== 0) {
        this.lastValidImuAt = -Infinity;
        this.lastValidPitch = null;
        this.imuGapBridged = false;
      } else if (message.state === 3 && message.sensorValid && Number.isFinite(message.pitch)) {
        this.lastValidImuAt = this.lastAt;
        this.lastValidPitch = message.pitch;
        this.imuGapBridged = false;
      } else {
        this.imuGapBridged = this.lastValidPitch !== null && this.lastAt - this.lastValidImuAt < this.imuGapMs;
      }
      this.describeChanges(previous, message);
      this.emit();
      return message;
    }
    if (message.type === 'W') {
      const previous = this.report;
      this.report = message;
      if (previous && !previous.valid && message.valid)
        this.onEvent(`Servo calibration saved: level pulses ${message.centerL.toFixed(0)} / ${message.centerR.toFixed(0)} µs, ${message.usPerDegL.toFixed(1)} / ${message.usPerDegR.toFixed(1)} µs per degree.`, 'info');
      else if (previous && !message.valid && ((message.haveL && !previous.haveL) || (message.haveR && !previous.haveR)))
        this.onEvent(`Saved: ${message.haveL ? 'left' : 'right'} servo level pulse ${(message.haveL ? message.centerL : message.centerR).toFixed(0)} µs. The other servo still needs its own run.`, 'info');
      this.emit();
      return message;
    }
    if (message.type === 'K' || message.type === 'E') {
      const pending = this.pending.get(message.id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(message.id);
        if (message.type === 'E')
          this.onEvent(`${VERBS[pending.verb]} refused: ${REJECTIONS[message.code] ?? message.code}.`, 'error');
        else if (pending.verb === 'A')
          this.onEvent(`Servo calibration started (${CAL_MODES[this.lastCalMode ?? 0]}). Keep hands clear of the model.`, 'warning');
        else if (pending.verb === 'C') this.onEvent('IMU calibration started. Keep the model still.', 'info');
        else if (pending.verb === 'G') this.onEvent('Servo speed set.', 'info');
        this.emit();
      }
      return message;
    }
    if (message.type === 'N') {
      if (message.key === 'reset') {
        const abnormal = /WDT|PANIC|BROWNOUT/.test(message.value);
        if (message.value !== this.lastReset || abnormal)
          this.onEvent(`ESP32 reset reason: ${message.value}${abnormal ? ' (abnormal: check power and wiring)' : ''}.`, abnormal ? 'warning' : 'info');
        this.lastReset = message.value;
      }
      if (message.key === 'cal') {
        const advice = {
          SWITCH_CLOSED: 'the switch was closed: open it first',
          BAD_SAMPLE: 'the IMU gave invalid readings: check the wiring and power',
          SAMPLE_GAP: 'IMU readings were interrupted: check the SDA/SCL wires',
          GYRO_OFFSET: 'the gyro reads more than 20 °/s at rest: the chip may be faulty',
          MOTION: 'the model moved. With the switch open the servos are limp, so the model can rock on the dowel: let it settle, keep hands and the table still, and retry',
          GRAVITY: 'the accelerometer does not read 1 g at rest: faulty or mis-scaled chip',
          TILT_MOVED: 'the tilt changed during the 2 s: hold the model steady',
          GYRO_NOISE: 'the gyro is noisy: remove vibration (motors, table taps) and retry',
          MOUNT_OVER_15: 'the model is more than 15° from level: set it flat or remount the IMU',
        }[message.value] ?? message.value;
        this.imuCalReasonShown = true;   // the generic failure message would hide this one
        this.onEvent(`IMU calibration failed: ${advice}.`, 'error');
      }
      if (message.key === 'servo') {
        // Sent just before the telemetry frame that shows the fault; that
        // frame's fault event uses this reason instead of the generic text.
        this.servoFaultAdvice = {
          NOT_STILL: 'the model was still moving when the servos were released (it must be still for a moment first). Let it settle, hands off, and retry',
          IMU_LOST: 'the IMU reading dropped out for more than half a second while the servos moved. Check the SDA/SCL and GND wires to the MPU6050, keep them away from the servo leads, and make sure the servo ground and the ESP32 ground join at one point',
          NOT_ARMED: 'the rig was disarmed (switch not seen open since power-up). Open and close the switch, then retry',
        }[message.value] ?? message.value;
        if (this.telemetry?.fault === 6) {
          this.onEvent(`Servo calibration stopped: ${this.servoFaultAdvice}.`, 'error');
          this.servoFaultAdvice = null;
        }
      }
      if (message.key === 'imu' && message.value !== this.lastImu) {
        this.lastImu = message.value;
        const who = /^WHO([0-9A-F]{2})_AT([0-9A-F]{2})$/.exec(message.value);
        if (message.value === 'NO_ANSWER')
          this.onEvent('The MPU6050 does not answer on I2C address 0x68 or 0x69. Check SDA (GPIO21), SCL (GPIO22), 3.3 V or VIN power, ground, and that SDA and SCL are not swapped.', 'error');
        else if (who)
          this.onEvent(`MPU6050 found at 0x${who[2]} (WHO_AM_I 0x${who[1]}${who[1] === '68' ? '' : ', a compatible clone chip'}).`, 'info');
      }
      return message;
    }
    return message; // H and R
  }

  describeChanges(previous, d) {
    if (!previous) return;
    if (previous.fault !== d.fault && d.fault) {
      if (d.fault === 6 && this.servoFaultAdvice)
        this.onEvent(`Servo calibration stopped: ${this.servoFaultAdvice}.`, 'error');
      else
        this.onEvent(`Servo fault: ${DRIVE_FAULTS[d.fault] ?? d.fault}. Outputs off; press Stop servos or open the switch to clear.`, 'error');
      this.servoFaultAdvice = null;
    }
    if (previous.calStep !== d.calStep && d.calStep)
      this.onEvent(`Servo calibration: ${CAL_STEPS[d.calStep] ?? d.calStep}.`, 'info');
    if (previous.drive === 4 && d.drive !== 4 && !d.fault) {
      const mode = previous.calMode;
      const side = mode === 1 ? 'Left' : 'Right';
      const other = mode === 1 ? 'right' : 'left';
      if (mode === 1 || mode === 2) {
        this.onEvent(d.servoCalibrated
          ? `${side} servo calibrated. Both servos are done: refit both horns before flying, then run the pair check (both horns on).`
          : `${side} servo calibrated. Next: refit its horn, take the ${other} horn off the dowel, and calibrate the ${other} servo.`, 'info');
      } else if (d.servoCalibrated) {
        this.onEvent(mode === 3 ? 'Pair check passed: both servos agree. The rig follows the flight.'
          : 'Servo calibration complete. The rig now follows the flight.', 'info');
      }
    }
    if (!previous.calibrating && d.calibrating) this.imuCalReasonShown = false;
    if (previous.calibrating && !d.calibrating) {
      // The rig sends N,cal,REASON just before this frame; only fall back to
      // the generic text when no reason arrived (older firmware).
      if (d.calibrated) this.onEvent('IMU calibration complete.', 'info');
      else if (!this.imuCalReasonShown) this.onEvent('IMU calibration failed; keep the model still and retry.', 'error');
      this.imuCalReasonShown = false;
    }
    if (previous.killed && !d.killed)
      this.onEvent(d.armed ? 'Switch closed: servos armed.' : 'Switch closed but not armed: it was closed at power-up. Open it once.', d.armed ? 'info' : 'warning');
  }

  tick() {
    const now = this.clock();
    if (this.telemetry && !this.stale && now - this.lastAt >= this.staleMs) {
      this.stale = true;
      this.imuGapBridged = false;
      this.onEvent('Rig telemetry stale. The rig stops its servos 0.5 s after the last target.', 'warning');
      this.emit();
    } else if (this.imuGapBridged && now - this.lastValidImuAt >= this.imuGapMs) {
      this.imuGapBridged = false;
      this.emit();
    }
  }
}
