import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, parseRigLine, logRead, partialVirtual } from '../communication/protocol.js';
import { OnboardLogReader } from '../js/onboard-log.js';
import { DeviceClient } from '../js/device-client.js';
import { Recorder } from '../js/logger.js';

test('model sidecar validates source, confidence and numeric bounds', () => {
  const line = 'M,1,42,1000,1,1,256,1.12,4500,5000,1000,400,8000,2.5,3.2,1.1,90,1000,300';
  const model = parseLine(line);
  assert.equal(model?.type, 'M');
  assert.equal(model.confidence, 1);
  assert.equal(model.flags, 256);
  assert.equal(model.flightPathDeg, 2.5);
  assert.equal(parseLine(line.replace(',1.12,', ',NaN,')), null);
  assert.equal(parseLine(line.replace(',1,1,256,', ',1,2,256,')), null);
});

test('read-only log frames and command reject malformed records', () => {
  assert.equal(logRead(2, 0, 16), 'L,2,0,16\n');
  assert.throws(() => logRead(1, 0, 17), RangeError);
  assert.deepEqual(parseLine('H,1,8,10,12,256,1'),
    { type: 'H', version: 1, bootId: 8, oldest: 10, next: 12, capacity: 256, volatile: true });
  const row = parseLine('R,1,10,1000,0,3,256,0,0,1,0,0,0,2,1,90,1000,120');
  assert.equal(row?.type, 'R');
  assert.equal(row.az, 1);
  assert.equal(parseLine('R,1,10,1000,2,3,256,0,0,1,0,0,0,2,1,90,1000,120'), null);
});

test('Connected virtual edits require M capability and U updates only changed fields', () => {
  const writes = [];
  const client = new DeviceClient({ clock: () => 100 });
  client.attach('serial', line => writes.push(line));
  client.receive('I,ASRACS,2,B,9,INHIBITED\n');
  client.receive('T,1,100,0,1,1,1,0,0,0,0,0,1,1,0,1000,90,1000,0,0.26,0,0,0,0,0,0,1\n');
  assert.equal(client.requestVirtual({ throttle: 0.27 }), false);
  client.enablePartial();
  assert.equal(client.requestVirtual({ throttle: 0.27 }), true);
  assert.match(writes[0], /^U,1,16,/);
  assert.equal(writes[0].trimEnd().split(',')[6], '90'); // speed carried but unselected
  client.receive('K,1,U\n');
  assert.match(writes[1], /^Q,/);
  client.detach();
  assert.equal(client.partial, false);
  assert.equal(partialVirtual(2, 8, { gamma: 0, targetPitch: 1, targetAlt: 1000,
    speed: 95, throttle: .2, protection: true }), 'U,2,8,0,1,1000,95,0.2,1\n');
});

test('coalesced U keeps later throttle edit without reapplying speed', () => {
  const writes = [];
  const client = new DeviceClient({ clock: () => 100 });
  client.attach('serial', line => writes.push(line));
  client.receive('I,ASRACS,2,B,11,INHIBITED\n');
  client.receive('T,1,100,0,1,1,1,0,0,0,0,0,1,1,0,1000,90,1000,0,0.26,0,0,0,0,0,0,1\n');
  client.enablePartial();
  assert.equal(client.requestVirtual({ speed: 95 }), true);
  assert.match(writes[0], /^U,1,8,/);
  assert.equal(client.requestVirtual({ throttle: .3 }), true);
  client.receive('K,1,U\n');
  client.receive('K,2,Q\n');
  client.receive('T,2,200,0,1,1,1,0,0,0,0,0,1,1,0,1000,94.9,1000,0,0.26,0,0,0,0,0,0,1\n');
  assert.match(writes[2], /^U,3,16,/);
  client.receive('K,3,U\n');
  client.receive('K,4,Q\n');
  client.receive('T,3,300,0,1,1,1,0,0,0,0,0,1,1,0,1000,94.8,1000,0,0.3,0,0,0,0,0,0,1\n');
  assert.equal(client.desired, null);
  client.detach();
});

test('onboard retrieval is bounded, ordered, boot-scoped and exportable', () => {
  const sent = [], errors = [];
  let id = 1;
  const reader = new OnboardLogReader({ send: line => sent.push(line), nextId: () => id++, onError: message => errors.push(message) });
  reader.start();
  assert.equal(sent[0], 'L,1,0,16\n');
  reader.receive(parseRigLine('H,1,8,10,12,256,1'), 8);
  reader.receive(parseRigLine('R,2,10,1000,0,3,256,0,0,1,0,0,0,2,1,5.00,1500,1480'), 8);
  reader.receive(parseRigLine('R,2,11,2000,1,2,257,0,0,1,0,0,0,3,2,6.50,0,0'), 8);
  assert.equal(reader.done, true);
  assert.equal(reader.rows.length, 2);
  assert.match(reader.csv(), /bootId,index,ms,kind,.*,targetDeg,leftUs,rightUs/);
  assert.match(reader.csv(), /"5","1500","1480"/);
  assert.match(reader.csv(), /"8","11","2000","1"/);
  reader.start();
  reader.receive(parseRigLine('H,1,9,0,1,256,1'), 8);
  assert.equal(reader.done, true);
  assert.match(errors.at(-1), /boot changed/);
});

