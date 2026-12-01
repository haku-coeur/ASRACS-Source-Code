import test from 'node:test';
import assert from 'node:assert/strict';
import { airDensity, createFlightState, specificEnergy, stepAttitude, FLIGHT_PROFILE, stepFlight,
  trimFlight } from '../simulation/flight-physics.js';

const trim = trimFlight();
const reference = createFlightState();
const controls = { pitchDeg: trim.pitchDeg, throttle: trim.throttle };

function evolve(initial, input, durationSeconds) {
  let state = initial;
  for (let index = 0; index < durationSeconds * 100; index++)
    state = stepFlight(state, input, 0.01);
  return state;
}

test('standard troposphere density and dynamic pressure have SI units', () => {
  assert.ok(Math.abs(airDensity(0) - 1.225) < 0.001);
  assert.ok(airDensity(10000) < airDensity(5000));
  assert.ok(airDensity(5000) < airDensity(0));
  const slow = createFlightState({ speedKt: 50, altitudeFt: 0 });
  const fast = createFlightState({ speedKt: 100, altitudeFt: 0 });
  assert.ok(Math.abs(fast.dynamicPressurePa / slow.dynamicPressurePa - 4) < 1e-12);
  assert.equal(FLIGHT_PROFILE.massKg, 1000);
});

test('illustrative trim holds steady level reference without hidden energy input', () => {
  assert.equal(trim.feasible, true);
  assert.ok(trim.pitchDeg > 0 && trim.pitchDeg < FLIGHT_PROFILE.stallAoADeg);
  assert.ok(trim.throttle > 0 && trim.throttle < 1);
  const after = evolve(reference, controls, 10);
  assert.ok(Math.abs(after.speedKt - 90) < 1e-8);
  assert.ok(Math.abs(after.altitudeFt - 1000) < 1e-8);
  assert.ok(Math.abs(after.gammaDeg) < 1e-8);
  assert.ok(Math.abs(after.loadFactor - 1) < 1e-8);
  assert.equal(trimFlight(0, 1000).feasible, false);
});

test('thrust, pitch and bank alter motion through resolved forces', () => {
  const powered = evolve(reference, { ...controls, throttle: 1 }, 3);
  const idle = evolve(reference, { ...controls, throttle: 0 }, 3);
  assert.ok(powered.speedKt > reference.speedKt);
  assert.ok(idle.speedKt < reference.speedKt);
  const climbed = evolve(reference, { ...controls, pitchDeg: trim.pitchDeg + 3 }, 3);
  const banked = evolve(reference, { ...controls, bankDeg: 35 }, 3);
  assert.ok(climbed.altitudeFt > reference.altitudeFt);
  assert.ok(climbed.gammaDeg > 0);
  assert.ok(banked.altitudeFt < reference.altitudeFt);
  assert.ok(banked.normalLiftN < banked.liftN);
  assert.ok(banked.projectedLiftRatio < banked.loadFactor);
});

test('idle-thrust energy loss, prescribed disturbance and bank projection agree with the force balance', () => {
  const atBank = stepFlight(reference, { ...controls, bankDeg: 60 }, 0);
  assert.ok(Math.abs(atBank.normalLiftN / atBank.liftN - 0.5) < 0.005);

  const idle = evolve(reference, { ...controls, throttle: 0 }, 10);
  const energy = state => (state.speedKt * 0.514444) ** 2 / 2 + 9.80665 * state.altitudeFt * 0.3048;
  assert.ok(idle.altitudeFt > 0 && idle.speedKt > 0);
  assert.ok(energy(idle) < energy(reference));

  const disturbed = evolve(reference,
    { ...controls, pitchDeg: trim.pitchDeg + 4, bankDeg: 15 }, 0.25);
  assert.ok(disturbed.gammaDeg > 0.1 && disturbed.altitudeFt > reference.altitudeFt);
  assert.ok(Number.isFinite(stepFlight(disturbed, controls, 0.01).normalAccelerationMps2));
});

test('specific energy and net power follow the same force balance in trim and idle', () => {
  const trimmed = specificEnergy(reference);
  assert.ok(Math.abs(trimmed.specificEnergyJPerKg -
    ((90 * 0.514444) ** 2 / 2 + 9.80665 * 1000 * 0.3048)) < 1e-8);
  assert.ok(Math.abs(trimmed.netSpecificPowerWPerKg) < 1e-9);
  const idle = stepFlight(reference, { ...controls, throttle: 0 }, 0);
  assert.ok(specificEnergy(idle).netSpecificPowerWPerKg < 0);
  assert.equal(specificEnergy({ ...reference, weightN: 0 }), null);
});

