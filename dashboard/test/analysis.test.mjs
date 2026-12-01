import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseFlightLog, MAX_IMPORT_BYTES } from '../analysis/log.js';
import { parseLine } from '../communication/protocol.js';
import { Recorder } from '../js/logger.js';

const frame = (seq, override = {}) => ({
  seq, ms: seq * 20, state: 3, killed: false, sensorValid: true,
  calibrated: true, pitch: 4, roll: 0, aoa: 4, pitchRate: 0,
  rollRate: 0, link: true, protection: true, targetPitch: 4,
  targetAlt: 1000, speed: 90, altitude: 1000, vs: 0, throttle: 0.263,
  recovery: 0, drops: 0, errors: 0, calibrating: false, gamma: 0,
  ...override,
});
const fields = ['seq','ms','state','killed','sensorValid','calibrated','pitch','roll',
  'aoa','pitchRate','rollRate','link','protection','targetPitch','targetAlt',
  'speed','altitude','vs','throttle','recovery','drops','errors','calibrating','gamma'];
const raw = t => `T,${fields.map(field => Number(t[field])).join(',')}`;
const csvHeader = ['time','source','bootId',...fields,'flightModel','flightPathDeg',
  'verticalSpeedFpm','densityKgM3','dynamicPressurePa','loadFactor','projectedLiftRatio',
  'stallSpeedKt','liftN','dragN','thrustN','weightN','stalled','groundContact'];
const csvRow = (seq, override = {}) => {
  const t = frame(seq, override);
  const values = { time: new Date(Date.UTC(2026,0,1,0,0,0,seq*20)).toISOString(),
    source: 'simulation', bootId: 7, ...t, flightModel: 'generic-fixed-wing',
    flightPathDeg: 0, verticalSpeedFpm: 0, densityKgM3: 1.2,
    dynamicPressurePa: 1300, loadFactor: 1, projectedLiftRatio: 1,
    stallSpeedKt: 55, liftN: 9806, dragN: 800, thrustN: 800,
    weightN: 9806, stalled: false, groundContact: false };
  return csvHeader.map(key => `"${values[key]}"`).join(',');
};

test('strict raw v1 replay records gaps, duplicate/order faults and boot boundaries', () => {
  const text = ['I,ASRACS,1,B,7,INHIBITED', raw(frame(1)), raw(frame(3)),
    raw(frame(3)), raw(frame(2)), 'I,ASRACS,1,B,8,INHIBITED', raw(frame(0)),
    'T,broken', 'K,1,Q'].join('\n');
  const result = parseFlightLog(text, 'capture.log');
  assert.equal(result.format, 'raw-v1');
  assert.equal(result.summary.records, 5);
  assert.equal(result.summary.segments, 2);
  assert.equal(result.summary.missing, 1);
  assert.ok(result.issues.some(item => item.kind === 'duplicate'));
  assert.ok(result.issues.some(item => item.kind === 'order'));
  assert.ok(result.issues.some(item => item.kind === 'corrupt'));
  assert.equal(result.controls[0].verb, 'Q');
  assert.equal(result.summary.predictions, 0);
});

test('Recorder CSV supports quoted fields and compares only tagged synthetic physics rows', () => {
  const text = [csvHeader.join(','), csvRow(0), csvRow(1),
    csvRow(2,{sensorValid:false}), csvRow(3)].join('\r\n');
  const result = parseFlightLog(text, 'asracs.csv');
  assert.equal(result.format, 'recorder-csv');
  assert.equal(result.summary.records, 4);
  assert.equal(result.summary.predictions, 1);
  assert.ok(result.samples[1].comparison);
  assert.equal(result.samples[2].comparison, null);
  assert.equal(result.samples[3].comparison, null);
  assert.ok(result.events.some(item => item.kind === 'sensor'));
  assert.equal(result.samples[0].t.killed, false);
  assert.equal(result.samples[0].diagnostics, null);
});

test('new recorder diagnostics roundtrip while old CSV remains valid', () => {
  const recorder = new Recorder();
  recorder.start();
  recorder.append('simulation', 7, frame(1), {
    flightPathDeg: 0, verticalSpeedFpm: 0, densityKgM3: 1.2,
    dynamicPressurePa: 1300, loadFactor: 1, projectedLiftRatio: 1,
    stallSpeedKt: 55, liftN: 9806, dragN: 800, thrustN: 800,
    weightN: 9806, stalled: false, groundContact: false,
    specificEnergyJPerKg: 4000, netSpecificPowerWPerKg: 0,
    pitchSurfaceCommand: 0.25, rollSurfaceCommand: -0.5,
    pitchMomentNm: 12, rollMomentNm: -4,
  });
  const result = parseFlightLog(recorder.toCsv(), 'new.csv');
  assert.equal(result.summary.records, 1);
  assert.deepEqual(result.samples[0].diagnostics, {
    specificEnergyJPerKg: 4000, netSpecificPowerWPerKg: 0,
    pitchSurfaceCommand: 0.25, rollSurfaceCommand: -0.5,
    pitchMomentNm: 12, rollMomentNm: -4,
  });
  const old = parseFlightLog([csvHeader.join(','), csvRow(0)].join('\n'), 'old.csv');
  assert.equal(old.samples[0].diagnostics, null);
});

