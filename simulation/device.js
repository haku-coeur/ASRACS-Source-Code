import { PROTOCOL_VERSION } from '../dashboard/communication/protocol.js';
import { ENVELOPE } from './envelope.js';

// Simulated ASRACS controller shell: boot identity, switch debounce,
// calibration, fault injection, protocol v2 framing and Demo inputs. It has
// no flight model of its own; PhysicsDevice (physics-device.js) adds the
// generic force model, envelope monitor and advisory used by the Demo. The
// legacy ASCS kinematic model that used to live here was retired in 0.7.1.
// Nothing here can reach hardware or override a physical switch.
let nextBootId = 1;
const UINT32 = 0x100000000;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const elapsed = (now, then) => (now - then + UINT32) % UINT32;

export class SimulationDevice {
  constructor({ intervalMs = 100, telemetryMs = 100 } = {}) {
    if (!Number.isInteger(intervalMs) || intervalMs < 10) throw new RangeError('intervalMs');
    if (!Number.isInteger(telemetryMs) || telemetryMs < 10 || telemetryMs % 10 !== 0)
      throw new RangeError('telemetryMs');
    this.intervalMs = intervalMs;
    this.telemetryMs = telemetryMs;
    this.timer = null;
    this.onLine = null;
    this.reset();
  }

  reset() {
    this.bootId = nextBootId++ >>> 0;
    this.ms = 0;
    this.stepRemainder = 0;
    this.telemetryRemainder = 0;
    this.seq = 0;
    this.killed = true;
    this.switchLow = false;
    this.lowSince = null;
    this.sensorValid = true;
    this.calibrated = true; // Simulated level sensor is explicitly synthetic.
    this.calibratingSince = null;
    this.faults = { sensor: false, telemetry: false, link: false };
    this.lastHostMs = null;
    this.config = { gamma: 0, targetPitch: 0, targetAlt: 1000, speed: 90,
      throttle: 0.4, protection: true };
    this.altitude = 1000;
    this.speed = 90;
    this.vs = 0;
    this.pitch = 0;
    this.roll = 0;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.attitudeInjected = false;
    this.demoCommand = null;
    this.demoGust = 0;
    this.recovery = 0;
    this.envelope = ENVELOPE.NOT_EVALUATED;
    this.drops = 0;
    this.errors = 0;
    this.emitIdentity();
    this.emitTelemetry();
  }

  start(onLine) {
    if (typeof onLine !== 'function') throw new TypeError('onLine must be a function');
    this.stop();
    this.onLine = onLine;
    this.emitIdentity();
    this.emitTelemetry();
    this.timer = setInterval(() => this.step(this.intervalMs), this.intervalMs);
  }