test('invalid onboard model preserves flags without recording force estimates', () => {
  const recorder = new Recorder();
  recorder.start();
  recorder.append('serial', 9, { type: 'T', seq: 2, sensorValid: false }, null,
    { valid: false, confidence: 0, flags: 289, modelAgeMs: 120 });
  assert.equal(recorder.rows[0].modelFlags, 289);
  assert.equal(recorder.rows[0].modelValid, false);
  assert.equal(recorder.rows[0].liftN, undefined);
});

const logRow = index => parseRigLine(`R,2,${index},${index * 1000},0,3,256,0,0,1,0,0,0,2,1,5.00,1500,1480`);

test('onboard reader anchors first H.next while producer continues logging', () => {
  const sent = [], errors = [];
  let id = 1;
  const reader = new OnboardLogReader({ send: line => sent.push(line),
    nextId: () => id++, onError: message => errors.push(message) });
  reader.start();
  reader.receive(parseRigLine('H,1,8,10,30,256,1'), 8);
  for (let index = 10; index < 26; index++) reader.receive(logRow(index), 8);
  assert.equal(sent[1], 'L,2,26,4\n');
  reader.receive(parseRigLine('H,1,8,12,34,256,1'), 8);
  for (let index = 26; index < 30; index++) reader.receive(logRow(index), 8);
  assert.equal(reader.done, true);
  assert.equal(reader.rows.length, 20);
  assert.equal(reader.header.next, 30);
  assert.equal(sent.length, 2);
  assert.deepEqual(errors, []);
});

test('onboard reader stops safely if producer overwrites an unread snapshot page', () => {
  const sent = [], errors = [];
  let id = 1;
  const reader = new OnboardLogReader({ send: line => sent.push(line),
    nextId: () => id++, onError: message => errors.push(message) });
  reader.start();
  reader.receive(parseRigLine('H,1,8,10,40,256,1'), 8);
  for (let index = 10; index < 26; index++) reader.receive(logRow(index), 8);
  assert.equal(sent[1], 'L,2,26,14\n');
  reader.receive(parseRigLine('H,1,8,27,45,256,1'), 8);
  assert.equal(reader.done, true);
  assert.equal(reader.rows.length, 16);
  assert.match(errors.at(-1), /overwritten/);
  assert.equal(sent.length, 2);
});

test('onboard reader validates every page header and caps a moving ring at 256 rows', () => {
  const sent = [], errors = [];
  let id = 1;
  const reader = new OnboardLogReader({ send: line => sent.push(line),
    nextId: () => id++, onError: message => errors.push(message) });
  reader.start();
  reader.receive({ type:'H',version:1,bootId:8,oldest:0,next:3,capacity:512,volatile:true }, 8);
  assert.match(errors.at(-1), /header is invalid/);
  reader.start();
  for (let page = 0; page < 16; page++) {
    const oldest = page === 0 ? 1 : 1 + page;
    const next = 257 + page;
    reader.receive(parseRigLine(`H,1,8,${oldest},${next},256,1`), 8);
    for (let index = 1 + page * 16; index < 1 + (page + 1) * 16; index++)
      reader.receive(logRow(index), 8);
  }
  assert.equal(reader.done, true);
  assert.equal(reader.rows.length, 256);
  assert.equal(reader.header.next, 257);
  assert.equal(sent.length, 17); // one failed request, then 16 bounded pages
});

test('onboard reader rejects duplicate page headers and out-of-range direct row objects', () => {
  const errors = [];
  let id = 1;
  const reader = new OnboardLogReader({ send: () => {}, nextId: () => id++,
    onError: message => errors.push(message) });
  reader.start();
  const header = parseRigLine('H,1,8,10,12,256,1');
  reader.receive(header, 8);
  reader.receive(header, 8);
  assert.match(errors.at(-1), /duplicate header/);
  reader.start();
  reader.receive(header, 8);
  reader.receive({ ...logRow(10), leftUs: 3000 }, 8);
  assert.match(errors.at(-1), /index gap or duplicate/);
  assert.equal(reader.rows.length, 0);
});
