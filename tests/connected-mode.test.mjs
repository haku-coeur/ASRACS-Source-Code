// Connected mode end to end, without hardware: the dashboard's RigLink and the
// Demo engine in hardware-in-the-loop mode against the protocol-v6 rig
// simulator. The simulator is a stand-in for the ESP32's visible behaviour; the
// real servo controller is tested natively (firmware/tests/servo_test.cpp).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRigLine, parseLine, rigCommand, DRIVE_FAULTS } from '../dashboard/communication/protocol.js';
import { RigLink } from '../dashboard/js/rig-link.js';
import { PhysicsDevice } from '../simulation/physics-device.js';
import { RigSimulator } from '../simulation/rig-simulator.js';
import { Recorder } from '../dashboard/js/logger.js';

const D = 'D,1,100,3,0,1,1,0,4.250,0.100,-0.500,0.000,1,0,0,0,1,3,1,0,0,4.00,0,0,15.0,0';
const W = 'W,3,1,1,1,1512.0,10.60,1,1488.0,10.40,-1,30';

test('rig protocol v6 frames parse strictly and stay separate from engine frames', () => {
  assert.equal(parseRigLine('I,ASRACS,6,B,77,SERVO180').bootId, 77);
  assert.equal(parseRigLine('I,ASRACS,6,B,77,SERVO360'), null);    // wrong servo type
  assert.equal(parseRigLine('I,ASRACS,5,B,77,SERVO360'), null);    // 0.8.2/0.8.3 firmware (MG90S 360)
  assert.equal(parseRigLine('I,ASRACS,4,B,77,SERVO360'), null);    // 0.8.1 firmware
  assert.equal(parseRigLine('I,ASRACS,3,B,77,SERVO360'), null);    // 0.8.0 firmware
  assert.deepEqual(parseRigLine('N,reset,TASK_WDT'), { type: 'N', key: 'reset', value: 'TASK_WDT' });
  for (const bad of ['N,reset', 'N,reset,task wdt', 'N,Reset,POWERON', 'N,reset,POWERON,1']) assert.equal(parseRigLine(bad), null, bad);
  assert.equal(parseRigLine(D.replace(/^((?:[^,]*,){20})0,/, '$19,')).fault, 9);   // IMU fault
  assert.equal(parseRigLine('I,ASRACS,2,B,77,INHIBITED'), null);   // 0.7 firmware
  assert.equal(parseLine('I,ASRACS,6,B,77,SERVO180'), null);       // engine parser refuses rig identity
  const d = parseRigLine(D);
  assert.deepEqual([d.type, d.state, d.pitch, d.drive, d.servoCalibrated, d.target, d.speed, d.calMode], ['D', 3, 4.25, 3, true, 4, 15, 0]);
  assert.equal(parseRigLine(D.replace(/,0$/, ',2')).calMode, 2);
  const fields = D.split(',');
  const bad = (index, value) => { const copy = [...fields]; copy[index] = value; return copy.join(','); };
  for (const [index, value] of [[17, '6'], [20, '10'], [21, '31'], [22, '300'], [23, '2600'], [24, '0.5'], [24, '61'], [25, '4'], [25, '-1'], [8, 'NaN'], [4, '2']])
    assert.equal(parseRigLine(bad(index, value)), null, `field ${index}=${value}`);
  assert.equal(parseRigLine(`${D},1`), null);
  assert.equal(parseRigLine(D.replace(/^D,/, 'T,')), null);
  const w = parseRigLine(W);
  assert.deepEqual([w.valid, w.haveL, w.haveR, w.centerL, w.usPerDegL, w.signL, w.centerR, w.signR, w.limitDeg],
    [true, true, true, 1512, 10.6, 1, 1488, -1, 30]);
  const wf = W.split(',');
  const badW = (index, value) => { const copy = [...wf]; copy[index] = value; return copy.join(','); };
  for (const [index, value] of [[1, '2'], [5, '2600.0'], [6, '0.5'], [7, '2'], [10, '0'], [11, '0']])
    assert.equal(parseRigLine(badW(index, value)), null, `W field ${index}=${value}`);
  assert.equal(parseRigLine(badW(4, '0')), null);                 // "valid" without both servos is contradictory
  const half = parseRigLine('W,3,0,1,0,1512.0,10.60,1,1500.0,10.50,-1,30');
  assert.deepEqual([half.valid, half.haveL, half.haveR, half.centerL], [false, true, false, 1512]);
  assert.equal(parseRigLine('W,2,1,1,1,1512.0,24.0,1488.0,28.0,1.081,1,-1,18.5,18.4,0.0,0.0,0.0,0.0,1,30'), null); // MG90S 360 report
  assert.equal(parseRigLine('R,2,10,1000,0,3,0,0,0,1,0,0,0,2,1,5.00,1500,1480').targetDeg, 5);
  assert.equal(parseRigLine('R,1,10,1000,0,3,256,0,0,1,0,0,0,2,1,90,1000,120'), null);
  assert.equal(rigCommand.target(3, 41.2), 'S,3,30\n');           // clamped to the rig limit
  assert.equal(rigCommand.target(3, -7.456), 'S,3,-7.46\n');
  assert.equal(rigCommand.speed(4, 15), 'G,4,15\n');
  assert.equal(rigCommand.speed(4, 1), 'G,4,1\n');
  assert.equal(rigCommand.speed(4, 60), 'G,4,60\n');
  assert.throws(() => rigCommand.speed(4, 61), RangeError);
  assert.throws(() => rigCommand.speed(4, 0.5), RangeError);
  assert.equal(rigCommand.servoCalibrate(5), 'BENCH_CAL_UNCOUPLED,5\n');
  assert.equal(rigCommand.servoCalibrate(5, 1), 'BENCH_CAL_UNCOUPLED,5,1\n');
  assert.equal(rigCommand.servoCalibrate(5, 3), 'BENCH_CAL_UNCOUPLED,5,3\n');
  assert.throws(() => rigCommand.servoCalibrate(5, 4), RangeError);
  assert.throws(() => rigCommand.servoCalibrate(5, 1.5), RangeError);
  assert.equal(rigCommand.stop(6), 'X,6\n');
  assert.equal(DRIVE_FAULTS.length, 10);
});

