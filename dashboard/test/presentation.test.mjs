import test from 'node:test';
import assert from 'node:assert/strict';
import { systemMode, degradedReasons, flightPresentation, envelopeView, engineStall,
  raisedEnvelope, DEGRADED_FLAGS, stickReadout, rigPauseReason, toolbarCalibration, STICK_RANGE } from '../js/presentation.js';
import { ENVELOPE } from '../../simulation/envelope.js';

// Engine T frame (both modes) and rig D frame (Connected).
const frame = patch => ({ state: 3, killed: false, sensorValid: true, calibrated: true,
  calibrating: false, recovery: 0, link: true, envelope: 0, ...patch });
const rigFrame = patch => ({ state: 3, killed: false, sensorValid: true, calibrated: true,
  calibrating: false, link: true, flags: 0, armed: true, drive: 3, servoCalibrated: true,
  calStep: 0, fault: 0, speed: 15, calMode: 0, ...patch });
const rig = (d = rigFrame(), patch = {}) => ({ attached: true, compatible: true, fresh: true, d, ...patch });
const demo = (patch = {}, t = frame()) => ({ mode: 'demo', attached: true, compatible: true,
  fresh: true, t, groundContact: false, ...patch });
const connected = (rigContext = rig(), t = frame(), patch = {}) => ({ mode: 'connected', attached: true,
  compatible: true, fresh: true, t, groundContact: false, rig: rigContext, ...patch });

test('Demo System mode follows the engine in priority order', () => {
  const cases = [
    [demo({ attached: false, compatible: false, fresh: false, t: null }), 'disconnected'],
    [demo({ compatible: false, fresh: false, t: null }), 'initializing'],
    [demo({ fresh: false }), 'stale'],
    [demo({}, frame({ calibrating: true, killed: true })), 'calibrating'],
    [demo({}, frame({ killed: true, state: 0, envelope: ENVELOPE.NOT_EVALUATED })), 'standby'],
    [demo({}, frame({ state: 2, sensorValid: false })), 'fault'],
    [demo({}, frame({ envelope: ENVELOPE.NOT_EVALUATED })), 'degraded'],
    [demo(), 'active'],
  ];
  for (const [input, expected] of cases) assert.equal(systemMode(input).mode, expected, JSON.stringify(input));
  assert.equal(systemMode(demo({}, frame({ killed: true }))).detail, 'Demo parked.');
});

test('Connected System mode follows the rig: switch, IMU, servo calibration, arming, faults', () => {
  const cases = [
    [connected({ attached: false }), 'disconnected', 'No ESP32 rig connected.'],
    [connected(rig(null, { compatible: false })), 'initializing'],
    [connected(rig(rigFrame(), { fresh: false })), 'stale'],
    [connected(rig(rigFrame({ calibrating: true, killed: true }))), 'calibrating', 'IMU calibration: keep the model still.'],
    [connected(rig(rigFrame({ drive: 4, calStep: 2 }))), 'calibrating', 'Servo calibration: attaching at the current angle. Hands clear of the model.'],
    [connected(rig(rigFrame({ killed: true, state: 0, drive: 0 }))), 'standby', 'Physical switch open: servos unpowered.'],
    [connected(rig(rigFrame({ state: 2, sensorValid: false }))), 'fault'],
    [connected(rig(rigFrame({ drive: 5, fault: 2 }))), 'fault', 'not following: the model did not reach the commanded angle (blocked shaft or slipping horn).'],
    [connected(rig(rigFrame({ servoCalibrated: false, drive: 0 }))), 'setup', 'Calibrate the servos in Settings.'],
    [connected(rig(rigFrame({ servoCalibrated: false, drive: 0 }), { report: { haveL: true, haveR: false } })), 'setup', 'Left servo done: calibrate the right servo in Settings.'],
    [connected(rig(rigFrame({ servoCalibrated: false, drive: 0 }), { report: { haveL: false, haveR: true } })), 'setup', 'Right servo done: calibrate the left servo in Settings.'],
    [connected(rig(rigFrame({ drive: 4, calStep: 3, calMode: 2 }))), 'calibrating', 'Right servo calibration: measuring 6° nose up. Hands clear of the model.'],
    [connected(rig(rigFrame({ drive: 4, calStep: 4, calMode: 3 }))), 'calibrating', 'Pair check: measuring 6° nose down. Hands clear of the model.'],
    [connected(rig(rigFrame({ armed: false, drive: 0 }))), 'setup', 'Switch was closed at power-up: open it once to arm the servos.'],
    [connected(rig(rigFrame({ drive: 0 }), { held: true })), 'standby', 'Stopped from the dashboard. Resume servos in Settings to fly again.'],
    [connected(rig(rigFrame({ link: false }))), 'degraded', 'rig reports host heartbeat lost'],
    [connected(), 'active', 'Rig follows the flight at up to 15°/s.'],
  ];
  for (const [input, mode, detail] of cases) {
    const result = systemMode(input);
    assert.equal(result.mode, mode, JSON.stringify(input.rig));
    if (detail) assert.equal(result.detail, detail);
  }
  assert.equal(systemMode(connected(rig(rigFrame({ drive: 5, fault: 2 })))).label, 'Servo fault');
  assert.equal(systemMode(connected(rig(rigFrame({ armed: false })))).label, 'Setup required');
});

