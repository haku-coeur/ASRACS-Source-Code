// Pure state-to-presentation rules for the cockpit sidebar. No DOM access, so
// every System mode and advisory label is unit-tested
// (dashboard/test/presentation.test.mjs). app.js gathers the context and applies
// the returned text and tones to the page.
import { ENVELOPE, describeEnvelope } from '../../simulation/envelope.js';
import { DRIVE_FAULTS, CAL_STEPS } from '../communication/protocol.js';

// Rig diagnostic bits (D.flags) that make an otherwise ready rig "degraded".
export const DEGRADED_FLAGS = Object.freeze([
  [512, 'gyro-only attitude'], [2048, 'recovered from an abnormal reset'],
]);

const evaluated = flags => Number.isInteger(flags) && !(flags & ENVELOPE.NOT_EVALUATED);

/**
 * @typedef {object} RigContext
 * @property {boolean} attached    a serial port is open
 * @property {boolean} compatible  a rig protocol v3 identity has been received
 * @property {boolean} fresh       rig D telemetry newer than 1 s
 * @property {object|null} d       latest parsed rig D frame
 *
 * @typedef {object} PresentationContext
 * @property {'demo'|'connected'} mode
 * @property {boolean} attached       the Demo engine is running
 * @property {boolean} compatible     the engine identity has been received
 * @property {boolean} fresh          engine telemetry newer than the stale limit
 * @property {object|null} t          latest engine T frame (same engine in both modes)
 * @property {boolean} [groundContact] the engine is latched on the ground
 * @property {RigContext} [rig]       Connected mode: the ESP32 servo rig
 */

// Operating mode of the whole system, independent of the flight advisory.
export function systemMode(ctx) {
  if (ctx.mode === 'connected') return rigSystemMode(ctx);
  const { mode, attached, compatible, fresh, t } = ctx;
  const demo = mode === 'demo';
  if (!attached) return { mode: 'disconnected', label: 'Disconnected', detail: 'No device or simulation attached.' };
  if (!compatible || !t) return { mode: 'initializing', label: 'Initializing', detail: 'Reading identity and state.' };
  if (!fresh) return { mode: 'stale', label: 'Telemetry stale', detail: 'No valid frame for over 1 s; values are not current.' };
  if (t.calibrating) return { mode: 'calibrating', label: 'Calibrating', detail: 'Keep the rig still.' };
  if (t.killed) return { mode: 'standby', label: 'Standby', detail: demo ? 'Demo parked.' : 'Physical switch open.' };
  if (t.state === 2 || !t.sensorValid || !t.calibrated)
    return { mode: 'fault', label: 'Fault', detail: 'IMU invalid or calibration required.' };
  const reasons = degradedReasons(ctx);
  if (reasons.length) return { mode: 'degraded', label: 'Degraded', detail: reasons.join(' · ') };
  return { mode: 'active', label: 'Active', detail: demo ? 'Simulated monitoring.' : 'Onboard monitoring.' };
}

export function degradedReasons({ mode, t, rig }) {
  const reasons = [];
  if (mode === 'connected' && rig?.d) {
    for (const [bit, label] of DEGRADED_FLAGS) if (rig.d.flags & bit) reasons.push(label);
    if (!rig.d.link) reasons.push('rig reports host heartbeat lost');
  }
  if (t && !evaluated(t.envelope)) reasons.push('envelope not evaluated');
  return reasons;
}

// Connected mode: the rig decides whether the engine may fly, because the
// physical switch, the IMU and the servos are all on the ESP32.
const CAL_TITLES = Object.freeze(['Servo calibration', 'Left servo calibration',
  'Right servo calibration', 'Pair check']);
function rigSystemMode(ctx) {
  const { rig } = ctx;
  if (!rig?.attached) return { mode: 'disconnected', label: 'Disconnected', detail: 'No ESP32 rig connected.' };
  if (!rig.compatible || !rig.d) return { mode: 'initializing', label: 'Initializing', detail: 'Reading rig identity and state.' };
  if (!rig.fresh) return { mode: 'stale', label: 'Telemetry stale', detail: 'No rig frame for over 1 s; the rig stops its servos.' };
  const d = rig.d;
  if (d.calibrating) return { mode: 'calibrating', label: 'Calibrating', detail: 'IMU calibration: keep the model still.' };
  if (d.drive === 4) return { mode: 'calibrating', label: 'Calibrating',
    detail: `${CAL_TITLES[d.calMode] ?? 'Servo calibration'}: ${CAL_STEPS[d.calStep] ?? 'running'}. Hands clear of the model.` };
  if (d.killed) return { mode: 'standby', label: 'Standby', detail: 'Physical switch open: servos unpowered.' };
  if (d.state === 2 || !d.sensorValid || !d.calibrated)
    return { mode: 'fault', label: 'Fault', detail: 'IMU invalid or calibration required.' };
  if (d.drive === 5) return { mode: 'fault', label: 'Servo fault', detail: `${DRIVE_FAULTS[d.fault] ?? 'fault'}.` };
  if (!d.servoCalibrated) {
    const w = rig.report;
    const detail = w?.haveL && !w.haveR ? 'Left servo done: calibrate the right servo in Settings.'
      : w?.haveR && !w.haveL ? 'Right servo done: calibrate the left servo in Settings.'
        : 'Calibrate the servos in Settings.';
    return { mode: 'setup', label: 'Setup required', detail };
  }
  if (!d.armed) return { mode: 'setup', label: 'Setup required', detail: 'Switch was closed at power-up: open it once to arm the servos.' };
  if (rig.held) return { mode: 'standby', label: 'Servos stopped', detail: 'Stopped from the dashboard. Resume servos in Settings to fly again.' };
  const reasons = degradedReasons(ctx);
  if (reasons.length) return { mode: 'degraded', label: 'Degraded', detail: reasons.join(' · ') };
  return { mode: 'active', label: 'Active', detail: `Rig follows the flight at up to ${d.speed}°/s.` };
}