function linkHarness({ servoCalibrated = false, armed = false, switchClosed = false } = {}) {
  let time = 0;
  const events = [];
  const sent = [];
  const sim = new RigSimulator({ servoCalibrated, armed, switchClosed });
  const link = new RigLink({ clock: () => time, onEvent: (message, kind) => events.push([kind, message]) });
  sim.onLine = line => link.receive(line);
  link.attach(line => { sent.push(line); sim.receive(line); });
  link.query();
  const step = ms => { for (let t = 0; t < ms; t += 10) { sim.step(10); time += 10; } };
  return { sim, link, events, sent, step, advance: ms => { time += ms; } };
}

test('RigLink gates follow-readiness on switch, arming, IMU, servo calibration and faults', () => {
  // Powered up with the switch already closed: not armed until it is opened once.
  const h = linkHarness({ switchClosed: true });
  h.step(100);
  assert.ok(h.link.compatible && h.link.fresh && h.link.report && !h.link.report.valid);
  assert.equal(h.link.telemetry.killed, false);
  assert.equal(h.link.telemetry.armed, false);
  assert.equal(h.link.followReady, false);
  h.sim.setSwitch(false); h.step(50);
  assert.equal(h.link.followReady, false);                  // switch open
  h.sim.setSwitch(true); h.step(100);
  assert.equal(h.link.telemetry.armed, true);
  assert.equal(h.link.followReady, false);                  // servos not calibrated
  assert.equal(h.link.sendTarget(5), false);
  // Calibration: refused locally while switch open; accepted when ready.
  assert.ok(h.link.requestServoCalibration());
  h.step(50);
  assert.equal(h.link.telemetry.drive, 4);
  h.step(4000);
  assert.ok(h.link.report.valid && h.link.telemetry.servoCalibrated && h.link.followReady);
  assert.ok(h.events.some(([, message]) => /Servo calibration saved/.test(message)));
  // Target stream: rate limited to one per 40 ms.
  const before = h.sent.length;
  assert.ok(h.link.sendTarget(8));
  assert.equal(h.link.sendTarget(9), false);
  h.advance(40);
  assert.ok(h.link.sendTarget(9));
  assert.equal(h.sent.length - before, 2);
  // Stale: telemetry older than 1 s is not fresh, and nothing is sent.
  h.advance(1100); h.link.tick();
  assert.equal(h.link.fresh, false);
  assert.equal(h.link.sendTarget(10), false);
  assert.ok(h.events.some(([, message]) => /Rig telemetry stale/.test(message)));
});