test('every degraded reason is reported with its own text', () => {
  for (const [bit, label] of DEGRADED_FLAGS)
    assert.deepEqual(degradedReasons(connected(rig(rigFrame({ flags: bit })))), [label]);
  assert.deepEqual(degradedReasons(connected(rig(rigFrame({ link: false })))), ['rig reports host heartbeat lost']);
  assert.deepEqual(degradedReasons(demo({}, frame({ envelope: ENVELOPE.NOT_EVALUATED }))), ['envelope not evaluated']);
  assert.deepEqual(degradedReasons(demo({}, frame({ envelope: null }))), ['envelope not evaluated']);
  assert.deepEqual(degradedReasons(connected(rig(rigFrame({ flags: 4096 | 1024 | 8 })))), []); // handled as setup/info
  const many = systemMode(connected(rig(rigFrame({ flags: 2048 | 512, link: false }))));
  assert.equal(many.detail, 'gyro-only attitude · recovered from an abnormal reset · rig reports host heartbeat lost');
});

test('the advisory pill never shows a green Normal while nothing is flying', () => {
  for (const context of [demo({}, frame({ killed: true, state: 0 })), connected(rig(), frame({ killed: true, state: 0 }))]) {
    const parked = flightPresentation(context);
    assert.equal(parked.tone, 'standby');
    assert.equal(parked.label, 'Standby');
  }
  assert.match(flightPresentation(connected(rig(), frame({ killed: true }))).detail, /until the rig is armed/);
  assert.equal(flightPresentation(demo({ fresh: false })).label, 'Telemetry stale');
  assert.equal(flightPresentation(demo({ attached: false, fresh: false })).label, 'Disconnected');
  assert.equal(flightPresentation(demo({ compatible: false, fresh: false })).label, 'Verifying');
  assert.equal(flightPresentation(demo({}, frame({ calibrating: true }))).label, 'Calibrating');
  assert.equal(flightPresentation(demo({}, frame({ sensorValid: false }))).tone, 2);
});

test('advisory labels are the same engine rules in both modes', () => {
  const caution = ENVELOPE.STALL_WARNING | ENVELOPE.BANK_UPSET;
  for (const make of [t => demo({}, t), t => connected(rig(), t)]) {
    const warn = flightPresentation(make(frame({ recovery: 1, envelope: caution })));
    assert.deepEqual([warn.tone, warn.label, warn.detail], [1, 'Warning', 'Envelope caution: HIGH AOA · BANK.']);
    assert.equal(flightPresentation(make(frame({ recovery: 1 }))).detail, 'Protection is limiting the AoA demand.');
    assert.equal(flightPresentation(make(frame({ recovery: 2, envelope: ENVELOPE.STALL }))).label, 'Recovery');
    assert.equal(flightPresentation(make(frame({ recovery: 3 }))).label, 'Climb');
    assert.equal(flightPresentation(make(frame({ recovery: 4 }))).label, 'Landing');
    assert.deepEqual(Object.values(flightPresentation(make(frame()))).slice(0, 2), [0, 'Normal']);
  }
  assert.match(flightPresentation(connected(rig(), frame({ recovery: 2 }))).detail, /The rig follows\./);
  assert.equal(flightPresentation(connected(rig(), frame(), { groundContact: true })).label, 'Ground contact');
});