test('connected M fields retain energy diagnostics without generic prediction', () => {
  const recorder = new Recorder();
  recorder.start();
  recorder.append('serial', 9, frame(2), {
    flightPathDeg: 1, verticalSpeedFpm: 300, densityKgM3: 1.1,
    dynamicPressurePa: 1200, loadFactor: 1, liftN: 9800,
    dragN: 700, thrustN: 850, weightN: 9806,
    specificEnergyJPerKg: 4500, netSpecificPowerWPerKg: null,
  }, { confidence: 1, flags: 16, valid: true, modelAgeMs: 100 });
  const result = parseFlightLog(recorder.toCsv(), 'connected.csv');
  assert.equal(result.summary.predictions, 0);
  assert.equal(result.samples[0].physics, null);
  assert.equal(result.samples[0].model.flags, 16);
  assert.equal(result.samples[0].diagnostics.specificEnergyJPerKg, 4500);
  assert.equal(result.samples[0].diagnostics.netSpecificPowerWPerKg, null);
  assert.ok(!result.issues.some(item => item.kind === 'physics-invalid'));
});

test('serial Recorder data never receives generic-aircraft prediction', () => {
  const rows = [csvHeader.join(','), csvRow(0), csvRow(1)];
  const result = parseFlightLog(rows.join('\n').replaceAll('"simulation"','"serial"'));
  assert.equal(result.summary.predictions, 0);
});

test('bad CSV cells and malformed telemetry are reported without coercing zero', () => {
  const lines = [csvHeader.join(','), csvRow(0), csvRow(1).replace('"90"','""'), csvRow(2)];
  const result = parseFlightLog(lines.join('\n'), 'capture.csv');
  assert.equal(result.summary.records, 2);
  assert.ok(result.issues.some(item => item.kind === 'corrupt'));
  assert.equal(parseLine(raw(frame(0))), null); // live link is strict v2
  assert.equal(parseLine(raw(frame(0)), { legacy: true }).speed, 90);
});

test('imports reject excess size, missing columns and orphan telemetry', () => {
  assert.throws(() => parseFlightLog('x'.repeat(MAX_IMPORT_BYTES + 1)), /exceeds/);
  assert.throws(() => parseFlightLog('time,seq\n2026-01-01,1', 'bad.csv'), /lacks/);
  assert.throws(() => parseFlightLog(raw(frame(1))), /No valid telemetry/);
});

test('onboard RAM export retains raw IMU units and flags without fabricating T fields', () => {
  const header = 'bootId,index,ms,kind,state,flags,ax,ay,az,gx,gy,gz,pitch,roll,speedKt,altitudeFt,verticalSpeedFpm';
  const line = (index, flags) => `7,${index},${index * 1000},0,3,${flags},0,0,1,0,0,0,4,0,90,1000,0`;
  const result = parseFlightLog([header,line(11,256),line(13,257)].join('\n'), 'onboard.csv');
  assert.equal(result.format, 'onboard-csv');
  assert.equal(result.summary.missing, 1);
  assert.equal(result.samples[1].t.sensorValid, false);
  assert.equal(result.samples[1].t.aoa, null);
  assert.equal(result.samples[1].onboard.az, 1);
  assert.equal(result.summary.predictions, 0);
  const rawRows = ['K,1,L','H,1,7,11,14,256,1',
    'R,1,11,11000,0,3,256,0,0,1,0,0,0,4,0,90,1000,0',
    'R,1,12,12000,1,3,257,0,0,1,0,0,0,4,0,90,1000,0'];
  const rawResult = parseFlightLog(rawRows.join('\n'), 'log.txt');
  assert.equal(rawResult.format, 'onboard-raw');
  assert.equal(rawResult.summary.records, 2);
  assert.equal(rawResult.metadata.volatile, true);
  assert.equal(rawResult.controls[0].verb, 'L');
});

