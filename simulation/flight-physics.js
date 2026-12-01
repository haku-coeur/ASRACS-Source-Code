// Deterministic educational fixed-wing point-mass model. These are generic
// training-aircraft assumptions, not coefficients for the ASRACS MQ-9 model.
// SI units are used internally; the public state uses kt, ft, deg and ft/min.
// Principles: NASA Glenn lift/drag, induced drag and climb-force equations.
// https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-equation-2/
// https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/induced-drag-coefficient/
// https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/forces-in-a-climb/
// Standard-atmosphere reference: https://ntrs.nasa.gov/citations/19770009539

import { AIRCRAFT } from './profile.js';

const KT_TO_MPS = 0.514444;
const FT_TO_M = 0.3048;
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const GRAVITY = 9.80665;
const MAX_SPEED_KT = 300;
const MAX_ALTITUDE_FT = 10000;
const MAX_PATH_DEG = 85; // runtime geometry; configured initial gamma is -20..20

// Aircraft values come from simulation/profile.js. The model runs in the
// browser only, for Demo and Connected alike.
export const FLIGHT_PROFILE = Object.freeze({
  ...AIRCRAFT,
  referenceSpeedKt: 90,
  referenceAltitudeFt: 1000,
  // Generic Demo geometry and inertia, deliberately not MQ-9 data.
  spanM: 11,
  meanChordM: 1.5,
  pitchInertiaKgM2: 2500,
  rollInertiaKgM2: 1600,
  pitchCommandCm: 0.02,
  rollCommandCl: 0.005,
  pitchRateDamping: 4,
  rollRateDamping: 0.25,
});

const clamp = (number, low, high) => Math.min(high, Math.max(low, number));
const finite = (number, name) => {
  if (!Number.isFinite(number)) throw new RangeError(`${name} must be finite`);
  return number;
};
const range = (number, low, high, name) => {
  finite(number, name);
  if (number < low || number > high) throw new RangeError(`${name} outside ${low}..${high}`);
  return number;
};
const smoothstep = value => {
  const x = clamp(value, 0, 1);
  return x * x * (3 - 2 * x);
};

// Mechanical energy per unit mass and its instantaneous force-balance rate.
// The rate assumes unconstrained flight; callers suppress it while integration
// is paused or a speed/altitude boundary holds the state fixed.
export function specificEnergy({ speedKt, altitudeFt, thrustN, dragN, weightN }) {
  if (![speedKt, altitudeFt, thrustN, dragN, weightN].every(Number.isFinite) ||
      speedKt < 0 || altitudeFt < 0 || weightN <= 0) return null;
  const speedMps = speedKt * KT_TO_MPS;
  return {
    specificEnergyJPerKg: speedMps ** 2 / 2 + GRAVITY * altitudeFt * FT_TO_M,
    netSpecificPowerWPerKg: (thrustN - dragN) * speedMps * GRAVITY / weightN,
  };
}