test('RigLink reports refusals clearly and handles calibration of the IMU', () => {
  const h = linkHarness({ servoCalibrated: true, armed: true });
  h.step(100);
  // IMU calibration needs the switch open; the local check refuses first.
  h.sim.setSwitch(true); h.step(100);
  assert.equal(h.link.requestImuCalibration(), false);
  // A raw A with the switch open is refused by the rig with a reason.
  h.sim.setSwitch(false); h.step(100);
  h.link.request('A', rigCommand.servoCalibrate);
  h.step(20);
  assert.ok(h.events.some(([kind, message]) => kind === 'error' && /close the physical switch/.test(message)));
  assert.ok(h.link.requestImuCalibration());
  h.step(100);
  assert.equal(h.link.telemetry.calibrating, true);
  h.step(2100);
  assert.equal(h.link.telemetry.calibrated, true);
  assert.ok(h.events.some(([, message]) => message === 'IMU calibration complete.'));
});

test('one-servo calibration: left only, then right only, then pair check', () => {
  const h = linkHarness();
  h.sim.setBackdrive(false);              // the combined run cannot move this shaft (servos fight)
  h.step(100); h.sim.setSwitch(true); h.step(200);
  // The combined run fails safe on this shaft.
  assert.ok(h.link.requestServoCalibration(0));
  h.step(1500);
  assert.equal(h.link.telemetry.drive, 5);
  assert.equal(h.link.telemetry.fault, 3);
  assert.ok(h.events.some(([kind, message]) => kind === 'error' && /no rotation: the shaft did not move/.test(message)));
  h.link.stopServos(); h.step(100); h.link.resumeServos();
  // The pair check is refused locally before both servos are known.
  assert.equal(h.link.requestServoCalibration(3), false);
  // The failed run left the model 3.2° off level. A servo never measured has an
  // unknown direction, so its first run must start within ±3°: refused, with advice.
  assert.ok(h.link.requestServoCalibration(1));
  h.step(100);
  assert.ok(h.events.some(([kind, message]) => kind === 'error' && /within ±3°/.test(message)));
  h.sim.pitch = 0;                           // set level by hand, as on the bench
  h.step(100);
  // Left only.
  assert.ok(h.link.requestServoCalibration(1));
  h.step(100);
  assert.deepEqual([h.link.telemetry.drive, h.link.telemetry.calMode], [4, 1]);
  assert.ok(h.sent.some(line => line.startsWith('BENCH_CAL_UNCOUPLED,') && line.endsWith(',1\n')));
  assert.ok(!h.sent.some(line => /^A,/.test(line)));
  h.step(2500);
  assert.equal(h.link.telemetry.servoCalibrated, false);
  assert.deepEqual([h.link.report.haveL, h.link.report.haveR, h.link.report.valid], [true, false, false]);
  assert.ok(h.events.some(([, message]) => /Left servo calibrated\. Next: refit its horn, take the right horn off/.test(message)));
  assert.equal(h.link.followReady, false);  // half-calibrated: the rig will not follow
  // Right only completes the calibration with the single-servo gain.
  assert.ok(h.link.requestServoCalibration(2));
  h.step(2600);
  assert.deepEqual([h.link.report.valid, h.link.report.haveL, h.link.report.haveR], [true, true, true]);
  assert.ok(h.link.followReady);
  assert.ok(h.events.some(([, message]) => /Both servos are done: refit both horns/.test(message)));
  // Pair check with both horns back on.
  assert.ok(h.link.requestServoCalibration(3));
  h.step(2200);
  assert.equal(h.link.report.valid, true);
  assert.ok(h.events.some(([, message]) => message === 'Pair check passed: both servos agree. The rig follows the flight.'));
});

