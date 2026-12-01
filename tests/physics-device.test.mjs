import test from 'node:test';
import assert from 'node:assert/strict';
import { PhysicsDevice } from '../simulation/physics-device.js';
import { angleOfAttack } from '../simulation/flight-physics.js';
import { parseLine } from '../dashboard/communication/protocol.js';

function harness() {
  const device = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  const lines = [];
  device.onLine = line => lines.push(line);
  return { device, lines, last: () => parseLine(lines.at(-1)) };
}

test('physics adapter emits Version B telemetry with actual AoA and bounded wire fields', () => {
  const { device, lines, last } = harness();
  device.send('Q,1\n');
  assert.ok(lines.some(line => line.startsWith('I,ASRACS,2,B,')));
  assert.equal(last().type, 'T');
  device.setInitialConditions({ speed: 120, altitude: 3000, gamma: -10 });
  device.setDemoCommand({ pitchOffset: 9, rollTarget: 15 });
  device.setSwitch(false);
  device.step(50);
  device.step(3000);
  device.emitTelemetry(); // compare a snapshot at the same integration instant
  const wire = last();
  const diagnostics = device.getDiagnostics();
  assert.equal(wire.type, 'T');
  assert.equal(wire.gamma, -10); // setup gamma, not evolving flight path
  assert.ok(Math.abs(wire.aoa - diagnostics.aoaDeg) < 0.01);
  assert.ok(Math.abs(wire.speed - diagnostics.speedKt) < 0.01);
  assert.ok(Math.abs(wire.altitude - diagnostics.altitudeFt) < 0.01);
  assert.ok(Number.isFinite(diagnostics.liftN) && Number.isFinite(diagnostics.dragN));
  assert.ok(Number.isFinite(diagnostics.stallSpeedKt));
  assert.ok(Number.isFinite(diagnostics.specificEnergyJPerKg));
  assert.ok(Number.isFinite(diagnostics.netSpecificPowerWPerKg));
});

test('unrelated local input changes keep evolving speed; explicit initial speed resets it', () => {
  const { device, last } = harness();
  device.setSwitch(false); device.step(50); device.step(2000);
  const before = device.getDiagnostics().speedKt;
  device.setPhysicsInputs({ throttle: 0.9, targetPitch: 5, protection: false });
  assert.equal(device.getDiagnostics().speedKt, before);
  assert.equal(last().throttle, 0.9);
  device.step(1000);
  assert.notEqual(device.getDiagnostics().speedKt, before);
  device.setInitialConditions({ speed: 80 });
  assert.equal(device.getDiagnostics().speedKt, 80);
  assert.equal(last().speed, 80);
});

test('trim gives a stable deterministic reference and rejects infeasible trim', () => {
  const { device } = harness();
  assert.ok(Math.abs(device.config.targetPitch - 3.909) < 0.01);
  assert.ok(Math.abs(device.config.throttle - 0.263) < 0.01);
  const parkedPitch = device.pitch;
  device.step(2000);
  assert.ok(Math.abs(device.pitch - parkedPitch) < 0.01);
  device.setInitialConditions({ speed: 90, altitude: 1000, gamma: 0 });
  const trimmed = device.trim();
  assert.ok(trimmed && trimmed.throttle > 0 && trimmed.throttle < 1);
  device.setSwitch(false); device.step(50);
  for (let index = 0; index < 10; index++) device.step(1000);
  assert.ok(Math.abs(device.getDiagnostics().speedKt - 90) < 1);
  assert.ok(Math.abs(device.getDiagnostics().altitudeFt - 1000) < 20);
  device.setInitialConditions({ speed: 220 });
  const before = device.getDiagnostics();
  assert.equal(device.trim(), false);
  assert.equal(device.getDiagnostics().speedKt, before.speedKt);
});

test('ground contact latches physical state and sensor fault freezes motion', () => {
  const { device, last } = harness();
  device.setInitialConditions({ speed: 20, altitude: 1, gamma: -20 });
  device.setSwitch(false); device.step(50); device.step(5000);
  const ground = device.getDiagnostics();
  assert.equal(ground.groundContact, true);
  assert.equal(ground.altitudeFt, 0);
  assert.equal(ground.netSpecificPowerWPerKg, null);
  assert.equal(last().vs, 0);
  device.step(2000);
  assert.equal(device.getDiagnostics().speedKt, ground.speedKt);
  device.setInitialConditions({ speed: 90, altitude: 1000 });
  assert.equal(device.getDiagnostics().groundContact, false);
  device.setFault('sensor', true);
  const frozen = device.getDiagnostics();
  device.step(1000);
  assert.equal(device.getDiagnostics().speedKt, frozen.speedKt);
  assert.equal(last().sensorValid, false);
  assert.equal(device.getDiagnostics().netSpecificPowerWPerKg, null);
});

test('physics local setters reject invalid and unknown inputs without partial mutation', () => {
  const { device } = harness();
  const before = { ...device.config };
  assert.throws(() => device.setPhysicsInputs({ throttle: 0.7, speed: 120 }), RangeError);
  assert.deepEqual(device.config, before);
  assert.throws(() => device.setPhysicsInputs({ gamma: 21 }), RangeError);
  assert.throws(() => device.setPhysicsInputs({ protection: 1 }), TypeError);
  assert.throws(() => device.setInitialConditions({ speed: NaN }), RangeError);
  assert.deepEqual(device.config, before);
});

