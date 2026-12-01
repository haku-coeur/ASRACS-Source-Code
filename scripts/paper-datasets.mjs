// Regenerates the datasets behind the results chapter of the final paper
// (GROUP1 final project paper, Tables 3-6 and Figures 2-3).
//
// The paper's "actual" values come from the rig stand-in, not the physical
// ESP32 (paper, Data Gathering Tools): simulation/rig-simulator.js applies the
// firmware's servo ramp, 20 Hz telemetry and +/-30 deg limit. This script runs
// the same tests through the same code and writes every time history as CSV,
// plus summary.json with the measures the paper reports.
//
//   node scripts/paper-datasets.mjs [output-folder]
//
// The values are simulation outputs. They are not measurements of the
// physical rig, and nothing here should be presented as ESP32 data.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PhysicsDevice } from '../simulation/physics-device.js';
import { RigSimulator } from '../simulation/rig-simulator.js';
import { RigLink } from '../dashboard/js/rig-link.js';
import { rigCommand } from '../dashboard/communication/protocol.js';
import { ScenarioRunner, SCENARIOS } from '../dashboard/js/scenarios.js';

const out = resolve(process.argv[2] ?? 'paper-datasets');
mkdirSync(out, { recursive: true });
const round = (v, n = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '' : Number(v.toFixed(n)));
// digits = null writes full precision. Table 5's "time to 90 %" can hinge on the last
// bits: at 10 deg/s the rig is at 8.999999999999998 deg at 0.95 s, so 9.0 is reached at 0.96 s.
function writeCsv(name, rows, digits = 4) {
  const cols = Object.keys(rows[0]);
  const cell = v => (digits === null ? (Number.isFinite(v) ? String(v) : '') : round(v, digits));
  writeFileSync(join(out, name), [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\r\n') + '\r\n');
  return name;
}

// ---------- Engine + rig stand-in, wired as the dashboard's Connected mode ----------
function connectedRig({ speed = 15 } = {}) {
  let time = 0;
  const sim = new RigSimulator({ servoCalibrated: true, armed: true });
  const link = new RigLink({ clock: () => time, onEvent: () => {} });
  const engine = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  engine.setHardwareMode(true);
  sim.onLine = line => {
    const message = link.receive(line);
    if (message?.type === 'D') {
      const d = link.fresh ? link.telemetry : null;
      engine.setRigState({ pitchDeg: d ? d.pitch : NaN, pitchRateDps: d ? d.pitchRate : 0,
        valid: !!d && d.sensorValid && d.calibrated, armed: link.followReady });
      if (link.followReady && !engine.killed) link.sendTarget(engine.rigTarget());
    }
  };
  link.attach(line => sim.receive(line));
  link.query();
  const step = () => { sim.step(10); engine.step(10); time += 10; };
  const run = ms => { for (let t = 0; t < ms; t += 10) step(); };
  run(100); sim.setSwitch(true); run(300);           // arm by the physical switch
  if (speed !== 15) { sim.receive(rigCommand.speed ? rigCommand.speed(99, speed) : `G,99,${speed}\n`); run(50); }
  return { sim, link, engine, step, run, now: () => time };
}

// Measures as defined for the paper's Table 4, on 10 ms samples (t in s):
// final value = the value at 5 s after the input; dead time = first move of
// more than 0.1 deg; rise = 10 % to 90 % of the final change; settling = from
// the input until the signal stays within +/-0.15 deg of the final value;
// overshoot = how far it went past the final value.
function responseMeasures(samples, key, t0, start, window = 5) {
  const after = samples.filter(s => s.t >= t0 - 1e-9 && s.t <= t0 + window + 1e-9);
  const final = after.at(-1)[key];
  const change = final - start;
  const at = frac => after.find(s => (s[key] - start) / change >= frac)?.t;
  const moved = after.find(s => Math.abs(s[key] - start) > 0.1)?.t;
  let settled = after[0].t;
  after.forEach((s, i) => { if (Math.abs(s[key] - final) > 0.15) settled = after[Math.min(i + 1, after.length - 1)].t; });
  const peak = change >= 0 ? Math.max(...after.map(s => s[key])) : Math.min(...after.map(s => s[key]));
  return { deadTime: moved - t0, riseTime: at(0.9) - at(0.1), timeTo90: at(0.9) - t0,
    settlingTime: settled - t0, overshoot: Math.abs(peak - final) };
}

const summary = {};

// ---------- Tests 1 and 2: +6 deg stick input from trim, 90 kt, 1,000 ft ----------
for (const speed of [10, 15, 40]) {
  const rig = connectedRig({ speed });
  const virtual = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });   // the Demo engine alone
  virtual.setSwitch(false); virtual.step(50);
  rig.run(6000); for (let i = 0; i < 600; i++) virtual.step(10);           // settle at trim
  const rows = [];
  const sample = t => {
    const a = rig.engine.getDiagnostics(), v = virtual.getDiagnostics(), d = rig.link.telemetry;
    rows.push({ t, actualPitch: rig.sim.pitch, commandedPitch: rig.engine.rigTarget(),
      dashboardPitch: d ? d.pitch : NaN, actualGamma: a.flightPathDeg,
      actualAoA: rig.sim.pitch - a.flightPathDeg, engineAoA: a.aoaDeg,
      virtualPitch: virtual.pitch, virtualGamma: v.flightPathDeg, virtualAoA: v.aoaDeg,
      speedKt: a.speedKt, altitudeFt: a.altitudeFt });
  };
  for (let i = 0; i < 100; i++) { sample(i / 100 - 1); rig.step(); virtual.step(10); }    // 1 s before, 10 ms
  rig.engine.setDemoCommand({ pitchOffset: 6, rollTarget: 0 });
  virtual.setDemoCommand({ pitchOffset: 6, rollTarget: 0 });
  for (let i = 0; i <= 1000; i++) { sample(i / 100); rig.step(); virtual.step(10); }       // 10 s after, 10 ms
  writeCsv(`test1-2_stick+6_ramp${speed}.csv`, rows);
  const startOf = k => rows.find(r => r.t >= 0)[k];
  summary[`test2_ramp${speed}`] = Object.fromEntries(['virtualPitch', 'commandedPitch', 'actualPitch', 'dashboardPitch']
    .map(k => [k, Object.fromEntries(Object.entries(responseMeasures(rows, k, 0, startOf(k))).map(([m, v]) => [m, round(v, 2)]))]));
  if (speed === 15) summary.test1_table3 = [0, 0.5, 1, 2, 3, 5].map(t => {
    const r = rows.find(x => Math.abs(x.t - t) < 1e-6);
    return { t, actualPitch: round(r.actualPitch, 2), actualGamma: round(r.actualGamma, 2), actualAoA: round(r.actualAoA, 2),
      virtualPitch: round(r.virtualPitch, 2), virtualGamma: round(r.virtualGamma, 2), virtualAoA: round(r.virtualAoA, 2),
      aoaDifference: round(r.actualAoA - r.virtualAoA, 2) };
  });
}