// Stall cue for the alert sounds and the "Stall" label: the engine's model AoA
// is at or beyond the critical angle while protection is not recovering.
// The same engine runs in both modes, so the rule is mode-independent.
export function engineStall(t) {
  return !!t && !t.killed && t.sensorValid && t.calibrated &&
    evaluated(t.envelope) && (t.envelope & ENVELOPE.STALL) !== 0;
}

// Flight advisory pill. tone: 'stale' | 'standby' | 0 normal | 1 caution |
// 2 critical | 3 recovery.
export function flightPresentation(ctx) {
  const { mode, attached, compatible, fresh, t, groundContact = false } = ctx;
  if (!fresh) return { tone: 'stale', label: !attached ? 'Disconnected' : !compatible ? 'Verifying' : 'Telemetry stale',
    detail: 'Waiting for current device telemetry.' };
  if (t.calibrating) return { tone: 1, label: 'Calibrating', detail: 'Keep the rig still while the IMU calibrates.' };
  if (!t.sensorValid || !t.calibrated)
    return { tone: 2, label: 'IMU unavailable', detail: 'Check sensor health and calibration in Settings.' };
  const demo = mode === 'demo';
  // Parked or switch-open is standby, never a green "normal": nothing is
  // being monitored in that state.
  if (t.killed) return { tone: 'standby', label: 'Standby', detail: demo
    ? 'Browser flight model paused. Arm the Demo to integrate forces.'
    : 'Flight paused until the rig is armed and ready (see System).' };
  const hazards = describeEnvelope(t.envelope);
  const caution = hazards.length ? `Envelope caution: ${hazards.join(' · ')}.` : null;
  const rigNote = demo ? '' : ' The rig follows.';
  if (groundContact) return { tone: 3, label: 'Ground contact',
    detail: 'Set a positive starting altitude to resume flight. Trim at zero remains grounded.' };
  if (t.recovery === 4) return { tone: 3, label: 'Landing', detail: 'Virtual model at low altitude; landing advisory latched until reset.' };
  if (t.recovery === 3) return { tone: 3, label: 'Climb', detail: 'Recovery complete; virtual climb toward the target altitude.' };
  if (t.recovery === 2) return { tone: 3, label: 'Recovery',
    detail: `Stall: protection is lowering the nose and levelling the wings.${rigNote}` };
  if (engineStall(t)) return { tone: 2, label: 'Stall',
    detail: 'Generic model stalled with protection off. Release the stick, add speed or turn protection on.' };
  if (t.recovery === 1) return { tone: 1, label: 'Warning', detail: caution ?? 'Protection is limiting the AoA demand.' };
  return { tone: 0, label: 'Normal', detail: demo
    ? 'Use the sidestick to change pitch and bank.'
    : 'Use the sidestick: the rig pitches the model; roll, speed and altitude are virtual.' };
}

// Envelope annunciator content.
export function envelopeView({ mode, fresh, t }) {
  const flags = fresh && Number.isInteger(t?.envelope) ? t.envelope : null;
  const isEvaluated = flags !== null && evaluated(flags);
  const active = isEvaluated ? describeEnvelope(flags) : [];
  return {
    evaluated: isEvaluated,
    flags: isEvaluated ? flags : 0,
    active,
    basis: !fresh ? 'No current data' : !isEvaluated ? 'Not evaluated'
      : mode === 'demo' ? 'Browser model' : 'Engine · rig pitch',
    summary: !fresh ? 'Envelope state unknown: telemetry is not current.'
      : !isEvaluated ? 'Monitoring inactive: standby, calibration, sensor fault or ground contact.'
        : active.length ? `Active: ${active.join(' · ')}. Advisory only; no actuator authority.`
          : 'Within the generic model envelope. Speed, altitude and load factor are virtual.',
  };
}