test('combined telemetry and IMU failure freezes flight until the IMU returns', () => {
  const { device, lines, last } = harness();
  device.setPhysicsInputs({ throttle: 0.75 });
  device.setSwitch(false);
  device.step(1000);
  const initialCount = lines.length;
  const speed = device.getDiagnostics().speedKt;
  device.setFault('telemetry', true);
  device.setFault('sensor', true);
  device.step(1600);
  assert.equal(lines.length, initialCount);
  assert.equal(device.getDiagnostics().speedKt, speed);

  device.setFault('telemetry', false);
  device.step(50);
  assert.equal(last().sensorValid, false);
  assert.equal(device.getDiagnostics().speedKt, speed);
  device.setFault('sensor', false);
  device.step(500);
  assert.equal(last().sensorValid, true);
  assert.ok(device.getDiagnostics().speedKt > speed);
});

test('reset emits one initialized telemetry frame after identity and paused controls refresh forces', () => {
  const { device, lines, last } = harness();
  lines.length = 0;
  device.reset();
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('I,ASRACS,2,B,'));
  assert.equal(last().type, 'T');
  assert.ok(Math.abs(last().pitch - device.config.targetPitch) < 0.01);
  const before = device.getDiagnostics();
  device.setPhysicsInputs({ throttle: 0.8 });
  const after = device.getDiagnostics();
  assert.equal(after.speedKt, before.speedKt);
  assert.equal(after.altitudeFt, before.altitudeFt);
  assert.ok(after.thrustN > before.thrustN);
  assert.equal(last().throttle, 0.8);
});

test('physical path angle may exceed setup gamma while T stays parseable at boundaries', () => {
  const { device, last } = harness();
  device.setInitialConditions({ speed: 300, altitude: 9999, gamma: 20 });
  device.setSwitch(false); device.step(50);
  device.setDemoCommand({ pitchOffset: 20, rollTarget: 30 });
  device.step(5000);
  device.emitTelemetry();
  const frame = last();
  assert.equal(frame.type, 'T');
  assert.equal(frame.gamma, 20);
  assert.ok(Math.abs(frame.vs) <= 10000);
  assert.ok(Math.abs(device.getDiagnostics().flightPathDeg) <= 85);
  assert.ok(Math.abs(frame.aoa - device.getDiagnostics().aoaDeg) < 0.01);
  assert.ok(device.getDiagnostics().ceilingContact);
});

test('inherited-style scenario reset stays synchronized and zero-foot start is contact', () => {
  const { device, last } = harness();
  device.setScenarioConditions({ speed: 140, altitude: 2500, targetPitch: 5, throttle: 0.6 });
  assert.equal(last().speed, 140);
  assert.equal(last().altitude, 2500);
  assert.equal(device.getDiagnostics().speedKt, 140);
  assert.equal(device.getDiagnostics().altitudeFt, 2500);
  device.setInitialConditions({ speed: 90, altitude: 0 });
  assert.equal(device.getDiagnostics().groundContact, true);
  device.setSwitch(false); device.step(50); device.step(2000);
  assert.equal(device.getDiagnostics().altitudeFt, 0);
  assert.equal(device.getDiagnostics().verticalSpeedFpm, 0);
  device.trim();
  assert.equal(device.getDiagnostics().groundContact, true);
  device.setInitialConditions({ altitude: 1000 });
  assert.equal(device.getDiagnostics().groundContact, false);
});

test('paused pose and injected IMU update force/AoA diagnostics without moving flight state', () => {
  const { device, last } = harness();
  device.setInitialConditions({ speed: 100, altitude: 2000, gamma: 10 });
  device.setPhysicsInputs({ targetPitch: 12, throttle: 0.8 });
  const before = device.getDiagnostics();
  device.step(1000); // physical switch remains killed
  const parked = device.getDiagnostics();
  assert.equal(parked.speedKt, before.speedKt);
  assert.equal(parked.altitudeFt, before.altitudeFt);
  assert.equal(parked.flightPathDeg, before.flightPathDeg);
  assert.equal(parked.verticalSpeedFpm, 0);
  assert.ok(Math.abs(parked.aoaDeg - (device.pitch - parked.flightPathDeg)) < 1e-9);
  device.setAttitude({ pitch: 15, roll: 20 });
  // Banked: AoA is solved for zero sideslip, so it exceeds pitch - path.
  const banked = angleOfAttack(15, 20, parked.flightPathDeg).aoaDeg;
  assert.ok(banked > 5);
  assert.ok(Math.abs(device.getDiagnostics().aoaDeg - banked) < 1e-9);
  assert.equal(last().aoa, Number(banked.toFixed(3)));
  assert.ok(Number.isFinite(device.getDiagnostics().liftN));
});

test('Demo virtual demand produces actual rates and clears moments when parked', () => {
  const { device, last } = harness();
  device.setSwitch(false); device.step(50);
  device.setDemoCommand({ pitchOffset: 5, rollTarget: 20 });
  device.step(200);
  const moving = device.getDiagnostics();
  assert.ok(moving.pitchSurfaceCommand > 0 && moving.rollSurfaceCommand > 0);
  assert.ok(moving.pitchMomentNm > 0 && moving.rollMomentNm > 0);
  assert.ok(last().pitchRate > 0 && last().rollRate > 0);
  device.setSwitch(true); device.step(10);
  const parked = device.getDiagnostics();
  assert.equal(parked.pitchMomentNm, null);
  assert.equal(parked.rollMomentNm, null);
  assert.equal(last().pitchRate, 0);
  assert.equal(last().rollRate, 0);
});