// Virtual attitude demand drives bounded, dimensionless surface commands.
// Positive pitch is nose-up; positive roll is right-wing-down. The resulting
// aerodynamic moment is q*S*referenceLength*(control - rate damping), then
// angular acceleration is moment/inertia. This is an educational response,
// not an aircraft-specific surface or autopilot model.
export function stepAttitude(state, demand, dtSeconds) {
  const speedKt = range(state.speedKt, 0, MAX_SPEED_KT, 'speedKt');
  const altitudeFt = range(state.altitudeFt, 0, MAX_ALTITUDE_FT, 'altitudeFt');
  let pitchDeg = range(state.pitchDeg, -30, 45, 'pitchDeg');
  let rollDeg = range(state.rollDeg, -60, 60, 'rollDeg');
  let pitchRateDegPerSec = finite(state.pitchRateDegPerSec, 'pitchRateDegPerSec');
  let rollRateDegPerSec = finite(state.rollRateDegPerSec, 'rollRateDegPerSec');
  const targetPitchDeg = range(demand.targetPitchDeg, -30, 45, 'targetPitchDeg');
  const targetRollDeg = range(demand.targetRollDeg, -60, 60, 'targetRollDeg');
  range(dtSeconds, 0, 1, 'dtSeconds');
  const { wingAreaM2: area, meanChordM: chord, spanM: span,
    pitchInertiaKgM2: pitchInertia, rollInertiaKgM2: rollInertia,
    pitchCommandCm, rollCommandCl, pitchRateDamping, rollRateDamping } = FLIGHT_PROFILE;
  const speedMps = speedKt * KT_TO_MPS;
  const q = 0.5 * airDensity(altitudeFt) * speedMps ** 2;
  const count = Math.max(1, Math.ceil((dtSeconds - 1e-12) / 0.01));
  const h = dtSeconds / count;
  let pitchCommand = 0, rollCommand = 0, pitchMomentNm = 0, rollMomentNm = 0;
  for (let index = 0; index < count; index++) {
    pitchCommand = clamp((targetPitchDeg - pitchDeg) / 12, -1, 1);
    rollCommand = clamp((targetRollDeg - rollDeg) / 25, -1, 1);
    const referenceSpeed = Math.max(speedMps, 5);
    pitchMomentNm = q * area * chord *
      (pitchCommandCm * pitchCommand - pitchRateDamping *
        (pitchRateDegPerSec * RAD) * chord / (2 * referenceSpeed));
    rollMomentNm = q * area * span *
      (rollCommandCl * rollCommand - rollRateDamping *
        (rollRateDegPerSec * RAD) * span / (2 * referenceSpeed));
    pitchRateDegPerSec = clamp(pitchRateDegPerSec +
      pitchMomentNm / pitchInertia * DEG * h, -30, 30);
    rollRateDegPerSec = clamp(rollRateDegPerSec +
      rollMomentNm / rollInertia * DEG * h, -70, 70);
    pitchDeg = clamp(pitchDeg + pitchRateDegPerSec * h, -30, 45);
    rollDeg = clamp(rollDeg + rollRateDegPerSec * h, -60, 60);
    if ((pitchDeg === -30 && pitchRateDegPerSec < 0) ||
        (pitchDeg === 45 && pitchRateDegPerSec > 0)) pitchRateDegPerSec = 0;
    if ((rollDeg === -60 && rollRateDegPerSec < 0) ||
        (rollDeg === 60 && rollRateDegPerSec > 0)) rollRateDegPerSec = 0;
  }
  return { speedKt, altitudeFt, pitchDeg, rollDeg,
    pitchRateDegPerSec, rollRateDegPerSec,
    pitchCommand, rollCommand, pitchMomentNm, rollMomentNm,
    attitudeDynamicPressurePa: q };
}

export function airDensity(altitudeFt) {
  range(altitudeFt, 0, MAX_ALTITUDE_FT, 'altitudeFt');
  // International standard troposphere: hydrostatic pressure + ideal gas.
  const heightM = altitudeFt * FT_TO_M;
  const temperatureK = 288.15 - 0.0065 * heightM;
  const pressurePa = 101325 * (temperatureK / 288.15) **
    (GRAVITY / (287.05 * 0.0065));
  return pressurePa / (287.05 * temperatureK);
}

const wrapDegrees = value => {
  let result = value;
  while (result > 180) result -= 360;
  while (result < -180) result += 360;
  return result;
};

// Zero-sideslip angle of attack from Euler pitch, bank and flight-path angle:
//   sin(gamma) = cos(alpha) sin(theta) - sin(alpha) cos(phi) cos(theta)
// Wings level this is exactly alpha = theta - gamma; with gamma = 0 it is
// tan(alpha) = tan(theta) / cos(phi). Mirrors FlightPhysics::angleOfAttack.
export function angleOfAttack(pitchDeg, bankDeg, gammaDeg) {
  finite(pitchDeg, 'pitchDeg'); finite(bankDeg, 'bankDeg'); finite(gammaDeg, 'gammaDeg');
  if (bankDeg === 0) return { aoaDeg: pitchDeg - gammaDeg, feasible: true };
  const a = Math.sin(pitchDeg * RAD);
  const b = Math.cos(bankDeg * RAD) * Math.cos(pitchDeg * RAD);
  const r = Math.hypot(a, b);
  if (!(r > 1e-6)) return { aoaDeg: pitchDeg - gammaDeg, feasible: false };
  let ratio = Math.sin(gammaDeg * RAD) / r;
  const feasible = ratio >= -1 && ratio <= 1;
  ratio = clamp(ratio, -1, 1);
  const delta = Math.atan2(b, a);
  const base = Math.acos(ratio);
  const first = wrapDegrees((base - delta) * DEG);
  const second = wrapDegrees((-base - delta) * DEG);
  return { aoaDeg: Math.abs(first) <= Math.abs(second) ? first : second, feasible };
}

