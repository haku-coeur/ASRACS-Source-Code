import { SimulationDevice } from './device.js';
import { createFlightState, stepFlight, stepAttitude, trimFlight, specificEnergy, FLIGHT_PROFILE } from './flight-physics.js';
import { evaluateEnvelope, ENVELOPE } from './envelope.js';
import { createAdvisory, advanceAdvisory } from './advisory.js';

// Browser-only force-model adapter. It shares the Version B framing and
// switch/fault lifecycle with SimulationDevice, but never runs on the ESP32.
// Hazard detection (envelope flags) is always evaluated while armed, exactly
// as on the ESP32. The Demo "protection" setting only switches the simulated
// AoA-limiting control law.
//
// Connected mode runs this same engine in hardware-in-the-loop mode
// (setHardwareMode): the attitude dynamics produce a *commanded* pitch that the
// ESP32's MG90S 360 servos follow, and the flight model, AoA and envelope use
// the rig's *measured* MPU6050 pitch. The physical switch arms the engine.
// Roll stays virtual: the Version B rig has no roll axis.
export const RIG_PITCH_LIMIT_DEG = 30;  // firmware drive::PITCH_LIMIT_DEG (plan B)
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const finiteRange = (value, low, high, name) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high)
    throw new RangeError(`${name} must be within ${low}..${high}`);
  return value;
};

export class PhysicsDevice extends SimulationDevice {
  reset() {
    this.flightState = null;
    this.groundContact = false;
    this.attitudeMoment = null;
    this.envelope = ENVELOPE.NOT_EVALUATED;
    this.advisory = createAdvisory();
    this.hardware ??= false;
    this.commandPitch = this.commandPitchRate = 0;
    this.measuredPitch = this.measuredPitchRate = 0;
    this.measuredValid = false;
    this.rigArmed = false;
    super.reset();
    this.flightState = createFlightState();
    this.trim(); // deterministic 90 kt / 1,000 ft level reference
  }

  syncFlight() {
    if (!this.flightState) return;
    this.speed = this.flightState.speedKt;
    this.altitude = this.flightState.altitudeFt;
    // The v1 wire field is bounded. The full physical value stays in diagnostics.
    this.vs = clamp(this.flightState.verticalSpeedFpm, -10000, 10000);
  }

  // Hardware-in-the-loop for Connected mode. While enabled, the engine is armed
  // only through setRigState (the physical switch and rig readiness), and its
  // pitch is the rig's measured pitch.
  setHardwareMode(enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('hardware mode must be boolean');
    this.hardware = enabled;
    this.commandPitch = this.pitch;
    this.commandPitchRate = 0;
    this.measuredPitch = this.pitch;
    this.measuredPitchRate = 0;
    this.measuredValid = !enabled;
    this.rigArmed = false;
    if (enabled) { super.setSwitch(true); this.resetAdvisory(0); super.setFault('sensor', true); }
    else super.setFault('sensor', false);
    return this;
  }

  // Latest rig frame: measured pitch (deg), its rate, whether it is valid, and
  // whether the rig is armed to follow (switch closed and cycled, IMU ready,
  // servos calibrated, no fault).
  setRigState({ pitchDeg, pitchRateDps = 0, valid, armed } = {}) {
    if (!this.hardware) throw new Error('setRigState requires hardware mode');
    const usable = valid === true && Number.isFinite(pitchDeg) && Number.isFinite(pitchRateDps);
    if (usable) {
      this.measuredPitch = clamp(pitchDeg, -30, 45);
      this.measuredPitchRate = clamp(pitchRateDps, -2000, 2000);
    }
    if (usable !== this.measuredValid) {
      this.measuredValid = usable;
      super.setFault('sensor', !usable);
    }
    const nextArmed = usable && armed === true;
    if (nextArmed !== this.rigArmed) {
      this.rigArmed = nextArmed;
      if (!nextArmed) this.setSwitch(true);
      else { this.commandPitch = this.measuredPitch; this.commandPitchRate = 0; super.setSwitch(false); }
    }
  }

  // Pitch the rig should be at now (deg), clamped to its +/-30 degree range.
  rigTarget() {
    return clamp(this.hardware ? this.commandPitch : this.pitch, -RIG_PITCH_LIMIT_DEG, RIG_PITCH_LIMIT_DEG);
  }

  // After a reset of the commanded attitude, the rig moves there; the engine's
  // own pitch remains the measured one.
  syncHardwareAttitude() {
    if (!this.hardware) return;
    this.commandPitch = clamp(this.pitch, -RIG_PITCH_LIMIT_DEG, RIG_PITCH_LIMIT_DEG);
    this.commandPitchRate = 0;
    this.pitch = this.measuredPitch;
    this.pitchRate = this.measuredPitchRate;
  }