test('stall cue follows the engine envelope bit in both modes', () => {
  const stalled = frame({ envelope: ENVELOPE.STALL | ENVELOPE.STALL_WARNING, recovery: 1 });
  assert.equal(engineStall(stalled), true);
  assert.equal(engineStall({ ...stalled, killed: true }), false);
  assert.equal(engineStall({ ...stalled, envelope: ENVELOPE.NOT_EVALUATED | ENVELOPE.STALL }), false);
  assert.equal(flightPresentation(demo({}, stalled)).label, 'Stall');
  assert.equal(flightPresentation(connected(rig(), stalled)).label, 'Stall');
  // Recovery takes precedence over the raw stall cue.
  assert.equal(flightPresentation(demo({}, { ...stalled, recovery: 2 })).label, 'Recovery');
});

test('envelope view distinguishes unknown, inactive, clear and active', () => {
  assert.equal(envelopeView(demo({ fresh: false })).basis, 'No current data');
  const inactive = envelopeView(demo({}, frame({ envelope: ENVELOPE.NOT_EVALUATED })));
  assert.deepEqual([inactive.evaluated, inactive.flags, inactive.basis], [false, 0, 'Not evaluated']);
  assert.deepEqual([envelopeView(demo()).evaluated, envelopeView(demo()).basis], [true, 'Browser model']);
  assert.equal(envelopeView(connected()).basis, 'Engine · rig pitch');
  const active = envelopeView(demo({}, frame({ envelope: ENVELOPE.OVERSPEED | ENVELOPE.LOAD_HIGH })));
  assert.deepEqual(active.active, ['OVERSPEED', 'LOAD +']);
  assert.match(active.summary, /^Active: OVERSPEED · LOAD \+\. Advisory only/);
  assert.equal(envelopeView(demo({}, frame({ envelope: undefined }))).evaluated, false);
});

test('newly raised envelope bits are reported once', () => {
  assert.deepEqual(raisedEnvelope(0, ENVELOPE.LOW_SPEED), ['LOW SPEED']);
  assert.deepEqual(raisedEnvelope(ENVELOPE.LOW_SPEED, ENVELOPE.LOW_SPEED), []);
  assert.deepEqual(raisedEnvelope(ENVELOPE.LOW_SPEED, ENVELOPE.LOW_SPEED | ENVELOPE.STALL), ['STALL']);
  assert.deepEqual(raisedEnvelope(ENVELOPE.NOT_EVALUATED, ENVELOPE.BANK_UPSET), ['BANK']);
  assert.deepEqual(raisedEnvelope(0, ENVELOPE.NOT_EVALUATED), []);
  assert.deepEqual(raisedEnvelope(undefined, null), []);
});

test('the stick readout says what the stick asks for, or why it does nothing', () => {
  assert.deepEqual(STICK_RANGE, { pitchDeg: 10, bankDeg: 25 });
  assert.equal(stickReadout({ pitch: 0, roll: 0 }), 'Centred');
  assert.equal(stickReadout({ pitch: 0.03, roll: -0.03 }), 'Centred');      // inside the dead zone
  assert.equal(stickReadout({ pitch: 0.6, roll: 0 }), 'Nose up 6°');
  assert.equal(stickReadout({ pitch: -1, roll: 0 }), 'Nose down 10°');
  assert.equal(stickReadout({ pitch: 0, roll: 0.48 }), 'Bank right 12°');
  assert.equal(stickReadout({ pitch: 0.3, roll: -1 }), 'Nose up 3° · Bank left 25°');
  assert.equal(stickReadout({ pitch: 1, roll: 1 }, { active: false, mode: 'demo' }), 'Parked · press Arm to fly');
  assert.equal(stickReadout({ pitch: 1, roll: 1 }, { active: false, mode: 'connected' }), 'Paused until the rig is ready');
  assert.equal(stickReadout(undefined), 'Centred');
});