export function clMax() {
  return FLIGHT_PROFILE.cl0 + FLIGHT_PROFILE.clSlopePerDeg * FLIGHT_PROFILE.stallAoADeg;
}

// 1 g stall speed, Vs = sqrt(2W / (rho S CLmax)), in knots.
export function stallSpeedKt(altitudeFt) {
  const weightN = FLIGHT_PROFILE.massKg * GRAVITY;
  return Math.sqrt(2 * weightN / (airDensity(altitudeFt) * FLIGHT_PROFILE.wingAreaM2 * clMax())) / KT_TO_MPS;
}

function coefficients(aoaDeg) {
  const { cl0, clSlopePerDeg, stallAoADeg, cd0, aspectRatio,
    oswaldEfficiency } = FLIGHT_PROFILE;
  const beyond = Math.max(0, Math.abs(aoaDeg) - stallAoADeg);
  let cl = cl0 + clSlopePerDeg * aoaDeg;
  if (beyond > 0) {
    const atStall = cl0 + clSlopePerDeg * Math.sign(aoaDeg) * stallAoADeg;
    // Soft, bounded loss of lift; there is no sharp force discontinuity.
    cl = atStall * (1 - 0.65 * smoothstep(beyond / 20));
  }
  const postStallDrag = 0.4 * smoothstep(beyond / 20);
  const cd = cd0 + cl * cl / (Math.PI * aspectRatio * oswaldEfficiency) + postStallDrag;
  return { cl, cd, stalled: beyond > 0 || Math.abs(aoaDeg) >= stallAoADeg };
}

function forces(state, controls) {
  const { speedKt, altitudeFt, gammaDeg } = state;
  const { pitchDeg, bankDeg, throttle } = controls;
  const rhoKgM3 = airDensity(altitudeFt);
  const speedMps = speedKt * KT_TO_MPS;
  const dynamicPressurePa = 0.5 * rhoKgM3 * speedMps ** 2;
  const { aoaDeg: AoADeg, feasible: aoaFeasible } = angleOfAttack(pitchDeg, bankDeg, gammaDeg);
  const { cl, cd, stalled } = coefficients(AoADeg);
  const liftN = dynamicPressurePa * FLIGHT_PROFILE.wingAreaM2 * cl;
  const dragN = dynamicPressurePa * FLIGHT_PROFILE.wingAreaM2 * cd;
  const thrustN = throttle * FLIGHT_PROFILE.maxThrustN;
  const weightN = FLIGHT_PROFILE.massKg * GRAVITY;
  const bankRad = bankDeg * RAD;
  const pathRad = gammaDeg * RAD;
  const normalLiftN = liftN * Math.cos(bankRad);
  const oneGStallKt = Math.sqrt(2 * weightN /
    (rhoKgM3 * FLIGHT_PROFILE.wingAreaM2 * clMax())) / KT_TO_MPS;
  // Stall speed at the load factor a level turn at this bank requires.
  const turnStallSpeedKt = oneGStallKt / Math.sqrt(Math.max(Math.cos(bankRad), 0.1));
  const alongPathAccelerationMps2 =
    (thrustN - dragN - weightN * Math.sin(pathRad)) / FLIGHT_PROFILE.massKg;
  const normalAccelerationMps2 =
    (normalLiftN - weightN * Math.cos(pathRad)) / FLIGHT_PROFILE.massKg;
  return { AoADeg, aoaFeasible, rhoKgM3, dynamicPressurePa, liftN, dragN, thrustN,
    weightN, cl, cd, stalled, normalLiftN, loadFactor: liftN / weightN,
    stallSpeedKt: oneGStallKt, turnStallSpeedKt,
    projectedLiftRatio: normalLiftN / weightN,
    alongPathAccelerationMps2, normalAccelerationMps2 };
}

function checkedControls({ pitchDeg, bankDeg = 0, throttle = 0 } = {}) {
  return {
    pitchDeg: range(pitchDeg, -30, 45, 'pitchDeg'),
    bankDeg: range(bankDeg, -60, 60, 'bankDeg'),
    throttle: range(throttle, 0, 1, 'throttle'),
  };
}

