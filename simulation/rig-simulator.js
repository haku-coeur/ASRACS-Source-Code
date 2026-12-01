// Development stand-in for the ESP32 servo rig (rig protocol v6). It mirrors
// the firmware's externally visible rules (switch, arming edge, IMU and servo
// readiness, 500 ms target freshness, +/-30 degree limit, calibration
// sequence) closely enough to test the dashboard's Connected mode without
// hardware. It is NOT a model of the SG90 servos or the real controller:
// those are tested natively in firmware/tests/servo_test.cpp.
let nextBootId = 0x5100;
const UINT32 = 0x100000000;
const elapsed = (now, then) => (now - then + UINT32) % UINT32;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const EMPTY_CAL = Object.freeze({ valid: false, haveL: false, haveR: false, centerL: 1500, usPerDegL: 10.5,
  signL: 1, centerR: 1500, usPerDegR: 10.5, signR: -1 });
const LEFT_CAL = Object.freeze({ haveL: true, centerL: 1512, usPerDegL: 10.6, signL: 1 });
const RIGHT_CAL = Object.freeze({ haveR: true, centerR: 1488, usPerDegR: 10.4, signR: -1 });
const FULL_CAL = Object.freeze({ ...EMPTY_CAL, ...LEFT_CAL, ...RIGHT_CAL, valid: true });

export class RigSimulator {
  constructor({ tickMs = 10, telemetryMs = 50, servoCalibrated = false, armed = false, switchClosed = false } = {}) {
    Object.assign(this, { tickMs, telemetryMs });
    this.timer = null;
    this.onLine = null;
    this.bootId = nextBootId++;
    this.ms = 0;
    this.seq = 0;
    this.switchClosed = !!switchClosed; // physical switch at power-up, test controlled
    this.sawOpen = armed;          // armed once the switch has been seen open since boot
    this.debounceSince = this.switchClosed ? 0 : null;
    this.enabled = false;
    this.imuCalibrated = true;
    this.imuValid = true;
    this.imuCalibratingUntil = null;
    this.pitch = 0;
    this.pitchRate = 0;
    this.speed = 15;
    this.target = 0;
    this.commandMs = null;
    this.drive = 0;
    this.fault = 0;
    this.calStep = 0;
    this.calStepUntil = 0;
    this.calStart = 0;
    this.cal = servoCalibrated ? { ...FULL_CAL } : { ...EMPTY_CAL };
    this.calMode = 0;
    this.calSequence = [];
    this.backdrive = true;         // false: one unpowered servo cannot be turned by the other
    this.lastHostMs = null;
    this.errors = 0;
    this.pulses = [0, 0];
    this.reportPending = true;
  }

  start(onLine) {
    this.onLine = onLine;
    this.emit(`I,ASRACS,6,B,${this.bootId},SERVO180`);
    this.emit('N,reset,POWERON');
    this.timer = setInterval(() => this.step(this.tickMs), this.tickMs);
  }
  stop() { clearInterval(this.timer); this.timer = null; this.onLine = null; }
  emit(line) { this.onLine?.(`${line}\n`); }

  // Test controls (the real rig has a physical switch and a real IMU).
  setSwitch(closed) {
    this.switchClosed = !!closed;
    if (!closed) { this.enabled = false; this.sawOpen = true; this.debounceSince = null; }
    else if (this.debounceSince === null) this.debounceSince = this.ms;
  }
  setImuValid(valid) { this.imuValid = !!valid; }
  // false models a shaft where the combined calibration fails with NO_ROTATION.
  setBackdrive(possible) { this.backdrive = !!possible; }
  disturb(degrees) { this.pitch = clamp(this.pitch + degrees, -40, 40); }

  get active() { return this.enabled && this.imuValid && this.imuCalibrated && this.imuCalibratingUntil === null; }
  get armed() { return this.sawOpen; }

  step(ms) {
    for (let t = 0; t < ms; t += 10) this.tick();
  }

