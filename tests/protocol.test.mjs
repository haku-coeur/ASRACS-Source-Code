import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, query, ping, calibrate, virtual } from '../dashboard/communication/protocol.js';
import { PhysicsDevice } from '../simulation/physics-device.js';

function connected() {
  // The browser Demo simulator: same framing as the ESP32, generic physics.
  const device = new PhysicsDevice();
  const lines = [];
  device.start(line => lines.push(line));
  device.stop(); // deterministic manual clock; callback is installed below
  device.onLine = line => lines.push(line);
  return { device, lines, messages: () => lines.map(parseLine) };
}

test('protocol accepts exact wire shapes and converts booleans', () => {
  const { messages } = connected();
  const [identity, telemetry] = messages();
  assert.deepEqual(identity, { type: 'I', name: 'ASRACS', version: 2,
    variant: 'B', bootId: identity.bootId, capability: 'INHIBITED' });
  assert.equal(telemetry.type, 'T');
  assert.equal(telemetry.killed, true);
  assert.equal(telemetry.sensorValid, true);
  assert.equal(telemetry.link, false);
  assert.equal(telemetry.calibrating, false);
  assert.equal(Object.keys(telemetry).length, 28);
  assert.equal(telemetry.protocol, 2);
  assert.equal(telemetry.envelope, 256); // killed: envelope not evaluated
  assert.equal(telemetry.loadFactor, 1);
});

test('parser accepts firmware sketch telemetry format and field placement', () => {
  // Illustrative vector populated using the snprintf field order in
  // firmware/asracs/asracs.ino; it is not a captured physical device frame.
  const line = 'T,0,0,0,1,1,0,0.000,0.000,0.000,0.000,0.000,0,1,0.000,1000.000,80.000,1000.000,0.000,0.500,0,0,1,0,0.000,256,0.000\n';
  const frame = parseLine(line);
  assert.equal(frame.type, 'T');
  assert.equal(frame.killed, true);
  assert.equal(frame.sensorValid, true);
  assert.equal(frame.calibrated, false);
  assert.equal(frame.targetAlt, 1000);
  assert.equal(frame.speed, 80);
  assert.equal(frame.throttle, 0.5);
  assert.equal(frame.errors, 1);
  assert.equal(frame.gamma, 0);
  assert.equal(frame.envelope, 256);
  assert.equal(frame.loadFactor, 0);
  // The live link refuses v1 frames; offline analysis may opt into them.
  const v1 = 'T,0,0,0,1,1,0,0.000,0.000,0.000,0.000,0.000,0,1,0.000,1000.000,80.000,1000.000,0.000,0.500,0,0,1,0,0.000\n';
  assert.equal(parseLine(v1), null);
  assert.equal(parseLine(v1, { legacy: true }).protocol, 1);
  assert.equal(parseLine(v1, { legacy: true }).envelope, null);
  assert.equal(parseLine('I,ASRACS,1,B,4,INHIBITED\n'), null);
  assert.equal(parseLine('I,ASRACS,1,B,4,INHIBITED\n', { legacy: true }).version, 1);
});

test('malformed telemetry and identity are discarded in full', () => {
  const { lines } = connected();
  const valid = lines[1];
  const withField = (index, value) => {
    const fields = valid.trimEnd().split(','); fields[index] = value; return `${fields.join(',')}\n`;
  };
  assert.notEqual(parseLine(valid), null);
  for (const bad of [withField(4, '2'), withField(3, '4'), withField(20, '5'),
    valid.replace(/,[^,]*\n$/, ',NaN\n'), valid.replace(/^T,/, 'T,,'),
    valid.trimEnd() + ',0\n', valid.replace(',90,', ',Infinity,'),
    valid.repeat(4), 'I,ASRACS,1,B,1,INHIBITED\n', 'I,ASRACS,3,B,1,INHIBITED\n',
    valid.replace(/,[^,]*,[^,]*\n$/, ',512,1\n'),
    'I,ASRACS,1,B,1,ACTUATED\n', 'E,0,bad\n', 'K,0,Q\n']) {
    assert.equal(parseLine(bad), null, bad.slice(0, 70));
  }
  assert.deepEqual(parseLine(valid), parseLine(valid));
});

test('host command builders reject invalid IDs, gaps, and nonfinite values', () => {
  assert.equal(query(1), 'Q,1\n');
  assert.equal(ping(65535), 'P,65535\n');
  assert.equal(calibrate(9), 'C,9\n');
  assert.equal(virtual(3, {gamma: -20, targetPitch: 25, targetAlt: 10000,
    speed: 300, throttle: 1, protection: true}), 'V,3,-20,25,10000,300,1,1\n');
  for (const id of [0, 65536, 1.5, NaN, '1']) assert.throws(() => query(id));
  for (const config of [undefined, {}, {gamma: 0, targetPitch: 0, targetAlt: 0,
    speed: 0, throttle: NaN, protection: 0}, {gamma: 0, targetPitch: 0,
    targetAlt: 0, speed: 0, throttle: 0, protection: '0'}])
    assert.throws(() => virtual(1, config));
});