// ---------- Test 3: rig delay for a 0 to 10 deg target step ----------
summary.test3_table5 = [];
for (const speed of [10, 15, 40]) {
  // As in the dashboard, the target goes out when a telemetry frame (20 Hz)
  // arrives, so a new target waits up to one frame before it is sent.
  let time = 0, firstDashboard = null, target = 0, sentAt = null;
  const sim = new RigSimulator({ servoCalibrated: true, armed: true });
  const link = new RigLink({ clock: () => time, onEvent: () => {} });
  sim.onLine = line => {
    const message = link.receive(line);
    if (message?.type === 'D' && link.followReady && link.sendTarget(target) && target === 10 && sentAt === null) sentAt = time;
  };
  link.attach(line => sim.receive(line));
  link.query();
  const run = ms => { for (let t = 0; t < ms; t += 10) { sim.step(10); time += 10; } };
  run(100); sim.setSwitch(true); run(300);
  sim.receive(`G,98,${speed}\n`);
  run(2000);                                                                    // hold level
  while (link.telemetry?.seq === undefined || (sim.ms % sim.telemetryMs) !== 0) run(10);  // step just after a frame
  const rows = []; const sent = time; let firstMove = null, t90 = null;
  const level = sim.pitch;
  target = 10;                                                                  // the step, at t = 0
  rows.push({ t: 0, target: 10, rigPitch: sim.pitch, dashboardPitch: link.telemetry ? link.telemetry.pitch : NaN });
  for (let t = 0; t <= 3000; t += 10) {
    run(10);
    const d = link.telemetry;
    if (firstMove === null && sim.pitch - level > 0.01) firstMove = time - sent;
    if (firstDashboard === null && d && d.pitch - level > 0.01) firstDashboard = time - sent;
    if (t90 === null && sim.pitch - level >= 9) t90 = (time - sent) / 1000;
    rows.push({ t: (time - sent) / 1000, target: 10, rigPitch: sim.pitch, dashboardPitch: d ? d.pitch : NaN });   // every 10 ms
  }
  writeCsv(`test3_step0to10_ramp${speed}.csv`, rows, null);
  summary.test3_table5.push({ rampSpeed: speed, targetSentMs: sentAt === null ? null : sentAt - sent, firstServoMovementMs: firstMove, firstDashboardChangeMs: firstDashboard,
    timeTo90s: round(t90, 2), theoreticalS: round(9 / speed + 0.06, 2) });
}