  tick() {
    this.ms = (this.ms + 10) % UINT32;
    const dt = 0.01;
    if (!this.switchClosed) this.sawOpen = true;   // as Monitor::tick: open at power-up also arms
    if (this.switchClosed && !this.enabled && this.debounceSince !== null &&
        elapsed(this.ms, this.debounceSince) >= 50) this.enabled = true;
    if (this.imuCalibratingUntil !== null && elapsed(this.ms, this.imuCalibratingUntil) < 0x80000000) {
      this.imuCalibratingUntil = null;
      this.imuCalibrated = this.imuValid;
    }
    this.pitchRate = 0;
    this.pulses = [0, 0];
    if (!this.enabled) {           // switch open: everything off, faults cleared
      this.drive = 0; this.fault = 0; this.calStep = 0; this.commandMs = null;
    } else if (!this.active || !this.armed) {
      if (this.drive === 4) { this.drive = 5; this.fault = 6; this.calStep = 0; }
      else if (this.drive !== 5) this.drive = 0;
    } else if (Math.abs(this.pitch) > 40) {   // firmware PITCH_TRIP_DEG
      this.drive = 5; this.fault = 7; this.calStep = 0;
    } else if (this.drive === 5) {
      // latched
    } else if (this.drive === 4) {
      this.calibrationTick(dt);
    } else if (!this.cal.valid) {
      this.drive = 0;
    } else if (this.commandMs === null || elapsed(this.ms, this.commandMs) > 500) {
      this.drive = 1;
    } else {
      // Positional servos: the commanded angle ramps toward the target at the
      // ramp speed and the model follows it; the signal is held at the target.
      const error = this.target - this.pitch;
      const step = this.speed * dt;
      const move = Math.abs(error) <= step ? error : Math.sign(error) * step;
      this.pitchRate = move / dt;
      this.pitch += move;
      const c = this.cal;
      this.pulses = [Math.round(c.centerL + c.signL * c.usPerDegL * this.pitch),
        Math.round(c.centerR + c.signR * c.usPerDegR * this.pitch)];
      this.drive = Math.abs(error) <= step ? 3 : 2;
    }
    if (this.reportPending) { this.report(); this.reportPending = false; }
    if (this.ms % this.telemetryMs === 0) this.telemetry();
  }

  calibrationTick(dt) {
    // The steps of the requested mode, 400 ms each; the model wiggles a few
    // degrees and returns. Not a model of the real probe sequence.
    if (elapsed(this.ms, this.calStart) > 90000) { this.drive = 5; this.fault = 8; this.calStep = 0; return; }
    if (this.calStep === 3 || this.calStep === 4) {
      this.pitchRate = this.calStep === 3 ? 8 : -8;
      this.pitch += this.pitchRate * dt;
    }
    if (elapsed(this.ms, this.calStepUntil) >= 0x80000000) return;
    if (this.calStep === 3 && this.calMode === 0 && !this.backdrive) {
      this.drive = 5; this.fault = 3; this.calStep = 0;     // NO_ROTATION, nothing saved
      this.reportPending = true;
      return;
    }
    const next = this.calSequence[this.calSequence.indexOf(this.calStep) + 1];
    if (next !== undefined) { this.calStep = next; this.calStepUntil = (this.ms + 400) % UINT32; return; }
    const c = { ...this.cal };
    if (this.calMode === 0) Object.assign(c, FULL_CAL);
    if (this.calMode === 1) Object.assign(c, LEFT_CAL);
    if (this.calMode === 2) Object.assign(c, RIGHT_CAL);
    c.valid = c.haveL && c.haveR;
    this.cal = c;
    this.calStep = 0;
    this.drive = c.valid ? 1 : 0;
    this.commandMs = null;
    this.reportPending = true;
  }

  telemetry() {
    const flags = (this.imuValid ? 0 : 1) | (this.imuCalibrated ? 0 : 2) | (this.enabled ? 0 : 4) |
      (this.lastHostMs !== null && elapsed(this.ms, this.lastHostMs) <= 1500 ? 0 : 8) |
      (this.armed ? 0 : 1024) | (this.cal.valid ? 0 : 4096) | (this.pulses[0] ? 8192 : 0);
    const state = !this.enabled ? 0 : this.imuCalibratingUntil !== null ? 1 :
      !this.imuValid || !this.imuCalibrated ? 2 : 3;
    const f = (value, places = 3) => Number(value.toFixed(places));
    this.emit(['D', this.seq >>> 0, this.ms >>> 0, state, Number(!this.enabled), Number(this.imuValid),
      Number(this.imuCalibrated), Number(this.imuCalibratingUntil !== null), f(this.pitch), 0,
      f(this.pitchRate), 0, Number(!(flags & 8)), 0, this.errors, flags, Number(this.armed),
      this.drive, Number(this.cal.valid), this.calStep, this.fault, f(clamp(this.target, -30, 30), 2),
      this.pulses[0], this.pulses[1], f(this.speed, 1), this.calMode].join(','));
    this.seq = (this.seq + 1) >>> 0;
  }

