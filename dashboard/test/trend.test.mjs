import test from 'node:test';
import assert from 'node:assert/strict';
import { TrendHistory } from '../js/trend.js';

const record = (overrides = {}) => ({ time: 1000, source: 'hardware', bootId: 1,
  valid: true, sensorValid: true, aoa: 12, targetPitch: 8, gamma: 2,
  pitch: 9, roll: 2, altitude: 1000,
  ...overrides });

test('invalid IMU produces angle gaps while virtual altitude remains', () => {
  const history = new TrendHistory();
  history.add(record());
  assert.equal(history.samples[0].targetAoa, 6);
  history.add(record({ time: 1050, demandPitch: 11 }));
  assert.equal(history.samples[1].targetAoa, 9);
  history.add(record({ time: 1100, sensorValid: false, aoa: 99, pitch: 99, roll: 99,
    altitude: 1001 }));
  assert.deepEqual([history.samples[2].aoa, history.samples[2].targetAoa,
    history.samples[2].pitch, history.samples[2].roll, history.samples[2].altitude],
  [null, null, null, null, 1001]);
  history.add(record({ time: 1200, valid: false, altitude: 1002 }));
  assert.deepEqual([history.samples[3].aoa, history.samples[3].pitch,
    history.samples[3].roll, history.samples[3].altitude], [null, null, null, null]);
});

test('source or boot change cannot bridge trend histories', () => {
  const history = new TrendHistory();
  history.add(record());
  history.add(record({ time: 1100, source: 'simulation' }));
  assert.equal(history.samples.length, 1);
  assert.equal(history.samples[0].source, 'simulation');
  history.add(record({ time: 1200, source: 'simulation', bootId: 2 }));
  assert.equal(history.samples.length, 1);
  assert.equal(history.samples[0].bootId, 2);
  history.reset();
  assert.equal(history.samples.length, 0);
});

test('trend remains bounded to recent samples', () => {
  const history = new TrendHistory();
  for (let index = 0; index < 600; index++)
    history.add(record({ time: index * 100 }));
  assert.ok(history.samples.length < 512);
  assert.ok(history.samples[0].time >= 59900 - 21000);
  assert.equal(history.samples.at(-1).time, 59900);
  assert.throws(() => history.add(record({ time: NaN })), TypeError);
});

test('at the engine\'s 50 Hz the trend keeps the whole 20 s window', () => {
  // The bug: a 512-sample cap held only ~10 s, so the lines filled half the plot.
  const history = new TrendHistory();
  for (let index = 0; index <= 3000; index++)            // 60 s at 20 ms
    history.add(record({ time: index * 20 }));
  const span = history.samples.at(-1).time - history.samples[0].time;
  assert.ok(span >= 20000, `kept only ${span} ms`);
  assert.ok(history.samples.length <= 1200);
});
