import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const sketch = new URL('../firmware/ASRACS_ESP32/ASRACS_ESP32.ino', import.meta.url);
const sources = ['protocol.h','servo_drive.h','core.h','flight_log.h',
  'config.h','hal.h','retry.h','imu.h','storage.h','protocol.cpp','servo_drive.cpp',
  'core.cpp','flight_log.cpp','imu.cpp','storage.cpp','hal.cpp','asracs.ino'];

test('checked-in single Arduino sketch is byte-for-byte current', () => {
  const script = new URL('../scripts/generate-single-sketch.py', import.meta.url);
  const result = spawnSync('python', [fileURLToPath(script), '--check'],
    { cwd: fileURLToPath(root), encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Single-file sketch current/);
});

test('single sketch embeds all modular sources with matching digests and no local includes', async () => {
  const text = await readFile(sketch, 'utf8');
  assert.doesNotMatch(text, /^\s*#include\s*"/m);
  assert.match(text, /^#include <Arduino\.h>$/m);
  assert.match(text, /^#include <Wire\.h>$/m);
  assert.match(text, /^#include <Preferences\.h>$/m);
  for (const name of sources) {
    const bytes = await readFile(new URL(`../firmware/asracs/${name}`, import.meta.url));
    const digest = createHash('sha256').update(bytes).digest('hex');
    assert.ok(text.includes(`// ${name}: ${digest}`), `${name} digest mismatch`);
    assert.ok(text.includes(`// ---- Source: firmware/asracs/${name} ----`), `${name} missing`);
  }
  assert.equal((text.match(/\/\/ ---- Source: firmware\/asracs\//g) ?? []).length, sources.length);
});

test('servo pulses have exactly one source, fed only by the interlocked drive', async () => {
  // Control-authority boundary (docs/SAFETY_ASSESSMENT.md). Comments are
  // stripped before searching.
  const strip = text => text.replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const code = strip(await readFile(sketch, 'utf8'));
  const hal = strip(await readFile(new URL('../firmware/asracs/hal.cpp', import.meta.url), 'utf8'));
  const body = name => { const from = hal.slice(hal.indexOf(name)); return from.slice(0, from.indexOf('\n}\n') + 2); };
  // Pulses come from the core LEDC API only, inside servoPulse(): no servo
  // library, analog, MCPWM, DAC, RMT or tone anywhere in the sketch.
  for (const api of [/#include <ESP32Servo\.h>/, /\bServo\s+\w+/, /\banalogWrite\s*\(/, /\bmcpwm\w*/i,
    /\bsigmaDelta\w*\s*\(/, /\brmt\w*\s*\(/, /\bdacWrite\s*\(/, /\btone\s*\(/, /\bledcAttach\s*\(/,
    /\bledcWriteTone\s*\(/, /\bledcWriteNote\s*\(/, /\bledcFade\w*\s*\(/])
    assert.doesNotMatch(code, api);
  const servoPulse = body('void servoPulse(');
  assert.equal((code.match(/\bledcAttachChannel\s*\(/g) ?? []).length, 1);
  assert.equal((servoPulse.match(/\bledcAttachChannel\s*\(/g) ?? []).length, 1);
  // A pulse width is written only in servoPulse(); every other ledcWrite writes 0 (no pulse).
  assert.equal((servoPulse.match(/\bledcWrite\(pin,pulseCounts\(us\)\)/g) ?? []).length, 1);
  assert.equal((code.match(/\bledcWrite\s*\(/g) ?? []).length, 2);
  assert.equal((code.match(/\bledcWrite\(pin,0\)/g) ?? []).length, 1);
  assert.equal((code.match(/\bledcWrite\(pin,pulseCounts\(us\)\)/g) ?? []).length, 1);
  // 50 Hz at 16 bits (0.31 us per step; 10 bits made the SG90 move in 1.4 degree jerks),
  // one fixed channel per servo.
  assert.match(servoPulse, /ledcAttachChannel\(pin,SERVO_FREQUENCY_HZ,SERVO_TIMER_BITS,\s*left \? SERVO_CHANNEL_LEFT : SERVO_CHANNEL_RIGHT\)/);
  assert.match(code, /constexpr uint8_t SERVO_TIMER_BITS=16;/);
  assert.match(code, /constexpr uint8_t SERVO_CHANNEL_LEFT=2, SERVO_CHANNEL_RIGHT=3;/);
  // The duty for 1500 us at 50 Hz / 16 bits is 4915 counts (1500 / 20000 x 65536).
  assert.equal(Math.floor((1500 * 65536 + 10000) / 20000), 4915);
  // servoPulse() is called only with the drive's outputs, once per servo.
  const calls = [...code.matchAll(/(?<!void\s)\bservoPulse\(([^)]*)\);/g)].map(match => match[1].replace(/\s/g, ''));
  assert.deepEqual(calls.sort(), ['false,o.right,o.rightUs', 'true,o.left,o.leftUs']);
  assert.match(code, /const DriveOutputs& o=servos\.tick\(driveInputs\(ms\)\);/);
  // Stopping detaches and holds the line LOW; plain writes to servo pins are LOW only.
  // An attached channel is released with duty 0 (steady LOW, no pulses) and never
  // detached in normal use: detaching pauses the LEDC timer and a re-attach
  // does not resume it (the bench servos thrashed). A plain pin is held LOW.
  const release = body('static void release(');
  assert.match(release, /if \(attached && ledcWrite\(pin,0\)\) return;/);
  assert.match(release, /ledcDetach\(pin\);[\s\S]*pinMode\(pin,OUTPUT\);[\s\S]*digitalWrite\(pin,LOW\);/);
  assert.equal((code.match(/\bledcDetach\s*\(/g) ?? []).length, 1);
  const writes = [...code.matchAll(/digitalWrite\((PIN_SERVO_(?:LEFT|RIGHT)|pin),([^)]*)\)/g)];
  assert.ok(writes.length >= 3);
  for (const [, , level] of writes) assert.equal(level.trim(), 'LOW');
  // Boot safety: D27, D13 and D2 OUTPUT LOW first thing in setup().
  assert.match(code, /void setup\(\) \{\s*initSafePins\(\);/);
  assert.match(body('void initSafePins('), /digitalWrite\(PIN_SERVO_LEFT,LOW\);\s*digitalWrite\(PIN_SERVO_RIGHT,LOW\);\s*digitalWrite\(PIN_STATUS_LED,LOW\);/);
  // Calibration is never started at boot.
  const setup = code.slice(code.indexOf('void setup() {'));
  assert.doesNotMatch(setup.slice(0, setup.indexOf('\n}\n')), /beginCalibration/);
});