  resetAdvisory(recovery = 0) {
    this.advisory = { ...createAdvisory(), recovery };
    this.recovery = recovery;
  }

  armedAndValid() {
    return !this.killed && this.sensorValid && this.calibrated &&
      this.calibratingSince === null && !this.groundContact;
  }

  refreshEnvelope(previous = 0) {
    this.envelope = this.armedAndValid() && this.flightState
      ? evaluateEnvelope(this.flightState, this.pitch, this.roll, previous)
      : ENVELOPE.NOT_EVALUATED;
  }

  getDiagnostics() {
    const state = this.flightState;
    if (!state) return null;
    const rho = state.rhoKgM3;
    const stallSpeedKt = state.stallSpeedKt;
    const energy = specificEnergy(state);
    const integrating = !this.killed && this.sensorValid && this.calibrated &&
      this.calibratingSince === null && !this.groundContact &&
      state.altitudeFt > 0 && state.altitudeFt < 10000 &&
      state.speedKt > 0 && state.speedKt < 300;
    return { hardware: this.hardware, commandPitchDeg: this.rigTarget(),
      measuredPitchDeg: this.hardware ? this.measuredPitch : null,
      densityKgM3: rho, loadFactor: state.loadFactor,
      stallSpeedKt, turnStallSpeedKt: state.turnStallSpeedKt, vneKt: FLIGHT_PROFILE.vneKt,
      envelope: this.envelope, liftN: state.liftN, dragN: state.dragN,
      thrustN: state.thrustN, weightN: state.weightN,
      flightPathDeg: state.gammaDeg, aoaDeg: state.AoADeg,
      speedKt: state.speedKt, altitudeFt: state.altitudeFt,
      verticalSpeedFpm: state.verticalSpeedFpm, throttle: this.config.throttle,
      stalled: state.stalled, groundContact: this.groundContact,
      ceilingContact: state.altitudeFt >= 10000,
      dynamicPressurePa: state.dynamicPressurePa,
      projectedLiftRatio: state.projectedLiftRatio,
      cl: state.cl, cd: state.cd,
      alongPathAccelerationMps2: state.alongPathAccelerationMps2,
      normalAccelerationMps2: state.normalAccelerationMps2,
      pitchSurfaceCommand: integrating ? this.attitudeMoment?.pitchCommand ?? null : null,
      rollSurfaceCommand: integrating ? this.attitudeMoment?.rollCommand ?? null : null,
      pitchMomentNm: integrating ? this.attitudeMoment?.pitchMomentNm ?? null : null,
      rollMomentNm: integrating ? this.attitudeMoment?.rollMomentNm ?? null : null,
      specificEnergyJPerKg: energy?.specificEnergyJPerKg ?? null,
      netSpecificPowerWPerKg: integrating ? energy?.netSpecificPowerWPerKg ?? null : null };
  }