test('the rig stand-in only calibrates on the explicit BENCH_CAL_UNCOUPLED word and reports its reset reason', () => {
  const h = linkHarness();
  h.step(100); h.sim.setSwitch(true); h.step(200);
  assert.ok(h.events.some(([, message]) => message === 'ESP32 reset reason: POWERON.'));
  h.link.request('A', id => `A,${id}\n`);           // the retired single-letter form
  h.step(20);
  assert.notEqual(h.link.telemetry.drive, 4);
  assert.ok(h.events.some(([kind]) => kind === 'error'));
  const link = new RigLink({ onEvent: (message, kind) => h.events.push([kind, message]) });
  link.attach(() => {});
  link.receive('I,ASRACS,6,B,9,SERVO180\n');
  link.receive('N,reset,BROWNOUT\n');
  assert.ok(h.events.some(([kind, message]) => kind === 'warning' && /BROWNOUT \(abnormal/.test(message)));
});

test('a failed IMU calibration shows the rig\'s reason, not only the generic text', () => {
  // Frames as captured from the real board: calibrating, then N,cal,MOTION, then done and uncalibrated.
  const run = withReason => {
    const events = [];
    const link = new RigLink({ onEvent: (message, kind) => events.push([kind, message]), clock: () => 0 });
    link.attach(() => {});
    link.receive('I,ASRACS,6,B,9,SERVO180\n');
    link.receive('D,1,100,1,1,1,0,1,0.000,0.000,0.000,0.000,0,0,0,14,1,0,1,0,0,0.00,0,0,15.0,0\n');
    if (withReason) link.receive('N,cal,MOTION\n');
    link.receive('D,2,150,0,1,1,0,0,-0.784,-2.787,0.030,0.096,0,0,1,14,1,0,1,0,0,0.00,0,0,15.0,0\n');
    return events.filter(([kind]) => kind === 'error').map(([, message]) => message);
  };
  const shown = run(true);
  assert.equal(shown.length, 1);
  assert.match(shown[0], /IMU calibration failed: the model moved\. With the switch open the servos are limp/);
  assert.deepEqual(run(false), ['IMU calibration failed; keep the model still and retry.']);
});

test('an interrupted servo calibration shows the rig\'s reason', () => {
  const run = notice => {
    const events = [];
    const link = new RigLink({ onEvent: (message, kind) => events.push([kind, message]), clock: () => 0 });
    link.attach(() => {});
    link.receive('I,ASRACS,6,B,9,SERVO180\n');
    link.receive('D,1,100,3,0,1,1,0,-0.300,0.000,0.000,0.000,1,0,0,4096,1,4,0,2,0,0.00,1500,1500,15.0,0\n');
    if (notice) link.receive(`N,servo,${notice}\n`);
    link.receive('D,2,150,3,0,1,1,0,-8.000,0.000,0.000,0.000,1,0,0,4096,1,5,0,0,6,0.00,0,0,15.0,0\n');
    return events.filter(([kind]) => kind === 'error').map(([, message]) => message);
  };
  assert.deepEqual(run('IMU_LOST').length, 1);
  assert.match(run('IMU_LOST')[0], /^Servo calibration stopped: the IMU reading dropped out/);
  assert.match(run('NOT_STILL')[0], /^Servo calibration stopped: the model was still moving/);
  assert.match(run(null)[0], /^Servo fault: interrupted/);                // older firmware: generic text
});

test('an identity mismatch says which side to update', () => {
  const events = [];
  const make = () => { const link = new RigLink({ onEvent: message => events.push(message), onIncompatible: () => {} }); link.attach(() => {}); return link; };
  make().receive('I,ASRACS,7,B,1,SERVO180\n');
  assert.match(events.at(-1), /newer firmware \(protocol v7\) than this dashboard \(v6\).*Ctrl\+Shift\+R/);
  make().receive('I,ASRACS,5,B,1,SERVO360\n');
  assert.match(events.at(-1), /older firmware \(protocol v5\).*Upload the current ASRACS_ESP32\.ino/);
});

test('the rig refuses pair speed before both servos are calibrated', () => {
  const h = linkHarness();
  h.step(100); h.sim.setSwitch(true); h.step(200);
  h.link.request('A', id => rigCommand.servoCalibrate(id, 3));
  h.step(20);
  assert.ok(h.events.some(([kind, message]) => kind === 'error' && /calibrate each servo first/.test(message)));
});

test('powering up with the switch open arms on the first close, as the firmware does', () => {
  const h = linkHarness();
  h.step(100);
  assert.equal(h.link.telemetry.killed, true);
  assert.equal(h.link.telemetry.armed, true);
  h.sim.setSwitch(true); h.step(100);
  assert.equal(h.link.telemetry.killed, false);
  assert.equal(h.link.telemetry.drive, 0);                  // armed, but servos not calibrated
  assert.ok(h.events.some(([kind, message]) => kind === 'info' && message === 'Switch closed: servos armed.'));
});

test('an older firmware identity is refused and a reboot resets the link', () => {
  const incompatible = [];
  const link = new RigLink({ onIncompatible: () => incompatible.push(true), onEvent: () => {} });
  link.attach(() => {});
  link.receive('I,ASRACS,2,B,5,INHIBITED\n');
  assert.equal(link.compatible, false);
  assert.equal(incompatible.length, 1);
  const events = [];
  const fresh = new RigLink({ onEvent: message => events.push(message), clock: () => 0 });
  fresh.attach(() => {});
  fresh.receive('I,ASRACS,6,B,5,SERVO180\n');
  fresh.receive(`${D}\n`);
  assert.ok(fresh.telemetry);
  fresh.receive('I,ASRACS,6,B,6,SERVO180\n');
  assert.equal(fresh.telemetry, null);
  assert.ok(events.some(message => /^Device restarted \(boot 6\)/.test(message)));
  fresh.receive(D.replace(/^D,1,/, 'D,0,') + '\n');  // new boot may restart sequence numbers
  assert.ok(fresh.telemetry);
});

// The app's Connected loop in miniature: rig frames feed the engine; the
// engine's pitch command goes back to the rig while it flies.
function hilHarness() {
  const h = linkHarness({ servoCalibrated: true, armed: true });
  const engine = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  engine.setHardwareMode(true);
  const flying = () => !engine.killed && engine.sensorValid && engine.calibrated && !engine.groundContact;
  const sentTargets = [];
  const original = h.link.receive.bind(h.link);
  h.link.receive = line => {
    const message = original(line);
    if (message?.type === 'D') {
      engine.setRigState({ pitchDeg: h.link.effectivePitch, pitchRateDps: h.link.effectivePitchRate,
        valid: h.link.attitudeValid, armed: h.link.followReady });
      if (h.link.followReady && flying() && h.link.sendTarget(engine.rigTarget())) sentTargets.push(engine.rigTarget());
    }
    return message;
  };
  const run = ms => { for (let t = 0; t < ms; t += 10) { h.sim.step(10); engine.step(10); h.advance(10); } };
  return { ...h, engine, flying, run, sentTargets };
}

test('Connected flight: the engine flies on measured pitch and the rig follows its command', () => {
  const h = hilHarness();
  h.run(200);
  assert.equal(h.flying(), false);              // switch open: engine parked, no targets
  assert.equal(h.sentTargets.length, 0);
  assert.equal(h.engine.pitch, h.sim.pitch);    // pitch shown is the measured pitch
  h.sim.setSwitch(true);
  h.run(300);
  assert.equal(h.flying(), true);               // armed by the physical switch
  // Trim pitch (about 3.9 deg) is commanded; the rig moves there at <= 15 deg/s.
  h.run(4000);
  assert.ok(Math.abs(h.sim.pitch - h.engine.rigTarget()) < 2, `${h.sim.pitch} vs ${h.engine.rigTarget()}`);
  // Sidestick pull: the command rises, the rig follows, the engine uses the rig's pitch.
  h.engine.setDemoCommand({ pitchOffset: 6, rollTarget: 0 });
  const startPitch = h.sim.pitch;
  let maxRate = 0;
  for (let i = 0; i < 300; i++) { const before = h.sim.pitch; h.run(10); maxRate = Math.max(maxRate, Math.abs(h.sim.pitch - before) / 0.01); }
  assert.ok(h.sim.pitch > startPitch + 3);
  assert.ok(maxRate <= 15.01, `rig rate ${maxRate}`);
  assert.ok(Math.abs(h.engine.pitch - h.sim.pitch) < 0.01);
  const diag = h.engine.getDiagnostics();
  assert.equal(diag.hardware, true);
  assert.ok(Math.abs(diag.aoaDeg - (h.engine.pitch - diag.flightPathDeg)) < 1e-6); // wings level
  // Commands never exceed the rig's +/-30 degree range.
  h.engine.setDemoCommand({ pitchOffset: 20, rollTarget: 0 });
  h.engine.setPhysicsInputs({ protection: false });
  h.run(3000);
  assert.ok(Math.max(...h.sentTargets) <= 30);
  // Opening the switch parks the engine at once and stops the target stream.
  const sent = h.sentTargets.length;
  h.sim.setSwitch(false);
  h.run(200);
  assert.equal(h.flying(), false);
  assert.equal(h.link.telemetry.drive, 0);
  assert.equal(h.sentTargets.length, sent);
});

test('Stop servos holds until Resume: no targets, flight paused, rig outputs off', () => {
  const h = hilHarness();
  h.sim.setSwitch(true);
  h.run(400);
  h.engine.setDemoCommand({ pitchOffset: 6, rollTarget: 0 });
  h.run(500);
  assert.equal(h.flying(), true);
  assert.ok(h.link.stopServos());
  assert.equal(h.link.held, true);
  const sent = h.sentTargets.length;
  h.run(1000);
  assert.equal(h.sentTargets.length, sent);       // the 25 Hz stream does not restart the servos
  assert.equal(h.flying(), false);                // the Connected flight is paused
  assert.equal(h.link.telemetry.drive, 1);        // READY: calibrated, no target, outputs off
  assert.deepEqual(h.sim.pulses, [0, 0]);
  assert.equal(h.link.resumeServos(), true);
  assert.equal(h.link.resumeServos(), false);
  h.run(300);
  assert.equal(h.flying(), true);
  assert.ok(h.sentTargets.length > sent);
  assert.ok(h.events.some(([, message]) => /Servos resumed/.test(message)));
});

test('Connected flight pauses on stale rig telemetry and on an IMU fault', () => {
  const h = hilHarness();
  h.sim.setSwitch(true);
  h.run(400);
  assert.equal(h.flying(), true);
  // Brief 1-2 frame IMU glitch (< 150 ms) is bridged without disarming the engine.
  h.sim.setImuValid(false);
  h.run(100);
  assert.equal(h.link.followReady, true);
  assert.equal(h.flying(), true);
  // Sustained IMU fault (>= 150 ms): engine sensor fault, parked.
  h.run(100);
  assert.equal(h.flying(), false);
  h.sim.setImuValid(true);
  h.run(300);
  assert.equal(h.flying(), true);
  // A 40 deg limit fault clears with X once back inside +/-40 deg (e.g. 35 deg).
  h.sim.pitch = 40.5;
  h.run(50);
  assert.equal(h.link.telemetry.fault, 7);
  h.sim.pitch = 35;
  h.link.stopServos();
  h.run(50);
  assert.equal(h.link.telemetry.fault, 0);
  h.link.resumeServos();
  h.sim.pitch = 4;
  h.run(200);
  assert.equal(h.flying(), true);
  // Rig goes silent: after 1 s the link is stale; the app then feeds an
  // invalid state and the engine parks. The rig itself stops after 500 ms.
  for (let t = 0; t < 1200; t += 10) { h.engine.step(10); h.advance(10); }
  h.link.tick();
  assert.equal(h.link.fresh, false);
  h.engine.setRigState({ pitchDeg: NaN, valid: false, armed: false });
  h.engine.step(20);
  assert.equal(h.flying(), false);
});

test('Connected recordings carry the rig columns', () => {
  const recorder = new Recorder();
  recorder.start();
  recorder.append('serial', 77, { type: 'T', seq: 1, pitch: 4, sensorValid: true }, null, null,
    { rigBootId: 77, rigFresh: true, rigPitchDeg: 4, rigCommandDeg: 4.5, rigTargetDeg: 4.5,
      rigDrive: 'MOVING', rigLeftUs: 1540, rigRightUs: 1460, rigFault: 0 });
  const csv = recorder.toCsv();
  assert.match(csv.split('\r\n')[0], /rigBootId,rigFresh,rigPitchDeg,rigCommandDeg,rigTargetDeg,rigDrive,rigLeftUs,rigRightUs,rigFault$/);
  assert.match(csv, /"MOVING","1540","1460","0"/);
});