test('simulation wire commands, switch priority, calibration, and faults', () => {
  const { device, lines, messages } = connected();
  device.send(query(7));
  assert.deepEqual(messages().slice(-3).map(x => x.type), ['K', 'I', 'T']);
  device.send(calibrate(8));
  assert.deepEqual(messages().at(-2), {type:'K', id:8, verb:'C'});
  assert.equal(messages().at(-1).calibrating, true);
  assert.equal(messages().at(-1).state, 0);
  device.step(2000);
  assert.equal(messages().at(-1).calibrated, true);
  device.setSwitch(false);
  assert.equal(messages().at(-1).state, 0);
  device.step(100);
  assert.equal(messages().at(-1).state, 3);
  device.send(calibrate(9));
  assert.deepEqual(messages().at(-1), {type:'E', id:9, code:'KILLED'});
  device.setFault('sensor', true);
  assert.equal(messages().at(-1).state, 2);
  assert.equal(messages().at(-1).sensorValid, false);
  device.setSwitch(true);
  assert.equal(messages().at(-1).state, 0);
  const before = lines.length;
  device.setFault('telemetry', true);
  device.step(1100);
  assert.equal(lines.length, before);
  device.setFault('telemetry', false);
  assert.ok(messages().at(-1).drops > 0);
  assert.equal(messages().every(Boolean), true);
});

test('virtual configuration is atomic and recovery requires safe dwell', () => {
  const { device, messages } = connected();
  device.setSwitch(false);
  device.step(100);
  device.send(virtual(1, {gamma:0, targetPitch:0, targetAlt:2000,
    speed:80, throttle:0.5, protection:true}));
  device.setAttitude({pitch:16, roll:0});
  device.step(100);
  assert.equal(messages().at(-1).recovery, 2);
  device.setAttitude({pitch:7, roll:0});
  device.step(400);
  assert.equal(messages().at(-1).recovery, 2);
  device.step(200);
  assert.equal(messages().at(-1).recovery, 3);
  const gamma = device.config.gamma;
  device.send('V,2,0,0,1000,80,NaN,1\n');
  assert.deepEqual(messages().at(-1), {type:'E', id:2, code:'RANGE'});
  assert.equal(device.config.gamma, gamma);
});

test('reboot rotates identity and clears liveness and pending calibration', () => {
  const { device, messages } = connected();
  const boot = device.bootId;
  device.send(ping(5));
  device.send(calibrate(6));
  device.reset();
  assert.notEqual(device.bootId, boot);
  assert.equal(messages().at(-2).bootId, device.bootId);
  assert.equal(messages().at(-1).link, false);
  assert.equal(messages().at(-1).calibrating, false);
});

test('read-only Q synchronization preserves device virtual configuration', () => {
  const { device, messages } = connected();
  const selected = { gamma: -4, targetPitch: 8, targetAlt: 2300,
    speed: 105, throttle: 0.7, protection: true };
  device.send(virtual(1, selected));
  const committed = structuredClone(device.config);
  device.send(query(2));
  assert.deepEqual(device.config, committed);
  assert.deepEqual(messages().slice(-3).map(message => message.type), ['K','I','T']);
  assert.equal(messages().at(-1).targetAlt, selected.targetAlt);
  assert.equal(messages().at(-1).protection, true);
});

test('protocol v2 refuses host attempts to disable onboard protection', () => {
  const { device, messages } = connected();
  const before = structuredClone(device.config);
  assert.throws(() => virtual(1, { gamma: 0, targetPitch: 0, targetAlt: 1000,
    speed: 80, throttle: 0.5, protection: false }), /protection must be on/);
  device.send('V,4,0,0,1000,80,0.5,0\n');
  assert.deepEqual(messages().at(-1), { type: 'E', id: 4, code: 'RANGE' });
  assert.deepEqual(device.config, before);
});

test('heartbeat freshness and link fault are visible without stopping device telemetry', () => {
  const { device, messages } = connected();
  device.send(ping(1));
  device.step(1500);
  assert.equal(messages().at(-1).link, true);
  device.step(100);
  assert.equal(messages().at(-1).link, false);
  device.send(ping(2));
  assert.equal(messages().at(-1).type, 'K');
  device.step(100);
  assert.equal(messages().at(-1).link, true);
  device.setFault('link', true);
  device.send(ping(3));
  device.step(100);
  assert.equal(messages().at(-1).link, false);
  device.setFault('link', false);
  assert.equal(messages().at(-1).link, true);
});