test('a paused Connected flight names the reason', () => {
  const cases = [
    [rig(rigFrame(), { fresh: false }), 'rig telemetry stale'],
    [rig(rigFrame({ killed: true, state: 0 })), 'physical switch open'],
    [rig(rigFrame({ drive: 4, calStep: 2 })), 'servo calibration running'],
    [rig(rigFrame({ calibrating: true, state: 1 })), 'IMU calibration running'],
    [rig(rigFrame({ state: 2, sensorValid: false })), 'IMU not ready'],
    [rig(rigFrame({ drive: 5, fault: 3 })), /^servo fault \(no rotation/],
    [rig(rigFrame({ servoCalibrated: false, drive: 0 })), 'servos not calibrated'],
    [rig(rigFrame({ armed: false, drive: 0 })), 'switch was closed at power-up: open it once'],
    [rig(rigFrame({ drive: 1 }), { held: true }), 'servos stopped from the dashboard'],
  ];
  for (const [context, expected] of cases) {
    if (expected instanceof RegExp) assert.match(rigPauseReason(context), expected);
    else assert.equal(rigPauseReason(context), expected);
  }
});

test('the toolbar Calibrate button does the calibration the rig can do now', () => {
  const at = (d, patch = {}, calMode = 0, extra = {}) => toolbarCalibration({ mode: 'connected', rig: rig(rigFrame(d), patch), calMode, ...extra });
  assert.deepEqual(toolbarCalibration({ mode: 'demo' }).disabled, true);
  assert.equal(toolbarCalibration({ mode: 'demo' }).label, 'Calibrate');
  assert.equal(at({}, { fresh: false }).disabled, true);
  const imu = at({ killed: true, state: 0 });
  assert.deepEqual([imu.label, imu.action, imu.disabled], ['Calibrate IMU', 'imu', false]);
  assert.deepEqual([at({ drive: 4 }).label, at({ drive: 4 }).disabled], ['Calibrating…', true]);
  assert.deepEqual([at({ calibrating: true }).label, at({ calibrating: true }).disabled], ['Calibrating…', true]);
  assert.match(at({ armed: false }).title, /open the switch once/i);
  assert.equal(at({ armed: false }).disabled, true);
  assert.match(at({ state: 2, sensorValid: false }).title, /IMU first/);
  assert.match(at({ pitch: 25 }).title, /±18°/);
  const servo = at({});
  assert.deepEqual([servo.label, servo.action, servo.disabled], ['Calibrate servos', 'servo', false]);
  assert.match(servo.title, /BENCH_CAL_UNCOUPLED/);
  assert.equal(at({}, {}, 1).label, 'Calibrate left');
  assert.equal(at({}, {}, 2).label, 'Calibrate right');
  assert.equal(at({}, {}, 3).disabled, true);                                   // servos not calibrated yet
  assert.equal(at({}, {}, 3).label, 'Check pair');
  assert.equal(at({}, { report: { haveL: true, haveR: true } }, 3).action, 'servo');
  assert.equal(at({}, {}, 0, { busy: true }).disabled, true);
  // First calibration: direction unknown, so the model must start within ±3° of level.
  assert.equal(at({ pitch: 2.5 }).disabled, false);
  assert.equal(at({ pitch: -4 }).disabled, true);
  assert.match(at({ pitch: -4 }).title, /level by hand \(within ±3°\)/);
  const measured = { report: { haveL: true, haveR: true } };
  assert.equal(at({ pitch: -10 }, measured).disabled, false);              // direction known: ±18° applies
  assert.equal(at({ pitch: -10 }, { report: { haveL: true, haveR: false } }, 1).disabled, false);
  assert.equal(at({ pitch: -10 }, { report: { haveL: true, haveR: false } }, 2).disabled, true);
});