// Labels for envelope bits newly raised between two frames (for the event
// log and the screen-reader announcement). Empty unless both are evaluated
// or the first evaluation raises bits.
export function raisedEnvelope(previous, current) {
  if (!evaluated(current)) return [];
  const before = evaluated(previous) ? previous : 0;
  return describeEnvelope(current & ~before);
}

// Sidestick: full deflection asks for this much nose up/down from trim and
// this much bank. app.js sends the same numbers to the engine.
export const STICK_RANGE = Object.freeze({ pitchDeg: 10, bankDeg: 25 });

// The line under the stick: what the stick is asking for, or why it does
// nothing right now. value: { pitch, roll } in -1..1, + = pull / right.
export function stickReadout(value, { active = true, mode = 'demo' } = {}) {
  if (!active) return mode === 'demo' ? 'Parked · press Arm to fly' : 'Paused until the rig is ready';
  const pitch = (value?.pitch ?? 0) * STICK_RANGE.pitchDeg;
  const bank = (value?.roll ?? 0) * STICK_RANGE.bankDeg;
  const parts = [];
  if (Math.abs(pitch) >= 0.5) parts.push(`Nose ${pitch > 0 ? 'up' : 'down'} ${Math.round(Math.abs(pitch))}°`);
  if (Math.abs(bank) >= 1) parts.push(`Bank ${bank > 0 ? 'right' : 'left'} ${Math.round(Math.abs(bank))}°`);
  return parts.length ? parts.join(' · ') : 'Centred';
}

// Why the Connected flight is paused, for the event log. rig: the same
// context systemMode() reads ({ fresh, d, held }).
export function rigPauseReason(rig) {
  const d = rig?.d;
  if (!rig?.fresh || !d) return 'rig telemetry stale';
  if (d.killed) return 'physical switch open';
  if (d.drive === 4) return 'servo calibration running';
  if (d.calibrating) return 'IMU calibration running';
  if (d.state !== 3 || !d.sensorValid || !d.calibrated) return 'IMU not ready';
  if (d.drive === 5) return `servo fault (${DRIVE_FAULTS[d.fault] ?? d.fault})`;
  if (!d.servoCalibrated) return 'servos not calibrated';
  if (!d.armed) return 'switch was closed at power-up: open it once';
  if (rig.held) return 'servos stopped from the dashboard';
  return 'rig not ready';
}

// Toolbar Calibrate button: does the calibration the rig can do right now.
// Switch open: the IMU (servos unpowered). Switch closed and armed: the
// servos, in the mode picked in Settings. action: 'imu' | 'servo' | null.
const SERVO_LABELS = ['Calibrate servos', 'Calibrate left', 'Calibrate right', 'Check pair'];
export function toolbarCalibration({ mode, rig, calMode = 0, busy = false } = {}) {
  const off = (label, title) => ({ label, action: null, disabled: true, title });
  if (mode !== 'connected') return off('Calibrate', 'Calibration is for the ESP32 rig: switch to Connected.');
  const d = rig?.fresh ? rig.d : null;
  if (!rig?.compatible || !d) return off('Calibrate', 'Waiting for current rig telemetry.');
  if (d.calibrating || d.drive === 4) return off('Calibrating…', 'A calibration is running. Keep hands clear.');
  if (busy) return off('Calibrate', 'Waiting for the rig to answer.');
  if (d.killed) return { label: 'Calibrate IMU', action: 'imu', disabled: false,
    title: 'Switch open, servos unpowered: hold the model still and level.' };
  if (!d.armed) return off(SERVO_LABELS[calMode] ?? 'Calibrate servos', 'Open the switch once to arm the servos first.');
  if (d.state !== 3) return off(SERVO_LABELS[calMode] ?? 'Calibrate servos', 'Calibrate the IMU first (with the switch open).');
  if (Math.abs(d.pitch) > 18) return off(SERVO_LABELS[calMode] ?? 'Calibrate servos', 'Bring the model within ±18° of level.');
  if (calMode === 3 && !(rig.report?.haveL && rig.report?.haveR))
    return off('Check pair', 'Calibrate the left and right servos first.');
  // A servo never measured has an unknown direction: the rig attaches it at
  // its level pulse, so the model has to start within ±3° of level.
  const unmeasured = (calMode !== 2 && !rig.report?.haveL) || (calMode !== 1 && !rig.report?.haveR);
  if (unmeasured && Math.abs(d.pitch) > 3)
    return off(SERVO_LABELS[calMode] ?? 'Calibrate servos',
      'First calibration: open the switch, set the model level by hand (within ±3°), then close it.');
  return { label: SERVO_LABELS[calMode] ?? 'Calibrate servos', action: 'servo', disabled: false,
    title: 'Sends BENCH_CAL_UNCOUPLED: the servos move the model about 6° each way and back.' };
}
