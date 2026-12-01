import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, ScenarioRunner } from '../js/scenarios.js';
import { SimulationDevice } from '../../simulation/device.js';
import { PhysicsDevice } from '../../simulation/physics-device.js';
import { ENVELOPE, ENVELOPE_CAUTION_MASK } from '../../simulation/envelope.js';

// Run a trial to completion; returns the per-100 ms history.
function run(id, { protection = true } = {}) {
  const device = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  device.setDemoProtection(protection);
  const runner = new ScenarioRunner(device);
  runner.start(id);
  const history = [];
  for (let i = 0; i < 600 && runner.active; i++) {
    runner.step(0.1);
    device.step(100);
    const d = device.getDiagnostics();
    history.push({ t: (i + 1) / 10, envelope: device.envelope, recovery: device.recovery,
      aoa: d.aoaDeg, roll: device.roll, speed: d.speedKt,
      ratio: d.turnStallSpeedKt / d.stallSpeedKt });
  }
  return { device, runner, history };
}
const first = (history, mask) => history.find(row => row.envelope & mask)?.t ?? null;

test('ASCS trial identities keep bounded Demo inputs', () => {
  assert.deepEqual(SCENARIOS.map(item => item.id), ['deceleration', 'pull-up', 'turn']);
  for (const scenario of SCENARIOS) {
    const profile = scenario.create();
    let done = false;
    for (let t = 0; t <= 60; t += 0.5) {
      const sample = profile(t);
      assert.ok(sample.pitchOffset >= -20 && sample.pitchOffset <= 20);
      assert.ok(sample.rollDeg >= -30 && sample.rollDeg <= 30);
      assert.ok(sample.throttle === null || (sample.throttle >= 0 && sample.throttle <= 1));
      assert.equal(typeof sample.done, 'boolean');
      done ||= sample.done;
    }
    assert.ok(done, `${scenario.id} ends`);
  }
});

test('runner needs the physics Demo, sends no wire command and releases the stick', () => {
  assert.throws(() => new ScenarioRunner({ send() {} }), TypeError);
  assert.throws(() => new ScenarioRunner(new SimulationDevice()), TypeError);
  const device = new PhysicsDevice();
  const sent = [];
  const original = device.send.bind(device);
  device.send = line => { sent.push(line); return original(line); };
  const runner = new ScenarioRunner(device);
  runner.start('pull-up');
  assert.equal(device.killed, false);
  assert.equal(Math.round(device.speed), 80);
  for (let i = 0; i < 40; i++) { runner.step(0.1); device.step(100); }
  assert.equal(sent.length, 0);
  assert.equal(runner.stop()?.id, 'pull-up');
  assert.deepEqual(device.demoCommand, { pitchOffset: 0, rollTarget: 0 });
  assert.equal(device.attitudeInjected, false);
});

test('Pull-up: Demo protection prevents the stall that the same pull causes without it', () => {
  const protectedRun = run('pull-up').history;
  assert.equal(first(protectedRun, ENVELOPE.STALL), null);
  assert.ok(Math.max(...protectedRun.map(row => row.aoa)) < 12.5);
  const unprotected = run('pull-up', { protection: false }).history;
  assert.ok(first(unprotected, ENVELOPE.STALL) !== null);
  assert.ok(Math.max(...unprotected.map(row => row.aoa)) >= 15);
  // Hazard detection does not depend on the control law.
  assert.ok(first(unprotected, ENVELOPE.STALL_WARNING) < first(unprotected, ENVELOPE.STALL));
});

test('Deceleration: cautions lead the stall by a usable margin; protection avoids it', () => {
  const unprotected = run('deceleration', { protection: false }).history;
  const caution = first(unprotected, ENVELOPE_CAUTION_MASK);
  const stall = first(unprotected, ENVELOPE.STALL);
  assert.ok(caution !== null && stall !== null && stall - caution >= 2, `${caution} -> ${stall}`);
  assert.ok(unprotected.every(row => row.recovery !== 2)); // no control law, no RECOVERY
  const protectedRun = run('deceleration').history;
  assert.ok(first(protectedRun, ENVELOPE.LOW_SPEED | ENVELOPE.STALL_WARNING) !== null);
  assert.equal(first(protectedRun, ENVELOPE.STALL), null);
});

test('Turn: the same speed is clear wings level but low in a 30 degree bank', () => {
  const { history } = run('turn');
  assert.equal(history[0].envelope & ENVELOPE_CAUTION_MASK, 0);
  const banked = history.filter(row => Math.abs(row.roll) > 28);
  assert.ok(banked.length > 50);
  assert.ok(banked.some(row => row.envelope & ENVELOPE.LOW_SPEED));
  assert.ok(banked.every(row => !(row.envelope & (ENVELOPE.STALL | ENVELOPE.BANK_UPSET))));
  assert.ok(Math.abs(Math.max(...history.map(row => row.ratio)) - 1 / Math.sqrt(Math.cos(Math.PI / 6))) < 0.002);
  assert.equal(history.at(-1).envelope & ENVELOPE_CAUTION_MASK, 0); // clear after rollout
});

test('Demo gust raises pitch then decays through the attitude dynamics', () => {
  const device = new PhysicsDevice();
  device.setSwitch(false); device.step(50);
  device.setDemoCommand({ pitchOffset: 0, rollTarget: 0 });
  device.step(500);
  const before = device.pitch;
  device.setDemoGust(9);
  device.step(1500);
  const gusted = device.pitch;
  assert.ok(gusted > before + 1);
  device.step(8000);
  assert.ok(device.pitch < gusted);
  device.setAttitude({ pitch: 12, roll: -4 });
  device.step(100);
  assert.equal(device.pitch, 12); // explicit injection stays available for fault tests
});

test('Demo cadence emits telemetry every 20 ms; the shell validates its timing', () => {
  const device = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  const lines = [];
  device.start(line => lines.push(line));
  device.step(100);
  device.stop();
  assert.equal(lines.filter(line => line.startsWith('T,')).length, 6); // initial + five ticks
  assert.throws(() => new SimulationDevice({ telemetryMs: 15 }), RangeError);
});

test('Connected: the runner never arms the rig and drives its pitch target', () => {
  // The engine in hardware mode, as Connected uses it; the rig reports a
  // following, armed state and the measured pitch tracks the command.
  const device = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  device.setHardwareMode(true);
  device.setRigState({ pitchDeg: 0, valid: true, armed: true });
  const setSwitch = device.setSwitch.bind(device);
  let switched = 0;
  device.setSwitch = killed => { switched++; return setSwitch(killed); };
  const runner = new ScenarioRunner(device, { arm: false, settle: false });
  runner.start('pull-up');
  assert.equal(switched, 0, 'only the physical switch arms the rig');
  let peak = -Infinity, input = null;
  for (let i = 0; i < 80 && runner.active; i++) {
    const result = runner.step(0.1);
    input = result.input ?? input;
    device.step(100);
    const target = device.rigTarget().pitchDeg ?? device.rigTarget();
    device.setRigState({ pitchDeg: Number(target), valid: true, armed: true });
    peak = Math.max(peak, Number(target));
  }
  assert.ok(input && typeof input.pitchOffset === 'number', 'step reports the scripted input');
  assert.ok(peak > 8, `pull-up raises the rig target (peak ${peak.toFixed(1)}°)`);
  assert.ok(peak <= 30, 'the rig target stays inside the ±30° rig limit');
  runner.stop();
  assert.deepEqual(device.demoCommand, { pitchOffset: 0, rollTarget: 0 });
});