test('attitude demand produces signed aerodynamic moments and weakens at low speed', () => {
  const state = { speedKt: 90, altitudeFt: 1000, pitchDeg: 0, rollDeg: 0,
    pitchRateDegPerSec: 0, rollRateDegPerSec: 0 };
  const positive = stepAttitude(state, { targetPitchDeg: 10, targetRollDeg: 20 }, 0.1);
  const negative = stepAttitude(state, { targetPitchDeg: -10, targetRollDeg: -20 }, 0.1);
  const slow = stepAttitude({ ...state, speedKt: 30 },
    { targetPitchDeg: 10, targetRollDeg: 20 }, 0.1);
  assert.ok(positive.pitchMomentNm > 0 && positive.rollMomentNm > 0);
  assert.ok(positive.pitchRateDegPerSec > 0 && positive.rollRateDegPerSec > 0);
  assert.ok(negative.pitchMomentNm < 0 && negative.rollMomentNm < 0);
  assert.ok(slow.pitchRateDegPerSec < positive.pitchRateDegPerSec);
  assert.ok(slow.rollRateDegPerSec < positive.rollRateDegPerSec);
});

test('attitude inertia, damping and fixed substeps preserve trim and finite limits', () => {
  const trimState = { speedKt: 90, altitudeFt: 1000, pitchDeg: 4, rollDeg: 0,
    pitchRateDegPerSec: 0, rollRateDegPerSec: 0 };
  const demand = { targetPitchDeg: 4, targetRollDeg: 0 };
  assert.equal(stepAttitude(trimState, demand, 0.5).pitchDeg, 4);
  const rotating = { ...trimState, pitchRateDegPerSec: 10, rollRateDegPerSec: -20 };
  const damped = stepAttitude(rotating, demand, 0.1);
  assert.ok(damped.pitchRateDegPerSec < 10);
  assert.ok(damped.rollRateDegPerSec > -20);
  const once = stepAttitude(rotating, demand, 0.2);
  let split = rotating;
  for (let index = 0; index < 20; index++) split = stepAttitude(split, demand, 0.01);
  assert.ok(Math.abs(once.pitchDeg - split.pitchDeg) < 1e-10);
  assert.ok(Math.abs(once.rollRateDegPerSec - split.rollRateDegPerSec) < 1e-10);
  let bounded = trimState;
  for (let index = 0; index < 100; index++) bounded = stepAttitude(bounded,
    { targetPitchDeg: 45, targetRollDeg: 60 }, 0.1);
  assert.ok(bounded.pitchDeg <= 45 && bounded.rollDeg <= 60);
  assert.ok(Number.isFinite(bounded.pitchMomentNm) && Number.isFinite(bounded.rollMomentNm));
});

test('generic post-stall law loses lift and adds bounded drag', () => {
  const atStall = stepFlight(reference,
    { ...controls, pitchDeg: 15 }, 0);
  const beyond = stepFlight(reference,
    { ...controls, pitchDeg: 25 }, 0);
  const farBeyond = stepFlight(reference,
    { ...controls, pitchDeg: 45 }, 0);
  assert.equal(atStall.stalled, true);
  assert.equal(beyond.stalled, true);
  assert.ok(beyond.cl < atStall.cl);
  assert.ok(beyond.cd > atStall.cd);
  assert.ok(farBeyond.cd < 1);
  assert.ok(beyond.dragN > atStall.dragN);
});

test('fixed substeps are deterministic, do not mutate input, and bound state', () => {
  const initial = createFlightState({ speedKt: 120, altitudeFt: 4000, gammaDeg: -10 });
  const snapshot = structuredClone(initial);
  const input = { pitchDeg: 10, bankDeg: 20, throttle: 0.7 };
  const once = stepFlight(initial, input, 1);
  let split = initial;
  for (let index = 0; index < 100; index++) split = stepFlight(split, input, 0.01);
  assert.ok(Math.abs(once.speedKt - split.speedKt) < 1e-10);
  assert.ok(Math.abs(once.altitudeFt - split.altitudeFt) < 1e-10);
  assert.ok(Math.abs(once.gammaDeg - split.gammaDeg) < 1e-10);
  assert.deepEqual(initial, snapshot);
  let ground = createFlightState({ speedKt: 20, altitudeFt: 0, gammaDeg: -20 });
  ground = evolve(ground, { pitchDeg: -20, throttle: 0 }, 2);
  assert.equal(ground.altitudeFt, 0);
  assert.ok(ground.speedKt >= 0 && ground.speedKt <= 300);
  assert.ok(ground.gammaDeg >= -85 && ground.gammaDeg <= 85);
});

test('public inputs reject invalid values, including protocol-sized initial gamma', () => {
  assert.throws(() => createFlightState({ gammaDeg: 21 }), RangeError);
  assert.throws(() => createFlightState({ speedKt: 301 }), RangeError);
  assert.throws(() => createFlightState({ altitudeFt: NaN }), RangeError);
  assert.throws(() => stepFlight(reference, { pitchDeg: Infinity }, 0.01), RangeError);
  assert.throws(() => stepFlight(reference, { pitchDeg: 0, bankDeg: 61 }, 0.01), RangeError);
  assert.throws(() => stepFlight(reference, { pitchDeg: 0, throttle: -0.1 }, 0.01), RangeError);
  assert.throws(() => stepFlight(reference, { pitchDeg: 0 }, 1.01), RangeError);
});
