import test from 'node:test';
import assert from 'node:assert/strict';
import { DeviceClient } from '../js/device-client.js';
import { SimulationDevice } from '../../simulation/device.js';

const identity = boot => `I,ASRACS,2,B,${boot},INHIBITED\n`;
const telemetry = (seq, { speed = 80, targetAlt = 1000, gamma = 0,
  targetPitch = 0, throttle = 0.5, protection = 1 } = {}) =>
  `T,${seq},${seq*100},0,1,1,1,0,0,0,0,0,1,${protection},${targetPitch},${targetAlt},${speed},1000,0,${throttle},0,0,0,0,${gamma},256,1\n`;
const command = line => line.trimEnd().split(',');

function linked(source = 'simulation') {
  let time = 100;
  const writes = [];
  const events = [];
  const client = new DeviceClient({ clock: () => time,
    onEvent: (message, kind) => events.push({message,kind}) });
  client.attach(source, line => writes.push(line));
  return { client, writes, events, setTime: value => {time=value} };
}

test('connect and reconnect request Q only and accept device config', () => {
  const { client, writes } = linked('serial');
  assert.equal(client.sendQuery(), true);
  assert.deepEqual(writes.map(line => command(line)[0]), ['Q']);
  client.receive(identity(2));
  client.receive(telemetry(1, {speed: 117, targetAlt: 2400}));
  assert.equal(client.confirmed.speed, 117);
  client.detach();
  client.attach('serial', line => writes.push(line));
  client.sendQuery();
  assert.deepEqual(writes.map(line => command(line)[0]), ['Q','Q']);
  assert.equal(client.confirmed, null);
});

test('coalesced tape edits retain all fields through old telemetry and V/Q acknowledgements', () => {
  const { client, writes } = linked();
  client.receive(identity(3));
  client.receive(telemetry(1));
  assert.equal(client.requestVirtual({speed: 110}), true);
  assert.equal(client.requestVirtual({targetAlt: 2000}), true);
  assert.deepEqual(writes.map(line => command(line)[0]), ['V']);
  assert.equal(client.config.speed, 110);
  assert.equal(client.config.targetAlt, 2000);
  client.receive(telemetry(2)); // Delayed old snapshot must not erase the queued proposal.
  assert.equal(client.config.speed, 110);
  assert.equal(client.config.targetAlt, 2000);
  const firstV = command(writes[0]);
  client.receive(`K,${firstV[1]},V\n`);
  assert.deepEqual(writes.map(line => command(line)[0]), ['V','Q']);
  const firstQ = command(writes[1]);
  client.receive(`K,${firstQ[1]},Q\n`);
  client.receive(identity(3));
  client.receive(telemetry(3, {speed:110}));
  assert.deepEqual(writes.map(line => command(line)[0]), ['V','Q','V']);
  const secondV = command(writes[2]);
  assert.equal(Number(secondV[4]), 2000); // targetAlt
  assert.equal(Number(secondV[5]), 110); // speed
  client.receive(`K,${secondV[1]},V\n`);
  const secondQ = command(writes[3]);
  client.receive(`K,${secondQ[1]},Q\n`);
  client.receive(identity(3));
  client.receive(telemetry(4, {speed:110,targetAlt:2000}));
  assert.equal(client.desired, null);
  assert.equal(client.busy, false);
  assert.equal(client.confirmed.targetAlt, 2000);
  client.detach();
});

test('stale and boot changes clear queued edits and block further V writes', () => {
  const { client, writes, setTime } = linked();
  client.receive(identity(4));
  client.receive(telemetry(1));
  client.requestVirtual({speed: 120});
  setTime(1200);
  client.tick();
  assert.equal(client.fresh, false);
  assert.equal(client.desired, null);
  assert.equal(client.requestVirtual({speed: 130}), false);
  assert.deepEqual(writes.map(line => command(line)[0]), ['V']);
  client.receive(identity(5));
  assert.equal(client.telemetry, null);
  assert.equal(client.confirmed, null);
  client.receive(telemetry(1, {speed: 90}));
  assert.equal(client.config.speed, 90);
  client.detach();
});

test('malformed identity cannot enable commands and old sequence is ignored', () => {
  const { client, writes } = linked('serial');
  client.receive('I,ASRACS,1,B,1,INHIBITED\n'); // protocol v1 firmware: reflash required
  client.receive(telemetry(1));
  assert.equal(client.compatible, false);
  assert.equal(client.requestVirtual({speed: 100}), false);
  assert.deepEqual(writes, []);
  client.receive(identity(7));
  client.receive(telemetry(5, {speed: 91}));
  assert.equal(client.receive(telemetry(4, {speed: 130})), false);
  assert.equal(client.confirmed.speed, 91);
  client.detach();
});

test('ACK and Q snapshot do not resend V when virtual speed evolves or rounds', () => {
  const { client, writes } = linked();
  client.receive(identity(8));
  client.receive(telemetry(1));
  client.requestVirtual({ speed: 81.2344 });
  const v = command(writes[0]);
  assert.equal(Number(v[5]), 81.234); // Protocol rounds to 0.001.
  client.receive(`K,${v[1]},V\n`);
  const q = command(writes[1]);
  client.receive(`K,${q[1]},Q\n`);
  client.receive(identity(8));
  client.receive(telemetry(2, { speed: 81.25 })); // ACTIVE virtual speed may evolve.
  assert.deepEqual(writes.map(line => command(line)[0]), ['V','Q']);
  assert.equal(client.desired, null);
  assert.equal(client.confirmed.speed, 81.25);
  client.detach();
});

test('lost V acknowledgement queries before any retry and leaves ambiguous edit for review', () => {
  const { client, writes } = linked();
  client.receive(identity(9));
  client.receive(telemetry(1));
  client.requestVirtual({ speed: 120 });
  const v = command(writes[0]);
  client.timeout('V', Number(v[1]));
  assert.deepEqual(writes.map(line => command(line)[0]), ['V','Q']);
  const q = command(writes[1]);
  client.receive(`K,${q[1]},Q\n`);
  client.receive(identity(9));
  client.receive(telemetry(2, { speed: 121 }));
  assert.deepEqual(writes.map(line => command(line)[0]), ['V','Q']);
  assert.equal(client.desired, null);
  assert.equal(client.confirmed.speed, 121);
  client.detach();
});

test('same synchronous simulator wire path settles V without duplicate replay', () => {
  const simulator = new SimulationDevice();
  const writes = [];
  const client = new DeviceClient();
  client.attach('simulation', line => { writes.push(line); simulator.send(line); });
  simulator.onLine = line => client.receive(line);
  client.sendQuery();
  assert.equal(client.compatible, true);
  assert.equal(client.fresh, true);
  assert.equal(client.requestVirtual({ speed: 100 }), true);
  assert.deepEqual(writes.map(line => command(line)[0]), ['Q','V','Q']);
  assert.equal(client.desired, null);
  assert.equal(client.confirmed.speed, 100);
  client.detach();
});