// ---------- Test 4: the three scenarios, protection on and off (Table 6) ----------
summary.test4_table6 = [];
for (const scenario of SCENARIOS) for (const protection of [true, false]) {
  const device = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  device.setDemoProtection(protection);
  const runner = new ScenarioRunner(device);
  runner.start(scenario.id);
  const rows = []; let peak = -Infinity, minSpeed = Infinity, caution = null, warning = null, stall = null;
  // 0.1 s steps (scripted inputs applied and sampled every 0.1 s), the cadence
  // of the scenario unit test and of the paper's runs.
  for (let i = 0; i < 2000 && runner.active; i++) {
    runner.step(0.1); device.step(100);
    const d = device.getDiagnostics(), t = Math.round((i + 1)) / 10;
    peak = Math.max(peak, d.aoaDeg); minSpeed = Math.min(minSpeed, d.speedKt);
    if (caution === null && device.envelope & 0x0f) caution = t;
    if (warning === null && d.aoaDeg >= 12) warning = t;
    if (stall === null && d.aoaDeg >= 15) stall = t;
    rows.push({ t, pitch: device.pitch, roll: device.roll, gamma: d.flightPathDeg, aoa: d.aoaDeg, speedKt: d.speedKt,
      altitudeFt: d.altitudeFt, envelope: device.envelope, recovery: device.recovery });
  }
  writeCsv(`test4_${scenario.id}_prot-${protection ? 'on' : 'off'}.csv`, rows);
  summary.test4_table6.push({ scenario: scenario.id, protection: protection ? 'on' : 'off', peakAoA: round(peak, 1),
    firstCaution: round(caution, 1), stallWarning: round(warning, 1), stall: round(stall, 1),
    leadTime: stall !== null && caution !== null ? round(stall - caution, 1) : null,
    minSpeedKt: round(minSpeed, 1), stalled: stall !== null });
}

// ---------- Test 5: pull-up, protection off until 1 s after the stall, then on ----------
// Demo engine (the paper's pitch reaches 33 deg, beyond the rig's +/-30 deg
// limit). Scripted inputs every 0.1 s, engine and samples every 10 ms.
// Advisory states: 2 = RECOVERY, 3 = CLIMB (recovery conditions met).
{
  const device = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  device.setDemoProtection(false);
  const runner = new ScenarioRunner(device);
  runner.start('pull-up');
  const rows = []; let t = 0, stall = null, on = null, enter = null, below15 = null, below8 = null, met = null;
  while (runner.active && t < 30) {
    runner.step(0.1);
    for (let k = 0; k < 10; k++) {
      device.step(10); t = Math.round((t + 0.01) * 100) / 100;
      const d = device.getDiagnostics();
      if (stall === null && d.aoaDeg >= 15) stall = t;
      if (on !== null) {
        if (enter === null && device.recovery === 2) enter = t;
        if (enter !== null) {
          if (below15 === null && d.aoaDeg < 15) below15 = t;
          if (below8 === null && d.aoaDeg < 8) below8 = t;
          if (met === null && device.recovery === 3) met = t;
        }
      }
      if (stall !== null && on === null && t >= Math.round((stall + 1) * 10) / 10 - 1e-9) { device.setDemoProtection(true); on = t; }
      rows.push({ t, protection: on !== null ? 1 : 0, pitch: device.pitch, gamma: d.flightPathDeg, aoa: d.aoaDeg,
        speedKt: d.speedKt, altitudeFt: d.altitudeFt, recovery: device.recovery });
    }
  }
  writeCsv('test5_pull-up_recovery.csv', rows);
  const rel = (x, from) => (x === null || from === null ? null : round(x - from, 2));
  summary.test5 = { stallAt: round(stall, 2), protectionOnAt: round(on, 2), enterRecoveryAfterOn: rel(enter, on),
    peakAoA: round(Math.max(...rows.map(r => r.aoa)), 1),
    peakPitchBeforeStall: round(Math.max(...rows.filter(r => r.t <= stall).map(r => r.pitch)), 1),
    aoaBelow15IntoRecovery: rel(below15, enter), aoaBelow8IntoRecovery: rel(below8, enter),
    conditionsMetIntoRecovery: rel(met, enter), minPitchAfterOn: round(Math.min(...rows.filter(r => r.protection).map(r => r.pitch)), 1) };
}

writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