  setPhysicsInputs(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('physics patch');
    const limits = { gamma: [-20,20], targetPitch: [-10,25], targetAlt: [0,10000], throttle: [0,1] };
    if (Object.keys(patch).some(key => key !== 'protection' && !(key in limits)))
      throw new RangeError('unknown physics input');
    const next = { ...this.config };
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'protection') {
        if (typeof value !== 'boolean') throw new TypeError('protection must be boolean');
      } else finiteRange(value, ...limits[key], key);
      next[key] = value;
    }
    this.config = next;
    this.attitudeMoment = null;
    this.flightState = stepFlight(this.flightState,
      { pitchDeg: clamp(this.pitch, -30, 45), bankDeg: clamp(this.roll, -60, 60),
        throttle: this.config.throttle }, 0);
    this.emitTelemetry();
    return { ...this.config };
  }

  setInitialConditions({ speed = this.speed, altitude = this.altitude,
    gamma = this.config.gamma } = {}) {
    finiteRange(speed, 0, 300, 'speed');
    finiteRange(altitude, 0, 10000, 'altitude');
    finiteRange(gamma, -20, 20, 'gamma');
    this.config = { ...this.config, speed, gamma };
    this.attitudeMoment = null;
    this.flightState = stepFlight(createFlightState({ speedKt: speed,
      altitudeFt: altitude, gammaDeg: gamma }),
      { pitchDeg: clamp(this.pitch, -30, 45), bankDeg: clamp(this.roll, -60, 60),
        throttle: this.config.throttle }, 0);
    // This point-mass model has no takeoff/ground-roll mechanics. Starting
    // at zero is contact; raise initial altitude to resume a flight trial.
    this.groundContact = altitude === 0;
    this.resetAdvisory(this.groundContact ? 4 : 0);
    this.syncFlight();
    this.emitTelemetry();
    return this.getDiagnostics();
  }

  setScenarioConditions({ speed, altitude, gamma = 0,
    targetPitch = 0, throttle = 0.6 } = {}) {
    finiteRange(speed, 0, 300, 'speed');
    finiteRange(altitude, 0, 10000, 'altitude');
    finiteRange(gamma, -20, 20, 'gamma');
    finiteRange(targetPitch, -10, 25, 'targetPitch');
    finiteRange(throttle, 0, 1, 'throttle');
    this.config = { ...this.config, speed, gamma, targetPitch,
      targetAlt: altitude, throttle };
    this.attitudeMoment = null;
    this.pitch = targetPitch;
    this.roll = this.pitchRate = this.rollRate = 0;
    this.demoGust = 0;
    this.demoCommand = { pitchOffset: 0, rollTarget: 0 };
    this.flightState = stepFlight(createFlightState({ speedKt: speed,
      altitudeFt: altitude, gammaDeg: gamma }),
      { pitchDeg: this.pitch, bankDeg: 0, throttle }, 0);
    this.groundContact = altitude === 0;
    this.resetAdvisory(this.groundContact ? 4 : 0);
    this.syncHardwareAttitude();
    this.syncFlight();
    this.emitTelemetry();
  }

  setScenarioSpeed(speed, { emit = true } = {}) {
    finiteRange(speed, 0, 300, 'speed');
    // In Physics mode a speed change is an explicit initial-condition reset,
    // never a hidden scripted +kt/s input.
    this.setInitialConditions({ speed });
    return true;
  }

  trim() {
    const trim = trimFlight(this.speed, this.altitude);
    if (!trim.feasible) return false;
    this.config = { ...this.config, targetPitch: trim.pitchDeg,
      throttle: trim.throttle, gamma: 0 };
    this.attitudeMoment = null;
    this.pitch = trim.pitchDeg;
    this.roll = this.pitchRate = this.rollRate = 0;
    this.demoGust = 0;
    this.demoCommand = { pitchOffset: 0, rollTarget: 0 };
    this.flightState = stepFlight(createFlightState({ speedKt: this.speed,
      altitudeFt: this.altitude, gammaDeg: 0 }),
      { pitchDeg: this.pitch, bankDeg: 0, throttle: trim.throttle }, 0);
    this.groundContact = this.altitude === 0;
    this.resetAdvisory(this.groundContact ? 4 : 0);
    this.syncHardwareAttitude();
    this.syncFlight();
    this.emitTelemetry();
    return this.getDiagnostics();
  }

  setSwitch(killed) {
    if (killed === true) {
      this.resetAdvisory(0);
      this.vs = 0;
      this.envelope = ENVELOPE.NOT_EVALUATED;
    }
    super.setSwitch(killed);
  }

  setAttitude({ pitch = this.pitch, roll = this.roll,
    pitchRate = this.pitchRate, rollRate = this.rollRate } = {}) {
    for (const value of [pitch, roll, pitchRate, rollRate])
      if (typeof value !== 'number' || !Number.isFinite(value))
        throw new RangeError('finite attitude required');
    this.pitch = clamp(pitch, -30, 45);
    this.attitudeMoment = null;
    this.roll = clamp(roll, -60, 60);
    this.pitchRate = clamp(pitchRate, -2000, 2000);
    this.rollRate = clamp(rollRate, -2000, 2000);
    this.attitudeInjected = true;
    if (this.calibratingSince !== null &&
        (Math.abs(pitchRate) > 3 || Math.abs(rollRate) > 3 ||
          Math.abs(pitch) > 7 || Math.abs(roll) > 7)) this.failCalibration();
    this.flightState = stepFlight(this.flightState,
      { pitchDeg: this.pitch, bankDeg: this.roll, throttle: this.config.throttle }, 0);
    this.emitTelemetry();
  }

  integrate(seconds) {
    this.attitudeMoment = null;
    const hardware = this.hardware && !this.attitudeInjected;
    if (hardware) { this.pitch = this.measuredPitch; this.pitchRate = this.measuredPitchRate; }
    if (!this.killed && this.sensorValid && this.calibrated &&
        this.calibratingSince === null && !this.groundContact && !this.attitudeInjected) {
      const path = this.flightState?.gammaDeg ?? 0;
      const requested = this.config.targetPitch + (this.demoCommand?.pitchOffset ?? 0) + this.demoGust;
      const pitchTarget = this.recovery === 4 ? 0 :
        this.recovery === 2 ? Math.min(path + 5, requested) :
        this.config.protection ? Math.min(path + 12, requested) : requested;
      const rollTarget = this.recovery === 2 ? 0 : (this.demoCommand?.rollTarget ?? 0);
      const motion = stepAttitude({ speedKt: this.flightState.speedKt,
        altitudeFt: this.flightState.altitudeFt,
        pitchDeg: hardware ? this.commandPitch : this.pitch, rollDeg: this.roll,
        pitchRateDegPerSec: hardware ? this.commandPitchRate : this.pitchRate,
        rollRateDegPerSec: this.rollRate },
      { targetPitchDeg: clamp(pitchTarget, hardware ? -RIG_PITCH_LIMIT_DEG : -30,
        hardware ? RIG_PITCH_LIMIT_DEG : 45), targetRollDeg: rollTarget }, seconds);
      if (hardware) {
        // The servos are told where to go; the flight uses where the rig is.
        this.commandPitch = clamp(motion.pitchDeg, -RIG_PITCH_LIMIT_DEG, RIG_PITCH_LIMIT_DEG);
        this.commandPitchRate = motion.pitchRateDegPerSec;
      } else {
        this.pitch = motion.pitchDeg;
        this.pitchRate = motion.pitchRateDegPerSec;
      }
      this.roll = motion.rollDeg;
      this.rollRate = motion.rollRateDegPerSec;
      this.attitudeMoment = motion;
      this.demoGust *= Math.exp(-seconds / 0.9);
    } else if (!this.attitudeInjected) {
      if (hardware) { this.commandPitch = this.measuredPitch; this.commandPitchRate = 0; this.rollRate = 0; }
      else this.pitchRate = this.rollRate = 0;
      this.demoGust *= Math.exp(-seconds / 0.9);
    }
    if (this.killed || !this.sensorValid || !this.calibrated || this.calibratingSince !== null) {
      this.resetAdvisory(0);
      this.vs = 0;
      this.envelope = ENVELOPE.NOT_EVALUATED;
      this.flightState = { ...stepFlight(this.flightState,
        { pitchDeg: this.pitch, bankDeg: this.roll, throttle: this.config.throttle }, 0),
        verticalSpeedFpm: 0 };
      return;
    }
    if (this.groundContact) {
      this.resetAdvisory(4); this.vs = 0; this.envelope = ENVELOPE.NOT_EVALUATED; return;
    }
    this.flightState = stepFlight(this.flightState,
      { pitchDeg: clamp(this.pitch, -30, 45), bankDeg: clamp(this.roll, -60, 60),
        throttle: this.config.throttle }, seconds);
    this.syncFlight();
    if (this.altitude === 0) {
      this.groundContact = true;
      this.resetAdvisory(4);
      this.vs = 0;
      this.envelope = ENVELOPE.NOT_EVALUATED;
      return;
    }
    this.refreshEnvelope(this.envelope & ENVELOPE.NOT_EVALUATED ? 0 : this.envelope);
    const demand = this.demoCommand ?
      this.config.targetPitch + this.demoCommand.pitchOffset - this.flightState.gammaDeg : -Infinity;
    // Demo protection limiting the stick demand is a WARNING, with 1 deg hysteresis.
    const limiting = !!this.demoCommand && this.config.protection &&
      (demand >= 12 || (this.recovery === 1 && demand >= 11));
    this.advisory.recovery = this.recovery;
    this.recovery = advanceAdvisory(this.advisory, this.envelope, this.flightState, this.roll,
      this.config.targetAlt, this.ms, { controlLaw: this.config.protection, limiting });
  }

  // T.aoa is the model AoA (bank-corrected, evolving path) exactly as the
  // ESP32 reports it in protocol v2. T.gamma remains the setup value; the
  // actual path is getDiagnostics().flightPathDeg.
  telemetryModel() {
    return this.flightState
      ? { aoaDeg: this.flightState.AoADeg, loadFactor: this.flightState.loadFactor } : null;
  }

  send(line) {
    const previousConfig = this.config;
    super.send(line);
    // V is an explicit full configuration request in the shared protocol.
    // Physics UI uses field-specific setters so an unrelated edit never
    // reinitializes evolving airspeed through a stale V snapshot.
    if (this.config !== previousConfig) this.setInitialConditions({ speed: this.config.speed,
      altitude: this.altitude, gamma: this.config.gamma });
  }
}

export default PhysicsDevice;