export function trimFlight(speedKt = FLIGHT_PROFILE.referenceSpeedKt,
  altitudeFt = FLIGHT_PROFILE.referenceAltitudeFt) {
  range(speedKt, 0, MAX_SPEED_KT, 'speedKt');
  range(altitudeFt, 0, MAX_ALTITUDE_FT, 'altitudeFt');
  if (speedKt === 0) return { feasible: false, pitchDeg: null, throttle: null,
    AoADeg: null, requiredCl: Infinity };
  const q = 0.5 * airDensity(altitudeFt) * (speedKt * KT_TO_MPS) ** 2;
  const requiredCl = FLIGHT_PROFILE.massKg * GRAVITY / (q * FLIGHT_PROFILE.wingAreaM2);
  const AoADeg = (requiredCl - FLIGHT_PROFILE.cl0) / FLIGHT_PROFILE.clSlopePerDeg;
  const { cd } = coefficients(AoADeg);
  const requiredThrottle = q * FLIGHT_PROFILE.wingAreaM2 * cd / FLIGHT_PROFILE.maxThrustN;
  const feasible = AoADeg >= -FLIGHT_PROFILE.stallAoADeg &&
    AoADeg < FLIGHT_PROFILE.stallAoADeg && AoADeg >= -30 && AoADeg <= 45 &&
    requiredThrottle <= 1;
  return { feasible, pitchDeg: AoADeg, throttle: requiredThrottle,
    AoADeg, requiredCl };
}

export function createFlightState({ speedKt = FLIGHT_PROFILE.referenceSpeedKt,
  altitudeFt = FLIGHT_PROFILE.referenceAltitudeFt, gammaDeg = 0 } = {}) {
  range(speedKt, 0, MAX_SPEED_KT, 'speedKt');
  range(altitudeFt, 0, MAX_ALTITUDE_FT, 'altitudeFt');
  range(gammaDeg, -20, 20, 'gammaDeg');
  const trim = trimFlight(speedKt, altitudeFt);
  const controls = { pitchDeg: clamp(gammaDeg + (trim.AoADeg ?? 0), -30, 45),
    bankDeg: 0, throttle: clamp(trim.throttle ?? 0, 0, 1) };
  return { speedKt, altitudeFt, gammaDeg,
    verticalSpeedFpm: speedKt * KT_TO_MPS * Math.sin(gammaDeg * RAD) / FT_TO_M * 60,
    ...forces({ speedKt, altitudeFt, gammaDeg }, controls) };
}

export function stepFlight(state, input, dtSeconds) {
  if (!state || typeof state !== 'object') throw new TypeError('flight state required');
  let speedKt = range(state.speedKt, 0, MAX_SPEED_KT, 'speedKt');
  let altitudeFt = range(state.altitudeFt, 0, MAX_ALTITUDE_FT, 'altitudeFt');
  let gammaDeg = range(state.gammaDeg, -MAX_PATH_DEG, MAX_PATH_DEG, 'gammaDeg');
  const controls = checkedControls(input);
  range(dtSeconds, 0, 1, 'dtSeconds');
  // At most 10 ms per semi-implicit Euler substep, independent of UI cadence.
  const count = Math.max(1, Math.ceil((dtSeconds - 1e-12) / 0.01));
  const h = dtSeconds / count;
  for (let index = 0; index < count; index++) {
    const current = forces({ speedKt, altitudeFt, gammaDeg }, controls);
    const speedMps = speedKt * KT_TO_MPS;
    const nextSpeedMps = clamp(speedMps + current.alongPathAccelerationMps2 * h,
      0, MAX_SPEED_KT * KT_TO_MPS);
    // Gamma is a flight-path state, not the protocol's bounded gamma input.
    // A low-speed floor avoids dividing the normal acceleration by zero.
    gammaDeg = clamp(gammaDeg +
      current.normalAccelerationMps2 / Math.max(speedMps, 5) * DEG * h,
      -MAX_PATH_DEG, MAX_PATH_DEG);
    const nextAltitudeM = altitudeFt * FT_TO_M +
      nextSpeedMps * Math.sin(gammaDeg * RAD) * h;
    altitudeFt = clamp(nextAltitudeM / FT_TO_M, 0, MAX_ALTITUDE_FT);
    speedKt = nextSpeedMps / KT_TO_MPS;
    if ((altitudeFt === 0 && gammaDeg < 0) ||
        (altitudeFt === MAX_ALTITUDE_FT && gammaDeg > 0)) gammaDeg = 0;
  }
  const verticalSpeedFpm = speedKt * KT_TO_MPS * Math.sin(gammaDeg * RAD) /
    FT_TO_M * 60;
  return { speedKt, altitudeFt, gammaDeg, verticalSpeedFpm,
    ...forces({ speedKt, altitudeFt, gammaDeg }, controls) };
}