test('historical CAS and pressure altitude preserve provenance and never receive model prediction', () => {
  const text = ['time,source,reference,aircraft,speedCasKt,pressureAltitudeFt,pitchDeg,rollDeg',
    '2026-01-01T00:00:00.000Z,historical,Official docket,Example,120,3000,,',
    '2026-01-01T00:00:01.000Z,historical,Official docket,Example,119,2990,2,0'].join('\n');
  const result = parseFlightLog(text, 'official.csv');
  assert.equal(result.format, 'historical-csv');
  assert.equal(result.samples[0].historical.pitchDeg, null);
  assert.equal(result.samples[1].t.speed, 119);
  assert.equal(result.samples[1].historical.reference, 'Official docket');
  assert.equal(result.summary.predictions, 0);
  assert.equal(result.metadata.speedBasis, 'recorded calibrated airspeed (CAS)');
});

test('Atlas historical excerpt reports observed channels and blank slots without prediction', () => {
  const csv = readFileSync(new URL('../../builds/validation/atlas-3591-replay.csv', import.meta.url), 'utf8');
  const result = parseFlightLog(csv, 'atlas-3591-replay.csv');
  assert.equal(result.format, 'historical-csv');
  assert.equal(result.summary.records, 156);
  assert.equal(result.summary.predictions, 0);
  assert.equal(result.metadata.speedBasis, 'recorded computed airspeed');
  assert.deepEqual(result.summary.historicalChannels.map(channel => ({
    key: channel.key, observed: channel.observed, blank: channel.blank,
    min: channel.min, max: channel.max, first: channel.first, last: channel.last,
    delta: channel.delta, medianIntervalMs: channel.medianIntervalMs,
    maxIntervalMs: channel.maxIntervalMs,
  })), [
    { key: 'speed', observed: 39, blank: 117, min: 228, max: 433.5,
      first: 234, last: 433.5, delta: 199.5, medianIntervalMs: 1000, maxIntervalMs: 1000 },
    { key: 'altitude', observed: 39, blank: 117, min: 224, max: 6572,
      first: 6572, last: 224, delta: -6348, medianIntervalMs: 1000, maxIntervalMs: 1000 },
    { key: 'pitch', observed: 39, blank: 117, min: -49.57, max: 4.22,
      first: -1.05, last: -16.17, delta: -15.12, medianIntervalMs: 1000, maxIntervalMs: 1000 },
    { key: 'roll', observed: 39, blank: 117, min: -12.66, max: 9.14,
      first: 0.7, last: -4.57, delta: -5.27, medianIntervalMs: 1000, maxIntervalMs: 1000 },
  ]);
  assert.ok(result.samples.every(sample => !sample.comparison));
});

test('MSFS CSV remains a distinct sparse simulator source without generic prediction', () => {
  const header = 'time,source,aircraft,trueAirspeedKt,altitudeMslFt,pitchDeg,rollDeg,verticalSpeedFpm,aoaDeg';
  const rows = [header,
    '2026-11-12T00:00:00.000Z,msfs,A320,180,3500,2,-1,400,3.2',
    '2026-11-12T00:00:01.000Z,msfs,A320,,3490,,0,,',
    '2026-11-12T00:00:02.000Z,msfs,A320,182,,3,1,-100,4'];
  const result = parseFlightLog(rows.join('\n'), 'sim.csv');
  assert.equal(result.format, 'msfs-csv');
  assert.equal(result.summary.records, 3);
  assert.equal(result.summary.predictions, 0);
  assert.equal(result.metadata.speedBasis, 'MSFS simulated true airspeed');
  assert.equal(result.samples[1].source, 'msfs');
  assert.equal(result.samples[1].t.speed, null);
  assert.equal(result.samples[1].t.pitch, null);
  assert.equal(result.samples[1].t.aoa, null);
  assert.equal(result.samples[2].t.altitude, null);
  assert.ok(result.samples.every(sample => !sample.comparison));
  assert.ok(!result.events.some(event => event.kind === 'sensor'));
  assert.throws(() => parseFlightLog([header,
    '2026-11-12T00:00:00.000Z,serial,A320,180,3500,2,-1,400,3.2'].join('\n')),
    /No valid telemetry/);
});

test('connected onboard illustrative sidecar is retained but never used as prediction ground truth', () => {
  const columns = [...csvHeader,'modelConfidence','modelFlags','modelValid','modelAgeMs'];
  const converted = csvRow(0).replace('"simulation"','"serial"')
    .replace('"generic-fixed-wing"','"generic-fixed-wing-onboard-illustrative"') + ',"0.4","256","true","100"';
  const result = parseFlightLog([columns.join(','),converted].join('\n'), 'connected.csv');
  assert.equal(result.samples[0].physics, null);
  assert.equal(result.samples[0].model.flags, 256);
  assert.equal(result.summary.predictions, 0);
  assert.equal(result.issues.length, 0);
});
