// Equation-level verification of the generic flight model against published
// references and independent re-derivations. Passing these establishes that
// the code implements the stated equations correctly; it does NOT validate the
// generic profile against any real aircraft. See docs/PHYSICS_VALIDATION.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { airDensity, angleOfAttack, createFlightState, stepFlight, trimFlight,
  stallSpeedKt, specificEnergy, FLIGHT_PROFILE } from '../simulation/flight-physics.js';
import { evaluateEnvelope, ENVELOPE, ENVELOPE_CAUTION_MASK } from '../simulation/envelope.js';

const KT = 0.514444, FT = 0.3048, G = 9.80665, RAD = Math.PI / 180;
const close = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} vs ${expected} (tolerance ${tolerance})`);

test('ISA troposphere density matches the 1976 U.S. Standard Atmosphere table', () => {
  // SI table values (geopotential altitude): 0, 1, 2, 3 km.
  for (const [metres, rho] of [[0, 1.225], [1000, 1.112], [2000, 1.007], [3000, 0.9093]])
    close(airDensity(metres / FT), rho, rho * 0.002, `rho(${metres} m)`);
  // Monotonic and dimensionally consistent: rho = p / (R T) in kg/m^3.
  let previous = Infinity;
  for (let ft = 0; ft <= 10000; ft += 500) {
    const rho = airDensity(ft);
    assert.ok(rho < previous);
    previous = rho;
  }
});

test('dynamic pressure, lift and drag follow q = rho V^2 / 2, L = q S CL, D = q S CD', () => {
  const state = createFlightState({ speedKt: 100, altitudeFt: 0, gammaDeg: 0 });
  const v = 100 * KT;
  close(state.dynamicPressurePa, 0.5 * 1.225 * v * v, 0.5, 'q');
  close(state.liftN, state.dynamicPressurePa * FLIGHT_PROFILE.wingAreaM2 * state.cl, 1e-6, 'L');
  close(state.dragN, state.dynamicPressurePa * FLIGHT_PROFILE.wingAreaM2 * state.cd, 1e-6, 'D');
  const induced = state.cl ** 2 / (Math.PI * FLIGHT_PROFILE.aspectRatio * FLIGHT_PROFILE.oswaldEfficiency);
  close(state.cd, FLIGHT_PROFILE.cd0 + induced, 1e-12, 'drag polar');
});

test('trim satisfies L = W and T = D, and stays steady', () => {
  const trim = trimFlight(90, 1000);
  assert.ok(trim.feasible);
  let state = createFlightState({ speedKt: 90, altitudeFt: 1000, gammaDeg: 0 });
  for (let i = 0; i < 3000; i++)
    state = stepFlight(state, { pitchDeg: trim.pitchDeg, bankDeg: 0, throttle: trim.throttle }, 0.01);
  close(state.liftN, FLIGHT_PROFILE.massKg * G, 1, 'L = W');
  close(state.thrustN, state.dragN, 1, 'T = D');
  close(state.speedKt, 90, 0.01, 'speed');
  close(state.altitudeFt, 1000, 0.1, 'altitude');
});

test('stall speed and the FAA 60 degree bank example (2 g, about 41 percent higher)', () => {
  const clMax = FLIGHT_PROFILE.cl0 + FLIGHT_PROFILE.clSlopePerDeg * FLIGHT_PROFILE.stallAoADeg;
  const expected = Math.sqrt(2 * FLIGHT_PROFILE.massKg * G / (airDensity(0) * FLIGHT_PROFILE.wingAreaM2 * clMax)) / KT;
  close(stallSpeedKt(0), expected, 1e-9, 'Vs');
  close(expected, 53.67, 0.01, 'Vs sea level');
  const banked = stepFlight(createFlightState({ speedKt: 90, altitudeFt: 0 }),
    { pitchDeg: 4, bankDeg: 60, throttle: 0.3 }, 0);
  close(banked.turnStallSpeedKt / banked.stallSpeedKt, Math.SQRT2, 1e-9, 'Vs(n=2)/Vs');
});

test('zero-sideslip AoA matches an independent direction-cosine construction', () => {
  // Rotate body velocity (cos a, 0, sin a) to NED with the 3-2-1 matrix and
  // read the climb angle; the solver must recover the original alpha.
  const pathFor = (pitch, bank, alpha) => {
    const th = pitch * RAD, ph = bank * RAD, al = alpha * RAD;
    const up = Math.sin(th) * Math.cos(al) - Math.cos(ph) * Math.cos(th) * Math.sin(al);
    return Math.asin(up) / RAD;
  };
  for (let pitch = -25; pitch <= 40; pitch += 5)
    for (let bank = -60; bank <= 60; bank += 10)
      for (let alpha = -10; alpha <= 20; alpha += 2.5) {
        const solved = angleOfAttack(pitch, bank, pathFor(pitch, bank, alpha));
        assert.ok(solved.feasible);
        close(solved.aoaDeg, alpha, 1e-9, `alpha(${pitch},${bank},${alpha})`);
      }
  // Special cases: wings level and the ASCS gamma = 0 formula.
  assert.equal(angleOfAttack(7, 0, 2).aoaDeg, 5);
  close(angleOfAttack(8, 60, 0).aoaDeg, Math.atan(Math.tan(8 * RAD) / 0.5) / RAD, 1e-9, 'tan form');
  assert.equal(angleOfAttack(0, 60, 40).feasible, false);
});

test('steady coordinated level turn holds altitude at n = 1/cos(bank)', () => {
  const v = 110 * KT, q = 0.5 * airDensity(2000) * v * v;
  const cl = FLIGHT_PROFILE.massKg * G / (q * FLIGHT_PROFILE.wingAreaM2 * Math.cos(45 * RAD));
  const alpha = (cl - FLIGHT_PROFILE.cl0) / FLIGHT_PROFILE.clSlopePerDeg;
  const pitch = Math.atan(Math.tan(alpha * RAD) * Math.cos(45 * RAD)) / RAD;
  const cd = FLIGHT_PROFILE.cd0 + cl * cl / (Math.PI * FLIGHT_PROFILE.aspectRatio * FLIGHT_PROFILE.oswaldEfficiency);
  const throttle = q * FLIGHT_PROFILE.wingAreaM2 * cd / FLIGHT_PROFILE.maxThrustN;
  let state = createFlightState({ speedKt: 110, altitudeFt: 2000 });
  for (let i = 0; i < 2000; i++) state = stepFlight(state, { pitchDeg: pitch, bankDeg: 45, throttle }, 0.01);
  close(state.loadFactor, Math.SQRT2, 1e-3, 'n');
  close(state.gammaDeg, 0, 0.01, 'gamma');
  close(state.speedKt, 110, 0.01, 'speed');
});

// Hold AoA constant (pitch tracks path), as the Lanchester derivation assumes.
function phugoid(speedKt, altitudeFt, seconds = 240) {
  const trim = trimFlight(speedKt, altitudeFt);
  let state = createFlightState({ speedKt: speedKt * 1.05, altitudeFt, gammaDeg: 0 });
  const peaks = [];
  let previous = state.speedKt, rising = false;
  for (let i = 0; i < seconds * 100; i++) {
    state = stepFlight(state, { pitchDeg: state.gammaDeg + trim.AoADeg, bankDeg: 0, throttle: trim.throttle }, 0.01);
    if (state.speedKt > previous) rising = true;
    else if (rising) { peaks.push({ t: i * 0.01, amplitude: previous - speedKt }); rising = false; }
    previous = state.speedKt;
  }
  return { trim, peaks };
}

test('phugoid period and damping agree with the Lanchester approximation', () => {
  for (const [speedKt, altitudeFt] of [[90, 3000], [120, 1000], [150, 6000]]) {
    const { trim, peaks } = phugoid(speedKt, altitudeFt);
    assert.ok(peaks.length >= 4, 'oscillatory');
    const period = (peaks[3].t - peaks[0].t) / 3;
    const lanchester = Math.PI * Math.SQRT2 * speedKt * KT / G;
    close(period, lanchester, lanchester * 0.02, `period ${speedKt} kt`);
    const delta = Math.log(peaks[0].amplitude / peaks[1].amplitude);
    const zeta = delta / Math.hypot(2 * Math.PI, delta);
    const cd = FLIGHT_PROFILE.cd0 + trim.requiredCl ** 2 /
      (Math.PI * FLIGHT_PROFILE.aspectRatio * FLIGHT_PROFILE.oswaldEfficiency);
    const expectedZeta = 1 / (Math.SQRT2 * trim.requiredCl / cd);
    close(zeta, expectedZeta, expectedZeta * 0.15, `damping ${speedKt} kt`);
  }
});

test('semi-implicit 10 ms integration tracks an independent RK4 1 ms reference', () => {
  // Independent re-implementation of the point-mass equations, wings level.
  const P = FLIGHT_PROFILE;
  const derivative = ([v, gamma, h], pitch, throttle) => {
    const rho = airDensity(h / FT);
    const q = 0.5 * rho * v * v;
    const alpha = pitch - gamma / RAD;
    const cl = P.cl0 + P.clSlopePerDeg * alpha;
    const cd = P.cd0 + cl * cl / (Math.PI * P.aspectRatio * P.oswaldEfficiency);
    const w = P.massKg * G;
    return [(throttle * P.maxThrustN - q * P.wingAreaM2 * cd - w * Math.sin(gamma)) / P.massKg,
      (q * P.wingAreaM2 * cl - w * Math.cos(gamma)) / (P.massKg * v), v * Math.sin(gamma)];
  };
  const rk4 = (y, pitch, throttle, h) => {
    const add = (a, b, k) => a.map((value, i) => value + b[i] * k);
    const k1 = derivative(y, pitch, throttle), k2 = derivative(add(y, k1, h / 2), pitch, throttle);
    const k3 = derivative(add(y, k2, h / 2), pitch, throttle), k4 = derivative(add(y, k3, h), pitch, throttle);
    return y.map((value, i) => value + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
  };
  let model = createFlightState({ speedKt: 100, altitudeFt: 3000 });
  let reference = [100 * KT, 0, 3000 * FT];
  for (let second = 0; second < 30; second++) {
    for (let i = 0; i < 100; i++) model = stepFlight(model, { pitchDeg: 6, bankDeg: 0, throttle: 0.4 }, 0.01);
    for (let i = 0; i < 1000; i++) reference = rk4(reference, 6, 0.4, 0.001);
  }
  close(model.speedKt, reference[0] / KT, 0.3, 'speed vs RK4');
  close(model.gammaDeg, reference[1] / RAD, 0.3, 'path vs RK4');
  close(model.altitudeFt, reference[2] / FT, 10, 'altitude vs RK4');
});

test('specific-energy rate equals V (T - D) / m in the unconstrained interior', () => {
  let state = createFlightState({ speedKt: 100, altitudeFt: 4000 });
  const input = { pitchDeg: 3, bankDeg: 0, throttle: 0 };
  state = stepFlight(state, input, 0.01);
  const before = specificEnergy(state);
  const next = stepFlight(state, input, 0.01);
  const after = specificEnergy(next);
  const measured = (after.specificEnergyJPerKg - before.specificEnergyJPerKg) / 0.01;
  close(measured, (before.netSpecificPowerWPerKg + after.netSpecificPowerWPerKg) / 2,
    Math.abs(before.netSpecificPowerWPerKg) * 0.02, 'dE/dt');
  assert.ok(measured < 0, 'idle thrust dissipates energy through drag');
});

test('level deceleration annunciates high AoA and low speed before the stall', () => {
  // Altitude-holding pitch while idle thrust bleeds speed (a documented
  // low-speed stall precursor; cf. NTSB AAR-10/01). The demand AoA rises as
  // speed decays, so cautions must lead STALL by a usable margin.
  let state = createFlightState({ speedKt: 80, altitudeFt: 2000 });
  let flags = 0, firstCaution = null, firstStall = null;
  for (let i = 0; i < 6000 && firstStall === null; i++) {
    const v = state.speedKt * KT, q = 0.5 * airDensity(state.altitudeFt) * v * v;
    const needed = FLIGHT_PROFILE.massKg * G / (q * FLIGHT_PROFILE.wingAreaM2);
    const alpha = Math.min(20, (needed - FLIGHT_PROFILE.cl0) / FLIGHT_PROFILE.clSlopePerDeg);
    state = stepFlight(state, { pitchDeg: state.gammaDeg + alpha, bankDeg: 0, throttle: 0 }, 0.01);
    flags = evaluateEnvelope(state, state.gammaDeg + alpha, 0, flags);
    if (firstCaution === null && (flags & ENVELOPE_CAUTION_MASK)) firstCaution = i * 0.01;
    if (flags & ENVELOPE.STALL) firstStall = i * 0.01;
  }
  assert.ok(firstCaution !== null && firstStall !== null);
  assert.ok(firstStall - firstCaution >= 2, `lead ${firstStall - firstCaution} s`);
});

test('envelope flags reproduce the firmware thresholds and hysteresis', () => {
  const base = { speedKt: 100, loadFactor: 1, aoaDeg: 4, turnStallSpeedKt: 54 };
  const at = (patch, pitch = 4, bank = 0, previous = 0) =>
    evaluateEnvelope({ ...base, ...patch }, pitch, bank, previous);
  assert.equal(at({}), 0);
  assert.equal(at({ aoaDeg: 12 }), ENVELOPE.STALL_WARNING);
  assert.equal(at({ aoaDeg: 11.5 }, 4, 0, ENVELOPE.STALL_WARNING), ENVELOPE.STALL_WARNING);
  assert.equal(at({ aoaDeg: 10.9 }, 4, 0, ENVELOPE.STALL_WARNING), 0);
  assert.equal(at({ aoaDeg: 15 }), ENVELOPE.STALL | ENVELOPE.STALL_WARNING);
  assert.equal(at({ aoaDeg: -15 }), ENVELOPE.STALL);
  assert.equal(at({ speedKt: 59 }), ENVELOPE.LOW_SPEED);
  assert.equal(at({ speedKt: 201 }), ENVELOPE.OVERSPEED);
  assert.equal(at({ loadFactor: 3.9 }), ENVELOPE.LOAD_HIGH);
  assert.equal(at({ loadFactor: -1.6 }), ENVELOPE.LOAD_LOW);
  assert.equal(at({}, 26), ENVELOPE.PITCH_UPSET);
  assert.equal(at({}, -11), ENVELOPE.PITCH_UPSET);
  assert.equal(at({}, 4, 46), ENVELOPE.BANK_UPSET);
  assert.equal(at({ aoaDeg: NaN }), ENVELOPE.NOT_EVALUATED);
  assert.equal(evaluateEnvelope({ ...base, valid: false }, 4, 0), ENVELOPE.NOT_EVALUATED);
});