  stop() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.onLine = null;
  }

  emit(line) { if (this.onLine) this.onLine(`${line}\n`); }
  emitIdentity() { this.emit(`I,ASRACS,${PROTOCOL_VERSION},B,${this.bootId},INHIBITED`); }

  // Shared T framing. Subclasses supply the model AoA and load factor; the
  // shell has no model, so it reports zeros with the envelope not evaluated.
  telemetryModel() { return { aoaDeg: 0, loadFactor: 0 }; }
  emitTelemetry() {
    if (!this.config) return;
    if (this.faults.telemetry) { this.drops = (this.drops + 1) >>> 0; return; }
    const state = this.killed ? 0 : this.calibratingSince !== null ? 1 :
      !this.sensorValid || !this.calibrated ? 2 : 3;
    const link = !this.faults.link && this.lastHostMs !== null &&
      elapsed(this.ms, this.lastHostMs) <= 1500 ? 1 : 0;
    const f = value => Number(value.toFixed(3));
    const model = this.telemetryModel();
    if (!model) return;
    const fields = [this.seq >>> 0, this.ms >>> 0, state, Number(this.killed),
      Number(this.sensorValid), Number(this.calibrated), f(this.pitch), f(this.roll),
      f(clamp(model.aoaDeg, -200, 200)), f(this.pitchRate), f(this.rollRate), link,
      Number(this.config.protection), this.config.targetPitch, this.config.targetAlt,
      f(this.speed), f(this.altitude), f(clamp(this.vs, -10000, 10000)), this.config.throttle,
      this.recovery, this.drops >>> 0, this.errors >>> 0,
      Number(this.calibratingSince !== null), this.config.gamma,
      this.envelope >>> 0, f(clamp(model.loadFactor, -20, 20))];
    this.emit(`T,${fields.join(',')}`);
    this.seq = (this.seq + 1) >>> 0;
  }

  setFault(name, value) {
    if (name !== 'sensor' && name !== 'telemetry' && name !== 'link') throw new RangeError('unknown fault');
    if (typeof value !== 'boolean') throw new TypeError('fault value must be boolean');
    if (name === 'link') {
      this.faults.link = value;
      this.emitTelemetry();
      return;
    }
    this.faults[name] = value;
    if (name === 'sensor') {
      this.sensorValid = !value;
      if (value && this.calibratingSince !== null) this.failCalibration();
    }
    this.emitTelemetry();
  }

  setSwitch(killed) {
    if (typeof killed !== 'boolean') throw new TypeError('killed must be boolean');
    this.switchLow = !killed;
    if (killed) { this.killed = true; this.lowSince = null; }
    else if (this.lowSince === null) this.lowSince = this.ms;
    this.emitTelemetry();
  }

  setAttitude({ pitch = this.pitch, roll = this.roll,
    pitchRate = this.pitchRate, rollRate = this.rollRate } = {}) {
    for (const value of [pitch, roll, pitchRate, rollRate])
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError('finite attitude required');
    this.pitch = clamp(pitch, -180, 180);
    this.roll = clamp(roll, -180, 180);
    this.pitchRate = clamp(pitchRate, -2000, 2000);
    this.rollRate = clamp(rollRate, -2000, 2000);
    this.attitudeInjected = true;
    if (this.calibratingSince !== null &&
      (Math.abs(pitchRate) > 3 || Math.abs(rollRate) > 3 ||
       Math.abs(pitch) > 7 || Math.abs(roll) > 7)) this.failCalibration();
    this.emitTelemetry();
  }

  // Local demonstration controls. Web Serial and the physical firmware expose
  // no corresponding commands.

  // Demo-only simulated control law (AoA limiting). Hazard flags are not
  // affected; the wire protocol cannot switch this off on hardware.
  setDemoProtection(enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('protection must be boolean');
    this.config = { ...this.config, protection: enabled };
    this.emitTelemetry();
  }

  setDemoCommand({ pitchOffset = 0, rollTarget = 0 } = {}) {
    if (![pitchOffset, rollTarget].every(Number.isFinite) ||
        pitchOffset < -20 || pitchOffset > 20 || rollTarget < -30 || rollTarget > 30)
      throw new RangeError('demo command');
    this.demoCommand = { pitchOffset, rollTarget };
    this.attitudeInjected = false;
  }

  clearDemoCommand() {
    this.demoCommand = null;
    this.demoGust = 0;
    this.attitudeInjected = false;
  }

  setDemoGust(degrees = 9) {
    if (!Number.isFinite(degrees) || Math.abs(degrees) > 20) throw new RangeError('demo gust');
    if (!this.demoCommand) this.setDemoCommand();
    this.demoGust = clamp(this.demoGust + degrees, -20, 20);
  }

  failCalibration() {
    this.calibratingSince = null;
    this.calibrated = false;
    this.errors = (this.errors + 1) >>> 0;
  }

  step(ms) {
    if (!Number.isFinite(ms) || ms < 0 || ms > 60000) throw new RangeError('step ms');
    this.stepRemainder += ms;
    while (this.stepRemainder >= 10) {
      this.stepRemainder -= 10;
      this.ms = (this.ms + 10) % UINT32;
      if (this.switchLow && this.killed && this.lowSince !== null &&
          elapsed(this.ms, this.lowSince) >= 50) this.killed = false;
      if (this.calibratingSince !== null && !this.killed) this.failCalibration();
      if (this.calibratingSince !== null &&
          elapsed(this.ms, this.calibratingSince) >= 2000) {
        this.calibratingSince = null;
        this.calibrated = this.sensorValid;
        if (!this.calibrated) this.errors = (this.errors + 1) >>> 0;
      }
      this.integrate(0.01);
      this.telemetryRemainder += 10;
      if (this.telemetryRemainder >= this.telemetryMs) {
        this.telemetryRemainder = 0;
        this.emitTelemetry();
      }
    }
  }

  // The shell holds attitude and reports no advisory. PhysicsDevice overrides.
  integrate() {
    this.recovery = 0;
    this.envelope = ENVELOPE.NOT_EVALUATED;
    if (!this.attitudeInjected) this.pitchRate = this.rollRate = 0;
  }

  send(line) {
    if (typeof line !== 'string' || line.length > 97 || /[^\x20-\x7e\r\n]/.test(line)) {
      this.reject(0, 'FRAME'); return;
    }
    const raw = line.replace(/\r?\n$/, '');
    if (!raw || raw.length > 96 || /[\r\n]/.test(raw)) { this.reject(0, 'FRAME'); return; }
    const fields = raw.split(',');
    const id = /^(?:[1-9]\d{0,4})$/.test(fields[1] ?? '') ? Number(fields[1]) : 0;
    if (!id || id > 65535) { this.reject(0, 'ID'); return; }
    const [verb] = fields;
    if (!['Q', 'P', 'C', 'V'].includes(verb)) { this.reject(id, 'VERB'); return; }
    if (fields.length !== (verb === 'V' ? 8 : 2)) { this.reject(id, 'FRAME'); return; }
    let config;
    if (verb === 'V') {
      const nums = fields.slice(2).map(value => {
        if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return NaN;
        return Number(value);
      });
      const ranges = [[-20,20],[-10,25],[0,10000],[0,300],[0,1],[1,1]];
      // Protocol v2: protection=0 is refused exactly as the firmware does.
      if (nums.some((n, i) => !Number.isFinite(n) || n < ranges[i][0] || n > ranges[i][1]) ||
          nums[5] !== 1) { this.reject(id, 'RANGE'); return; }
      config = { gamma: nums[0], targetPitch: nums[1], targetAlt: nums[2],
        speed: nums[3], throttle: nums[4], protection: true };
    }
    if (verb === 'C' && !this.killed) { this.reject(id, 'KILLED'); return; }
    if (verb === 'C' && this.calibratingSince !== null) { this.reject(id, 'BUSY'); return; }
    this.lastHostMs = this.ms;
    if (verb === 'V') {
      this.config = config;
      this.speed = config.speed;
      this.recovery = 0;
    }
    if (verb === 'C') { this.calibrated = false; this.calibratingSince = this.ms; }
    this.emit(`K,${id},${verb}`);
    if (verb === 'Q') this.emitIdentity();
    if (verb === 'Q' || verb === 'V' || verb === 'C') this.emitTelemetry();
  }

  reject(id, code) {
    this.errors = (this.errors + 1) >>> 0;
    this.emit(`E,${id},${code}`);
  }
}

export default SimulationDevice;