test('command boundary and malformed lines never mutate virtual configuration', () => {
  const { device, messages } = connected();
  const before = structuredClone(device.config);
  for (const line of ['V,1,0,0,0,0,0,', 'V,1,0,0,0,0,0,2',
    'V,1,0,0,0,0,0,1,extra', 'V,1,0,0,0,0,0,1\nQ,2',
    `V,1,${'0'.repeat(100)}`, 'Z,1', 'V,0,0,0,0,0,0,1']) {
    device.send(line);
    assert.equal(messages().at(-1).type, 'E');
    assert.deepEqual(device.config, before);
  }
  assert.ok(messages().at(-1).id === 0);
});

test('calibration failure stays latched until another valid calibration', () => {
  const { device, messages } = connected();
  device.send(calibrate(1));
  device.setFault('sensor', true);
  assert.equal(messages().at(-1).calibrating, false);
  assert.equal(messages().at(-1).calibrated, false);
  device.setFault('sensor', false);
  device.step(2500);
  assert.equal(messages().at(-1).calibrated, false);
  device.send(calibrate(2));
  device.step(2000);
  assert.equal(messages().at(-1).calibrated, true);
});

test('time stepping and generated command size are deterministic', () => {
  const a = connected();
  const b = connected();
  a.device.setSwitch(false);
  b.device.setSwitch(false);
  a.device.step(1230);
  for (let i = 0; i < 123; i++) b.device.step(10);
  const ta = a.messages().at(-1), tb = b.messages().at(-1);
  for (const key of ['ms','state','pitch','roll','altitude','vs','recovery'])
    assert.equal(ta[key], tb[key], key);
  const cmd = virtual(65535, {gamma:-20, targetPitch:25, targetAlt:10000,
    speed:300, throttle:0.999999999999, protection:1});
  assert.ok(cmd.trimEnd().length <= 96);
  assert.equal(parseLine('T,' + '0,'.repeat(24) + '\n'), null);
});

test('malformed numeric fuzz never becomes a telemetry frame', () => {
  const { lines } = connected();
  const valid = lines[1].trimEnd().split(',');
  for (let field = 1; field < valid.length; field++) {
    for (const bad of ['', 'NaN', 'Infinity', '12junk', '1 2', '0x10']) {
      const candidate = [...valid]; candidate[field] = bad;
      assert.equal(parseLine(candidate.join(',')), null, `field ${field}: ${bad}`);
    }
  }
});

test('stall recovery needs a speed margin; a low-speed stall ends in the landing advisory', () => {
  const { device, messages } = connected();
  device.setSwitch(false);
  device.step(100);
  // 40 kt is below the 1 g stall speed: lowering the nose cannot satisfy the
  // recovery criteria (speed >= 1.1 Vs, |AoA| < 8, wings level for 500 ms).
  device.send(virtual(1, {gamma:0, targetPitch:0, targetAlt:2000,
    speed:40, throttle:0, protection:true}));
  device.setAttitude({pitch:16, roll:0});
  device.step(100);
  assert.equal(messages().at(-1).recovery, 2);
  device.setAttitude({pitch:7, roll:0});
  device.step(700);
  assert.equal(messages().at(-1).recovery, 2); // safe-looking pitch alone is insufficient
  let landedAt = null;
  for (let second = 0; second < 120 && landedAt === null; second++) {
    device.step(1000);
    if (messages().at(-1).recovery === 4) landedAt = second;
  }
  assert.ok(landedAt !== null, 'LANDING advisory latched');
  for (let i = 0; i < 6; i++) device.step(60000);
  const last = messages().at(-1);
  assert.equal(last.recovery, 4);
  assert.equal(last.altitude, 0);
  assert.equal(last.vs, 0);
  assert.equal(device.getDiagnostics().groundContact, true);
  // A fresh V resets the advisory; the same stall at a usable speed recovers.
  device.reset();
  device.setSwitch(false);
  device.step(100);
  device.send(virtual(2, {gamma:0, targetPitch:0, targetAlt:2000,
    speed:80, throttle:0.5, protection:true}));
  assert.equal(messages().at(-1).recovery, 0);
  assert.equal(messages().at(-1).speed, 80);
  device.setAttitude({pitch:16, roll:0});
  device.step(100);
  assert.equal(messages().at(-1).recovery, 2);
  device.setAttitude({pitch:4, roll:0});
  device.step(1000);
  assert.equal(messages().at(-1).recovery, 3); // CLIMB toward the 2,000 ft target
});
