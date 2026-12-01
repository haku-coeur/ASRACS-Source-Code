// Flight-envelope hazard flags of the browser flight engine; engine frames
// (protocol v2, browser-internal) carry them in telemetry field 25. Flags are
// advisory monitoring outputs: they never command an actuator directly, and
// no host setting disables them. Thresholds and sources: docs/PHYSICS_VALIDATION.md.
import { FLIGHT_PROFILE } from './flight-physics.js';
import { ENVELOPE_LIMITS } from './profile.js';

export { ENVELOPE_LIMITS };

export const ENVELOPE = Object.freeze({
  STALL_WARNING: 1,
  STALL: 2,
  LOW_SPEED: 4,
  OVERSPEED: 8,
  LOAD_HIGH: 16,
  LOAD_LOW: 32,
  PITCH_UPSET: 64,
  BANK_UPSET: 128,
  NOT_EVALUATED: 256,
});
export const ENVELOPE_CAUTION_MASK = ENVELOPE.STALL_WARNING | ENVELOPE.LOW_SPEED |
  ENVELOPE.OVERSPEED | ENVELOPE.LOAD_HIGH | ENVELOPE.LOAD_LOW |
  ENVELOPE.PITCH_UPSET | ENVELOPE.BANK_UPSET;
export const ENVELOPE_ALL_MASK = ENVELOPE_CAUTION_MASK | ENVELOPE.STALL | ENVELOPE.NOT_EVALUATED;

// state: { valid?, aoaDeg|AoADeg, speedKt, loadFactor, turnStallSpeedKt }.
// previous supplies latched bits for hysteresis.
export function evaluateEnvelope(state, pitchDeg, bankDeg, previous = 0) {
  const L = ENVELOPE_LIMITS;
  const alpha = state?.aoaDeg ?? state?.AoADeg;
  const values = [alpha, state?.speedKt, state?.loadFactor, state?.turnStallSpeedKt, pitchDeg, bankDeg];
  if (!state || state.valid === false || !values.every(Number.isFinite)) return ENVELOPE.NOT_EVALUATED;
  const held = bit => (previous & bit) !== 0;
  let flags = 0;
  const critical = FLIGHT_PROFILE.stallAoADeg;
  const warning = critical - L.stallWarningMarginDeg;
  if (Math.abs(alpha) >= critical ||
      (held(ENVELOPE.STALL) && Math.abs(alpha) >= critical - L.aoaHysteresisDeg)) flags |= ENVELOPE.STALL;
  if (alpha >= warning || (held(ENVELOPE.STALL_WARNING) && alpha >= warning - L.aoaHysteresisDeg))
    flags |= ENVELOPE.STALL_WARNING;
  const lowSpeed = L.lowSpeedFactor * state.turnStallSpeedKt;
  if (state.speedKt < lowSpeed || (held(ENVELOPE.LOW_SPEED) && state.speedKt < lowSpeed + L.speedHysteresisKt))
    flags |= ENVELOPE.LOW_SPEED;
  const vne = FLIGHT_PROFILE.vneKt;
  if (state.speedKt > vne || (held(ENVELOPE.OVERSPEED) && state.speedKt > vne - L.speedHysteresisKt))
    flags |= ENVELOPE.OVERSPEED;
  const nPos = FLIGHT_PROFILE.loadLimitPositive, nNeg = FLIGHT_PROFILE.loadLimitNegative;
  if (state.loadFactor > nPos || (held(ENVELOPE.LOAD_HIGH) && state.loadFactor > nPos - L.loadHysteresis))
    flags |= ENVELOPE.LOAD_HIGH;
  if (state.loadFactor < nNeg || (held(ENVELOPE.LOAD_LOW) && state.loadFactor < nNeg + L.loadHysteresis))
    flags |= ENVELOPE.LOAD_LOW;
  const pitchHeld = held(ENVELOPE.PITCH_UPSET);
  const up = L.pitchUpDeg - (pitchHeld ? L.attitudeHysteresisDeg : 0);
  const down = L.pitchDownDeg + (pitchHeld ? L.attitudeHysteresisDeg : 0);
  if (pitchDeg > up || pitchDeg < down) flags |= ENVELOPE.PITCH_UPSET;
  const bankLimit = L.bankDeg - (held(ENVELOPE.BANK_UPSET) ? L.attitudeHysteresisDeg : 0);
  if (Math.abs(bankDeg) > bankLimit) flags |= ENVELOPE.BANK_UPSET;
  return flags;
}

// Human-readable annunciator labels, most severe first.
const P = FLIGHT_PROFILE, L = ENVELOPE_LIMITS;
export const ENVELOPE_LABELS = Object.freeze([
  [ENVELOPE.STALL, 'STALL', `Model AoA at or beyond the ${P.stallAoADeg}° critical angle`],
  [ENVELOPE.OVERSPEED, 'OVERSPEED', `Virtual speed above the generic ${P.vneKt} kt VNE`],
  [ENVELOPE.LOAD_HIGH, 'LOAD +', `Load factor above +${P.loadLimitPositive} g`],
  [ENVELOPE.LOAD_LOW, 'LOAD −', `Load factor below ${P.loadLimitNegative} g`],
  [ENVELOPE.STALL_WARNING, 'HIGH AOA', `Model AoA within ${L.stallWarningMarginDeg}° of the critical angle`],
  [ENVELOPE.LOW_SPEED, 'LOW SPEED', `Below ${L.lowSpeedFactor} × stall speed for the current bank`],
  [ENVELOPE.PITCH_UPSET, 'PITCH', `Pitch above +${L.pitchUpDeg}° or below ${L.pitchDownDeg}°`],
  [ENVELOPE.BANK_UPSET, 'BANK', `Bank beyond ${L.bankDeg}°`],
]);

export function describeEnvelope(flags) {
  if (!Number.isInteger(flags) || flags & ENVELOPE.NOT_EVALUATED) return [];
  return ENVELOPE_LABELS.filter(([bit]) => flags & bit).map(([, label]) => label);
}