  report() {
    const c = this.cal;
    const r = value => value.toFixed(1);
    this.emit(['W', 3, Number(c.valid), Number(c.haveL), Number(c.haveR), r(c.centerL), c.usPerDegL.toFixed(2),
      c.signL, r(c.centerR), c.usPerDegR.toFixed(2), c.signR, 30].join(','));
  }

  receive(line) {
    const fields = String(line).replace(/\r?\n$/, '').split(',');
    // Servo calibration only on the explicit word (firmware: parseBenchCal).
    if (fields[0] === 'BENCH_CAL_UNCOUPLED') fields[0] = 'A';
    else if (fields[0] === 'A') fields[0] = 'A?';
    const [verb, idText] = fields;
    const id = /^[1-9]\d{0,4}$/.test(idText ?? '') ? Number(idText) : 0;
    const reject = code => { this.errors++; this.emit(`E,${id},${code}`); };
    if (!id || id > 65535) { reject('ID'); return; }
    const expected = { Q: 2, P: 2, C: 2, A: 2, X: 2, S: 3, G: 3, L: 4 }[verb];
    if (!expected) { reject('VERB'); return; }
    if (fields.length !== expected && !(verb === 'A' && fields.length === 3)) { reject('FRAME'); return; }
    if (verb === 'A' && fields.length === 3 && !/^[0-3]$/.test(fields[2])) { reject('RANGE'); return; }
    this.lastHostMs = this.ms;
    if (verb === 'C') {
      if (this.enabled || this.switchClosed) { reject('KILLED'); return; }
      this.imuCalibrated = false;
      this.imuCalibratingUntil = (this.ms + 2000) % UINT32;
    }
    if (verb === 'A') {
      if (!this.enabled) { reject('SWITCH'); return; }
      if (!this.armed) { reject('ARM'); return; }
      if (!this.active) { reject('IMU'); return; }
      if (Math.abs(this.pitch) > 18) { reject('LEVEL'); return; }
      const mode = fields.length === 3 ? Number(fields[2]) : 0;
      if (mode === 3 && !(this.cal.haveL && this.cal.haveR)) { reject('PAIR'); return; }
      // As the firmware: a servo never measured starts within ±3° of level.
      const unmeasured = (mode !== 2 && !this.cal.haveL) || (mode !== 1 && !this.cal.haveR);
      if (unmeasured && Math.abs(this.pitch) > 3) { reject('NEAR_LEVEL'); return; }
      if (this.drive === 4) { reject('BUSY'); return; }
      this.calMode = mode;
      this.calSequence = [1, 2, 3, 4, 5];
      this.drive = 4; this.fault = 0; this.calStep = 1; this.commandMs = null;
      this.calStart = this.ms; this.calStepUntil = (this.ms + 400) % UINT32;
    }
    if (verb === 'S') {
      if (!NUMBER.test(fields[2]) || Math.abs(Number(fields[2])) > 90) { reject('RANGE'); return; }
      this.target = clamp(Number(fields[2]), -30, 30);
      this.commandMs = this.ms;
    }
    if (verb === 'X') {
      if (this.drive === 4) this.calStep = 0;
      this.commandMs = null;
      if (!(this.fault === 7 && Math.abs(this.pitch) > 40)) { this.fault = 0; this.drive = 0; }
    }
    if (verb === 'G') {
      const value = Number(fields[2]);
      if (!NUMBER.test(fields[2]) || value < 1 || value > 60) { reject('RANGE'); return; }
      this.speed = value;
    }
    this.emit(`K,${id},${verb}`);
    if (verb === 'Q') { this.emit(`I,ASRACS,6,B,${this.bootId},SERVO180`); this.emit('N,reset,POWERON'); this.telemetry(); this.reportPending = true; }
    if (verb === 'L') this.emit(`H,1,${this.bootId},1,1,256,1`);
  }
}

export default RigSimulator;
