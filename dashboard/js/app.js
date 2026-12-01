// ASCS cockpit on the ASRACS flight engine. Demo and Connected run the same
// browser engine (PhysicsDevice) with the same controls. In Connected mode the
// engine runs hardware-in-the-loop: the ESP32 rig's SG90 180 servos follow the
// engine's commanded pitch, and the rig's measured MPU6050 pitch is the only
// measured flight quantity. The physical switch, IMU readiness, servo
// calibration and every motion interlock stay on the ESP32.
import { Tape, Sidestick, VerticalSpeedIndicator, drawAltitudeMarks } from './controls.js';
import { StatePill, AoaGauge, BottomSheet, Popover, Toast, EventLog } from './panels.js';
import { TrendHistory, TrendPlot } from './trend.js';
import { Recorder } from './logger.js';
import { SCENARIOS, ScenarioRunner } from './scenarios.js';
import { OnboardLogReader } from './onboard-log.js';
import { AlertSounds, DEMO_STALL } from './audio.js';
import { openSerial, serialSupported } from './serial.js';
import { PhysicsDevice } from '../../simulation/physics-device.js';
import { specificEnergy } from '../../simulation/flight-physics.js';
import { ENVELOPE_CAUTION_MASK } from '../../simulation/envelope.js';
import { systemMode, flightPresentation, envelopeView, engineStall, raisedEnvelope,
  stickReadout, rigPauseReason, toolbarCalibration, STICK_RANGE } from './presentation.js';
import { DeviceClient } from './device-client.js';
import { RigLink } from './rig-link.js';
import { Spring, prefersReducedMotion } from './spring.js';
import { RIG_PROTOCOL_VERSION, DRIVE_STATES, DRIVE_FAULTS, CAL_STEPS, CAL_MODES } from '../communication/protocol.js';
const CAL_MODE_HINTS = Object.freeze([
  'Both horns on the dowel. Calibrates both servos together; only exact if they are a matched pair. Left then right is more accurate.',
  'Take the right servo horn off the dowel first. Only the left servo moves the model.',
  'Take the left servo horn off the dowel first. Only the right servo moves the model.',
  'Both horns back on, after the left and right runs. Checks that both servos put the model at the same angle; changes nothing.',
]);

const $ = id => document.getElementById(id);
const now = () => performance.now();
const fmt = (v, places = 0) => {
  if (!Number.isFinite(v)) return '—';
  const text = v.toFixed(places);
  return Number(text) === 0 ? (0).toFixed(places) : text;
};
const recoveries = ['NORMAL','WARNING','RECOVERY','CLIMB','LANDING'];
const states = ['KILLED','CALIBRATING','SENSOR FAULT','ACTIVE'];
const shown = {
  pitch: new Spring(0, { response: 0.08, damping: 1 }),
  roll: new Spring(0, { response: 0.08, damping: 1 }),
  aoa: new Spring(0, { response: 0.08, damping: 1 }),
  aoaDemand: new Spring(0, { response: 0.12, damping: 1 }),
};
let shownValid = false;
// engine: the PhysicsDevice in both modes. serial: the open Web Serial port
// (Connected only).
const app = { mode: 'demo', engine: null, serial: null, generation: 0,
  heartbeat: null, rigHeartbeat: null, scene: null, lastFrame: now(), lastSample: null,
  lastStickAt: 0, lastStick: null, intent: 0,
  physicsInitial: { speed: 90, altitude: 1000, targetPitch: 3.909 } };
const connected = () => app.mode === 'connected';
const engineDiagnostics = () => app.engine?.getDiagnostics?.() ?? null;

const toast = new Toast($('toast'));
const events = new EventLog($('event-log'));
const recorder = new Recorder();
const sounds = new AlertSounds();
const pill = new StatePill($('state-pill'), $('state-text'), $('state-detail'));
const gauge = new AoaGauge($('aoa-gauge'));
const history = new TrendHistory();
const trend = new TrendPlot($('trend'), $('tooltip'), history);
const vsi = new VerticalSpeedIndicator($('vsi'), $('vsi-value'));
const sheet = new BottomSheet($('sheet'), $('sheet-handle'), { onChange: open => {
  if (open) trend.draw(true);
} });
const settings = new Popover($('settings'), $('btn-settings'), { onOpen: () => scenarioMenu.close() });
const scenarioMenu = new Popover($('scenario-menu'), $('btn-scenario'), { onOpen: () => { settings.close(); render(); } });
let bootstrapping = true;

function stopManualRecording(save = true) {
  if (!recorder.active) return;
  recorder.stop();
  if (save && recorder.rows.length) {
    recorder.download();
    const message = `Saved ${recorder.rows.length} telemetry rows to CSV.`;
    toast.show(message, 'success');
    note(message, 'success');
  }
  render();
}
// ---------- Flight scenarios (reused from ASCS) ----------
// A scripted trial from the same start every time: trim at its speed and
// altitude, then a scripted stick, bank and throttle. It records while it runs
// and saves a CSV for Flight Analysis when it finishes. Demo and Connected fly
// the same engine; in Connected the rig must be following (Active) and the
// model acts the scenario out. Touching the stick or a tape, Escape, a mode
// change or the rig stopping ends it without saving.
function scenarioBlocker() {
  if (!app.engine || !client.fresh) return 'Wait for current flight-engine data, then start the scenario.';
  if (connected() && !rig.followReady)
    return 'In Connected mode a scenario needs the rig Active: switch closed and armed, IMU and servos calibrated, servos not stopped.';
  return null;
}
function buildScenarioList() {
  const list = $('scenario-list');
  for (const def of SCENARIOS) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'menu-item';
    item.dataset.scenario = def.id;
    const title = document.createElement('span'); title.className = 'menu-title'; title.textContent = def.name;
    const detail = document.createElement('span'); detail.className = 'menu-detail'; detail.textContent = def.detail;
    item.append(title, detail);
    item.addEventListener('click', () => startScenario(def.id));
    list.append(item);
  }
}
function startScenario(id) {
  const blocked = scenarioBlocker();
  if (blocked) { toast.show(blocked, 'warning'); return; }
  stopScenario();
  if (recorder.active) stopManualRecording();
  const runner = new ScenarioRunner(app.engine, { arm: !connected(), settle: false });
  let def;
  try { def = runner.start(id); }
  catch (error) { toast.show(`The scenario could not start: ${error.message}.`, 'error'); return; }
  const protection = !!client.telemetry?.protection;
  app.scenario = { runner, def, protection, mode: app.mode };
  app.lastStick = null;
  recorder.start();
  scenarioMenu.close();
  document.body.dataset.scenario = 'running';
  const message = `${def.name} running with protection ${protection ? 'on' : 'off'}. Touch the stick or press Escape to stop.`;
  toast.show(message, 'info');
  note(message);
  render();
}
function endScenario() {
  const s = app.scenario;
  app.scenario = null;
  s.runner.stop();
  stick.release();
  app.lastStick = null;
  delete document.body.dataset.scenario;
  setText('scenario-label', 'Scenario');
  $('btn-scenario').title = 'Run a scripted flight scenario';
  return s;
}
function stopScenario(message) {
  if (!app.scenario) return;
  const { def } = endScenario();
  recorder.stop();
  if (message) note(`${def.name} stopped early. ${message}`, 'warning');
  render();
}
function finishScenario() {
  const s = endScenario();
  recorder.stop();
  const name = recorder.rows.length
    ? recorder.download(`asracs-${s.mode}-${s.def.id}-${s.protection ? 'prot-on' : 'prot-off'}`) : null;
  const message = name ? `${s.def.name} finished. Saved ${name} (${recorder.rows.length} rows).` : `${s.def.name} finished; nothing was recorded.`;
  toast.show(message, 'success');
  note(message, 'success');
  render();
}
function runScenario(seconds) {
  const s = app.scenario;
  if (!s) return;
  if (!app.engine || !client.fresh) { stopScenario('Flight-engine data stopped, so the scenario stopped. The partial run was not saved.'); return; }
  if (s.mode === 'connected') {
    if (rig.followReady) s.imuDropoutAt = null;
    else {
      const d = rig.fresh ? rig.telemetry : null;
      // Match firmware CAL_IMU_GAP_MS (500 ms): while the servos hold through a
      // brief IMU sample dropout with no fault and the switch closed, keep running.
      const transientImu = !!d && !d.killed && d.calibrated && !d.calibrating && d.armed &&
        d.servoCalibrated && d.drive !== 4 && d.drive !== 5 && d.fault === 0 && !rig.held;
      if (transientImu) {
        s.imuDropoutAt ??= now();
        if (now() - s.imuDropoutAt <= 500) return;
      }
      const reason = rigPauseReason(presentationContext().rig);
      stopScenario(`The rig stopped following (${reason}), so the scenario stopped. The partial run was not saved.`);
      return;
    }
  }
  const result = s.runner.step(seconds);
  if (result?.input) {
    const unit = value => Math.max(-1, Math.min(1, value));
    stick.setExternal(unit(result.input.pitchOffset / STICK_RANGE.pitchDeg), unit(result.input.rollDeg / STICK_RANGE.bankDeg));
  }
  setText('scenario-label', `Stop · ${Math.floor(result?.elapsed ?? 0)} s`);
  $('btn-scenario').title = `Stop ${s.def.name} (the partial run is not saved)`;
  if (result?.done) finishScenario();
}

function note(message, kind = 'info') {
  events.add(message, kind);
  if (kind === 'error' || kind === 'warning') toast.show(message, kind);
  if (message.startsWith('Device restarted')) {
    history.reset(); app.lastSample = null;
    speedTape.invalidate(); altTape.invalidate(); throttleTape.invalidate();
  }
}
// The engine speaks its own internal frames to this client in both modes.
const client = new DeviceClient({ onChange: () => { if (!bootstrapping) render(); },
  onEvent: note, onIncompatible: () => void disconnectAll() });
const rig = new RigLink({ onChange: () => { if (!bootstrapping) render(); },
  onEvent: note, onIncompatible: () => void disconnectAll() });
const logReader = new OnboardLogReader({
  send: line => app.serial?.send(line), nextId: () => rig.id(),
  onChange: reader => {
    if (!$('device-log-status')) return;
    setText('device-log-status', reader.pending
      ? `Retrieving volatile onboard log · ${reader.rows.length} rows`
      : reader.header ? `${reader.rows.length} rows · boot ${reader.header.bootId} · RAM only${reader.done ? ' · complete' : ''}`
        : 'Connected ESP32 only · volatile RAM log · read-only retrieval.');
    $('btn-device-log-export').disabled = reader.rows.length === 0;
  },
  onError: message => note(message, 'warning'),
});

// Tapes set the engine's starting state and throttle, identically in both modes.
function commitTape(field, value) {
  if (!client.fresh || !app.engine) {
    toast.show('Fresh flight-engine data is required to set a value.', 'warning');
    return false;
  }
  stopScenario('You changed the flight, so the scenario stopped. The partial run was not saved.');
  if (field === 'speed') app.engine.setInitialConditions({ speed: value });
  else if (field === 'targetAlt') app.engine.setInitialConditions({ altitude: value });
  else app.engine.setPhysicsInputs({ throttle: value / 100 });
  if (field !== 'throttle') app.physicsInitial[field === 'speed' ? 'speed' : 'altitude'] = value;
  syncPhysicsForm();
  queueMicrotask(() => { (field === 'speed' ? speedTape : field === 'targetAlt' ? altTape : throttleTape).clearDraft(); render(); });
  note(field === 'throttle' ? `Throttle set to ${fmt(value)}%.`
    : `Flight ${field === 'speed' ? 'speed' : 'altitude'} reseeded to ${fmt(value)} ${field === 'speed' ? 'kt' : 'ft'}.`);
  return true;
}
const speedTape = new Tape($('speed-tape'), { min: 0, max: 300, value: 80,
  axis: 'horizontal', pxPerUnit: 2, tickStep: 10, labelStep: 20, snap: 5,
  rubber: 30, flickSpeed: 40, keySteps: { small: 1, large: 10 },
  formatReadout: v => String(Math.round(v)), formatLabel: v => String(v),
  valueText: v => `${Math.round(v)} virtual knots`,
  onCommit: v => commitTape('speed', v) });
const altTape = new Tape($('alt-tape'), { min: 0, max: 10000, value: 1000,
  pxPerUnit: 0.08, tickStep: 100, labelStep: 500, snap: 100, rubber: 400,
  flickSpeed: 600, keySteps: { small: 100, large: 1000 }, side: 'left', follow: true,
  formatReadout: v => Math.round(v).toLocaleString('en-US'),
  formatLabel: v => v.toLocaleString('en-US'),
  valueText: v => `${Math.round(v)} virtual feet`,
  drawBands: drawAltitudeMarks,
  onCommit: v => commitTape('targetAlt', v) });
const throttleTape = new Tape($('throttle-tape'), { min: 0, max: 100, value: 26,
  pxPerUnit: 3, tickStep: 10, labelStep: 20, snap: 1, rubber: 12,
  flickSpeed: 18, keySteps: { small: 1, large: 10 }, side: 'right',
  boundedTicks: true, labelClearance: 0, edgeLabelInset: 9,
  formatReadout: v => `${Number(v.toFixed(1))}%`, formatLabel: v => `${v}%`,
  valueText: v => `${Number(v.toFixed(1))} percent virtual throttle`,
  onCommit: v => commitTape('throttle', v) });
const stick = new Sidestick($('sidestick'), { onGrab: () => {
  if (!app.engine) stick.release();
  stopScenario('You took the stick, so the scenario stopped. The partial run was not saved.');
} });
bootstrapping = false;
speedTape.invalidate(); altTape.invalidate(); throttleTape.invalidate();

function setText(id, value) { const el = $(id); if (el && el.textContent !== value) el.textContent = value; }
function modeUi() {
  const demo = !connected();
  document.body.dataset.mode = app.mode;
  document.body.dataset.demoModel = 'physics';
  $('mode-demo').setAttribute('aria-checked', String(demo));
  $('mode-connected').setAttribute('aria-checked', String(!demo));
  $('sidestick').hidden = false;
  $('sim-only').hidden = !demo;
  $('rig-settings').hidden = demo;
  $('physics-only').hidden = false;
  $('classic-readouts').hidden = false;
  $('physics-readouts').hidden = false;
  $('physics-forces').hidden = false;
  $('demo-law').hidden = false;
  $('btn-connect').hidden = demo || !!app.serial;
  $('btn-connect').disabled = !serialSupported();
  $('btn-disconnect').hidden = demo || !app.serial;
  setText('link-label', demo ? app.engine ? 'Browser flight engine' : 'Starting demo…'
    : app.serial ? rig.compatible ? 'ESP32 rig connected' : 'Verifying rig…'
      : serialSupported() ? 'ESP32 not connected' : 'Needs Chrome or Edge');
}
function syncPhysicsForm(force = false) {
  if (!force && document.activeElement?.closest('#physics-form')) return;
  const form = $('physics-form').elements;
  for (const field of ['speed', 'altitude', 'targetPitch'])
    form[field].value = field === 'targetPitch'
      ? Number(app.physicsInitial[field].toFixed(3)) : Math.round(app.physicsInitial[field]);
}
function physicsFormError(input, message) {
  const error = $('physics-error');
  error.hidden = false;
  error.textContent = message;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', 'physics-error');
  input.focus();
}
function clearPhysicsError() {
  $('physics-error').hidden = true;
  $('physics-error').textContent = '';
  for (const input of $('physics-form').querySelectorAll('input')) {
    input.removeAttribute('aria-invalid');
    if (input.getAttribute('aria-describedby') === 'physics-error') input.removeAttribute('aria-describedby');
  }
}
function aoaDemand(t) {
  const gamma = engineDiagnostics()?.flightPathDeg;
  return t.targetPitch + (app.engine?.demoCommand?.pitchOffset ?? 0) - gamma;
}
// The engine is integrating forces (armed, valid attitude, airborne).
function engineFlying() {
  const t = client.telemetry;
  return !!t && client.fresh && !t.killed && t.sensorValid && t.calibrated &&
    !engineDiagnostics()?.groundContact;
}
// Context for the pure rules in presentation.js.
function presentationContext() {
  return { mode: app.mode, attached: !!app.engine, compatible: client.compatible,
    fresh: client.fresh, t: client.telemetry,
    groundContact: !!engineDiagnostics()?.groundContact,
    rig: { attached: !!app.serial, compatible: rig.compatible, fresh: rig.fresh, d: rig.telemetry,
      report: rig.report, held: rig.held } };
}
function renderEnvelope(ctx) {
  const view = envelopeView(ctx);
  $('envelope').dataset.evaluated = String(view.evaluated);
  for (const item of $('envelope-flags').children) {
    const on = String(view.evaluated && (view.flags & Number(item.dataset.bit)) !== 0);
    if (item.dataset.on !== on) item.dataset.on = on;
  }
  setText('envelope-basis', view.basis);
  setText('envelope-summary', view.summary);
}
function pulseText(us) { return us ? `${us} µs` : 'off'; }
// Settings → Rig: IMU and SG90 180 servo calibration, ramp speed and stop.
function renderToolbarCalibration() {
  const view = toolbarCalibration({ mode: app.mode, rig: presentationContext().rig,
    calMode: Number($('servo-cal-mode').value), busy: rig.busy('A') || rig.busy('C') });
  const button = $('btn-toolbar-cal');
  setText('btn-toolbar-cal', view.label);
  button.disabled = view.disabled;
  button.title = view.title;
  button.dataset.action = view.action ?? '';
}
function renderRig() {
  renderToolbarCalibration();
  if (!connected()) return;
  const d = rig.fresh ? rig.telemetry : null;
  const w = rig.report;
  setText('rig-summary', !app.serial ? 'No rig connected.' : !rig.compatible ? 'Reading rig identity…'
    : !d ? 'Rig telemetry stale.'
      : `Switch ${d.killed ? 'open' : d.armed ? 'closed · armed' : 'closed · not armed (open it once)'} · IMU ${d.calibrating ? 'calibrating' : d.sensorValid && d.calibrated ? 'ready' : 'not ready'} · servos ${DRIVE_STATES[d.drive]?.toLowerCase() ?? '—'} · pitch ${fmt(d.pitch, 1)}°`);
  setText('servo-cal-status', !w ? 'Unknown' : w.valid ? 'Calibrated'
    : w.haveL ? 'Left done · right needed' : w.haveR ? 'Right done · left needed' : 'Not calibrated');
  const direction = (have, sign) => have ? `${sign > 0 ? 'higher' : 'lower'} pulse` : '—';
  setText('servo-cal-sign', w && (w.haveL || w.haveR) ? `L ${direction(w.haveL, w.signL)} · R ${direction(w.haveR, w.signR)}` : '—');
  setText('servo-cal-left', w?.haveL ? `${fmt(w.centerL)} µs at level` : '—');
  setText('servo-cal-right', w?.haveR ? `${fmt(w.centerR)} µs at level` : '—');
  setText('servo-cal-gain', w && (w.haveL || w.haveR)
    ? `L ${w.haveL ? fmt(w.usPerDegL, 1) : '—'} · R ${w.haveR ? fmt(w.usPerDegR, 1) : '—'} µs per °` : '—');
  setText('servo-cal-rates', d ? `${fmt(d.speed)} °/s` : '—');
  const mode = Number($('servo-cal-mode').value);
  const pairReady = !!(w?.haveL && w?.haveR);
  $('servo-cal-mode').querySelector('option[value="3"]').disabled = !pairReady;
  setText('servo-cal-mode-hint', CAL_MODE_HINTS[mode] ?? '');
  setText('btn-servo-cal', ['Calibrate both', 'Calibrate left', 'Calibrate right', 'Check pair'][mode] ?? 'Calibrate');
  // The calibration steps each mode runs (calStep numbers), in order.
  const sequence = [1, 2, 3, 4, 5];   // every mode: settle, attach, up, down, return
  setText('servo-cal-progress', !d ? '' : d.drive === 4
    ? `${CAL_MODES[d.calMode] ?? 'Servos'}: step ${sequence.indexOf(d.calStep) + 1} of ${sequence.length}, ${CAL_STEPS[d.calStep] ?? 'running'}… hands clear.`
    : d.drive === 5 ? `Fault: ${DRIVE_FAULTS[d.fault] ?? d.fault}. Stop servos or open the switch to clear.` : '');
  $('btn-servo-cal').disabled = !(d && !d.killed && d.armed && d.state === 3 && d.drive !== 4 &&
    Math.abs(d.pitch) <= 20) || rig.busy('A') || (mode === 3 && !pairReady);
  $('btn-servo-stop').disabled = !rig.compatible;
  $('btn-servo-stop').textContent = rig.held ? 'Resume servos' : 'Stop servos';
  $('btn-servo-stop').classList.toggle('btn-primary', rig.held);
  $('btn-servo-speed').disabled = !rig.compatible || rig.busy('G');
  const speedInput = $('servo-speed-form').elements.speed;
  if (d && document.activeElement !== speedInput) speedInput.value = d.speed;
  $('btn-calibrate').disabled = !(d && d.killed && !d.calibrating) || rig.busy('C');
  $('btn-refresh').disabled = !app.serial;
}
function drawMotion() {
  const t = client.telemetry;
  const valid = client.fresh && t.sensorValid && t.calibrated;
  if (valid) shown.aoaDemand.to(aoaDemand(t));
  gauge.update(shown.aoa.value, shown.aoaDemand.value, valid);
  setText('aoa-value', valid ? fmt(shown.aoa.value, 1) : '—');
  const demand = valid ? aoaDemand(t) : null;
  const limited = valid && t.protection && demand >= 12;
  setText('aoa-sub', valid ? `demand ${fmt(demand,1)}°${limited ? ' · limited 12°' : ' · virtual'}` : 'demand –° · virtual');
  $('attitude-invalid').hidden = valid;
  $('attitude-motion').style.transform = valid ?
    `translateY(${Math.max(-35,Math.min(35,shown.pitch.value))*4}px) rotate(${-shown.roll.value}deg)` : '';
  app.scene?.setTelemetry(client.fresh ? { ...t, pitch: shown.pitch.value, roll: shown.roll.value } : null, valid);
}
function render() {
  const t = client.telemetry, fresh = client.fresh;
  const isConnected = connected();
  const d = rig.fresh ? rig.telemetry : null;
  const editReady = fresh && client.compatible;
  const valid = fresh && t.sensorValid && t.calibrated;
  const diag = valid ? engineDiagnostics() : null;
  const energy = diag ? specificEnergy(diag) : null;
  const heldAtLimit = diag && (diag.speedKt <= 0 || diag.speedKt >= 300 ||
    diag.altitudeFt <= 0 || diag.altitudeFt >= 10000);
  const modelPowerAvailable = diag && !t.killed && t.state === 3 && !heldAtLimit &&
    Number.isFinite(diag.netSpecificPowerWPerKg);
  if (valid) {
    if (!shownValid) {
      shown.pitch.jump(t.pitch); shown.roll.jump(t.roll); shown.aoa.jump(t.aoa);
      shown.aoaDemand.jump(aoaDemand(t));
      shownValid = true;
    } else {
      shown.pitch.to(t.pitch); shown.roll.to(t.roll); shown.aoa.to(t.aoa);
      shown.aoaDemand.to(aoaDemand(t));
    }
  } else shownValid = false;
  const source = isConnected ? 'FLIGHT ENGINE / RIG PITCH' : 'FLIGHT PHYSICS / BROWSER';
  $('aoa-gauge').setAttribute('aria-label', isConnected
    ? 'Flight engine angle of attack from the rig\'s measured MPU6050 pitch against the virtual flight path. Educational 12 and 15 degree bands, not measured airflow.'
    : 'Browser model angle of attack and pitch demand. Educational 12 and 15 degree bands, not validated aircraft limits.');
  const ctx = presentationContext();
  const { tone, label: stateLabel, detail: stateDetail } = flightPresentation(ctx);
  const system = systemMode(ctx);
  $('system-mode').dataset.mode = system.mode;
  setText('system-mode-text', system.label);
  setText('system-mode-source', `${isConnected ? 'ESP32 rig · USB' : 'Browser simulation'} · ${system.detail}`);
  document.body.dataset.system = system.mode;
  renderEnvelope(ctx);
  modeUi();
  renderRig();
  const linkUp = isConnected ? !!app.serial && rig.compatible : !!app.engine && client.compatible;
  document.body.dataset.link = !(isConnected ? app.serial : app.engine) ? 'off' : !linkUp ? 'connecting'
    : (isConnected ? rig.fresh : fresh) ? 'live' : 'stale';
  document.body.dataset.state = String(tone);
  document.body.dataset.armed = String(fresh && !t.killed);
  document.body.dataset.protection = String(fresh && t.protection);
  document.body.dataset.killed = String(fresh && t.killed);
  document.body.dataset.model = valid ? 'illustrative' : 'unavailable';
  setText('physical-switch', isConnected
    ? d ? `SWITCH ${d.killed ? 'OPEN' : 'CLOSED'}` : 'SWITCH UNKNOWN'
    : fresh ? t.killed ? 'Arm' : 'Park' : 'Arm');
  $('btn-arm').disabled = isConnected || !fresh;
  $('btn-arm').setAttribute('aria-pressed', String(isConnected ? !!d && !d.killed : fresh && !t.killed));
  $('btn-arm').setAttribute('aria-label', isConnected ? 'Physical switch status; arming is the switch on the rig'
    : t?.killed ? 'Arm simulated rig' : 'Park simulated rig');
  $('prot-on').setAttribute('aria-checked', String(fresh && t.protection));
  $('prot-off').setAttribute('aria-checked', String(fresh && !t.protection));
  $('prot-on').disabled = $('prot-off').disabled = !editReady;
  pill.update(tone, t?.protection, stateDetail, stateLabel);
  if (fresh) {
    speedTape.feed(t.speed); altTape.feed(t.altitude); throttleTape.feed(t.throttle * 100);
    altTape.setMarks({});
    if (diag) vsi.set(t.killed ? 0 : diag.verticalSpeedFpm, { immediate: t.killed });
    else vsi.invalidate();
    if (speedTape.draftHeld) speedTape.clearDraft();
    if (altTape.draftHeld) altTape.clearDraft();
    if (throttleTape.draftHeld) throttleTape.clearDraft();
  } else { speedTape.invalidate(); altTape.invalidate(); throttleTape.invalidate(); vsi.invalidate?.(); }
  speedTape.setEnabled(editReady);
  altTape.setEnabled(editReady);
  throttleTape.setEnabled(editReady);
  setText('throttle-live', fresh ? `LIVE ${fmt(t.throttle * 100,1)}%` : 'LIVE —%');
  setText('speed-live', fresh ? `LIVE ${fmt(t.speed)} kt` : 'LIVE — kt');
  setText('alt-live', `START ${fmt(app.physicsInitial.altitude)} ft`);
  $('speed-draft').hidden = $('alt-draft').hidden = $('throttle-draft').hidden = true;
  drawMotion();
  setText('phys-path', diag ? `${fmt(diag.flightPathDeg,1)}°` : '—');
  setText('phys-model-aoa', diag ? `${fmt(diag.aoaDeg,1)}°` : '—');
  setText('phys-load', diag ? `${fmt(diag.loadFactor,2)} g` : '—');
  setText('phys-stall-speed', diag ? `${fmt(diag.turnStallSpeedKt)} kt` : '—');
  setText('phys-density', diag ? `${fmt(diag.densityKgM3,3)} kg/m³` : '—');
  setText('phys-energy', energy ? `${fmt(energy.specificEnergyJPerKg / 1000,2)} kJ/kg` : '—');
  setText('phys-net-power', modelPowerAvailable ? `${fmt(diag.netSpecificPowerWPerKg,1)} W/kg` : '—');
  setText('phys-lift', diag ? `${fmt(diag.liftN/1000,1)} kN` : '—');
  setText('phys-drag', diag ? `${fmt(diag.dragN/1000,1)} kN` : '—');
  setText('phys-thrust', diag ? `${fmt(diag.thrustN/1000,1)} kN` : '—');
  setText('model-confidence', diag
    ? isConnected ? 'Flight engine · illustrative · pitch measured by the rig, everything else virtual'
      : 'Browser force model · illustrative · no aircraft calibration'
    : 'Flight engine state unavailable');
  setText('model-status', isConnected
    ? 'Connected: the Demo flight engine runs in the browser on the rig\'s measured pitch; the servos follow its pitch command.'
    : 'Browser Demo integrates generic educational forces; the ESP32 is not connected.');
  // Connected: pitch and pitch rate are measured; bank and roll rate are virtual.
  setText('ro-pitch-label', isConnected ? 'Pitch · IMU' : 'Pitch');
  setText('ro-pitch-rate-label', isConnected ? 'Pitch rate · IMU' : 'Pitch rate');
  setText('ro-bank-label', isConnected ? 'Bank · virtual' : 'Bank');
  setText('ro-roll-rate-label', isConnected ? 'Roll rate · virtual' : 'Roll rate');
  setText('ro-pitch', valid ? `${fmt(t.pitch,1)}°` : '—');
  setText('ro-bank', valid ? `${fmt(t.roll,1)}°` : '—');
  setText('ro-pitch-rate', valid ? `${fmt(t.pitchRate,1)}°/s` : '—');
  setText('ro-roll-rate', valid ? `${fmt(t.rollRate,1)}°/s` : '—');
  setText('ro-recovery', fresh ? recoveries[t.recovery] ?? '—' : '—');
  setText('ro-heading', 'Unavailable');
  setText('health-switch', isConnected ? d ? d.killed ? 'Open' : d.armed ? 'Closed · armed' : 'Closed · open once to arm' : 'Unknown'
    : fresh ? t.killed ? 'Parked' : 'Armed (Demo)' : 'Unknown');
  setText('health-sensor', isConnected ? d ? d.sensorValid ? 'Valid' : 'Fault' : 'Unknown' : 'Browser model');
  setText('health-calibration', isConnected ? d ? d.calibrating ? 'In progress' : d.calibrated ? 'Valid' : 'Required' : 'Unknown' : 'Not used');
  setText('health-link', isConnected ? d ? d.link ? 'Current' : 'Rig reports host lost' : 'No frames' : fresh ? 'Engine current' : 'No frames');
  setText('rig-status', isConnected
    ? d ? `Rig ${DRIVE_STATES[d.drive]?.toLowerCase() ?? '—'} · measured ${fmt(d.pitch,1)}° · target ${fmt(d.target,1)}° · L ${pulseText(d.leftUs)} · R ${pulseText(d.rightUs)} · ${fmt(d.speed)}°/s`
      : app.serial ? 'Rig telemetry unavailable · servos stop on their own' : 'No rig connected'
    : fresh ? `Browser physics · ${diag?.stalled ? 'stalled' : t.killed ? 'paused' : 'integrating forces'} · no hardware output`
      : 'Browser physics · telemetry unavailable');
  setText('scene-status', valid ? `${source} · ${isConnected ? 'MEASURED PITCH, VIRTUAL BANK' : 'MODEL ATTITUDE'}` : `${source} · STATE UNAVAILABLE`);
  setText('attitude-source', isConnected ? 'PITCH IMU · BANK VIRTUAL' : 'BROWSER MODEL');
  setText('attitude-invalid', isConnected ? 'RIG NOT READY' : 'STATE UNAVAILABLE');
  setText('protocol-status', isConnected
    ? rig.compatible ? `Rig protocol v${rig.identity.version} · boot ${rig.identity.bootId} · ${d ? 'current' : 'stale'} · seq ${d ? d.seq : '—'} · age ${d ? Math.floor(now()-rig.lastAt) : '—'} ms · uptime ${d ? d.ms : '—'} ms · drops ${d ? d.drops : '—'} · errors ${d ? d.errors : '—'}`
      : `Rig protocol v${RIG_PROTOCOL_VERSION} · waiting for identity`
    : client.compatible ? `Demo engine · boot ${client.identity.bootId} · seq ${fresh ? t.seq : '—'}` : 'Engine · waiting for identity');
  $('btn-device-log').disabled = !isConnected || !rig.compatible || !!logReader.pending;
  for (const input of $('physics-form').querySelectorAll('input')) input.disabled = !fresh;
  $('btn-physics-set').disabled = !fresh;
  $('btn-physics-trim').disabled = !fresh;
  setText('record-count', `${recorder.rows.length} rows${recorder.active ? ' · REC' : ''}`);
  setText('record-label', recorder.active ? 'Stop' : 'Record');
  $('btn-record').setAttribute('aria-pressed', String(recorder.active));
  $('btn-record').classList.toggle('is-recording', recorder.active);
  $('btn-record').hidden = !!app.scenario;          // the scenario records itself
  const blocked = scenarioBlocker();
  for (const item of $('scenario-list').querySelectorAll('.menu-item')) item.disabled = !!blocked;
  $('scenario-blocked').hidden = !blocked;
  setText('scenario-blocked', blocked ?? '');
  $('btn-export').disabled = recorder.rows.length === 0;
}

function telemetryFeedback(previous, t) {
  if (!previous) {
    note(`Flight engine: ${states[t.state] ?? 'UNKNOWN'} · ${recoveries[t.recovery] ?? 'UNKNOWN'}.`);
    return;
  }
  if (previous.killed !== t.killed)
    note(t.killed ? connected() ? `Flight paused: ${rigPauseReason(presentationContext().rig)}.` : 'Demo rig parked.'
      : connected() ? 'Flight engaged: the rig follows the flight.' : 'Demo rig armed.');
  const raised = raisedEnvelope(previous.envelope, t.envelope);
  if (raised.length) {
    note(`Envelope caution: ${raised.join(' · ')} · ${fmt(t.speed)} kt · AoA ${fmt(t.aoa,1)}°.`, 'warning');
    // Announced once per newly raised set through the assertive live region.
    setText('live', `Envelope caution: ${raised.join(', ')}`);
  }
  if (!connected()) {
    if (previous.sensorValid && !t.sensorValid) note('IMU fault. Attitude and AoA are unavailable.', 'error');
    else if (!previous.sensorValid && t.sensorValid) note('IMU data restored.');
  }
  const stall = engineStall(t);
  const previousStall = engineStall(previous);
  if (previousStall !== stall || previous.recovery !== t.recovery) {
    sounds.stateChanged(previousStall ? DEMO_STALL : previous.recovery, stall ? DEMO_STALL : t.recovery,
      t.protection, !!(t.sensorValid && t.calibrated && client.fresh && !t.killed));
  }
  if (stall && !previousStall) {
    note(`Virtual stall · AoA ${fmt(t.aoa,1)}° · ${fmt(t.speed)} kt.`, 'warning');
    setText('live', 'Virtual stall');
  } else if (previous.recovery !== t.recovery) {
    const messages = [
      'Back to normal flight.', 'High angle of attack: warning.',
      'Recovery started: lowering the nose.',
      'Recovery climb after the safe dwell.',
      'Landing phase: descending toward ground.',
    ];
    const kind = t.recovery === 1 ? 'warning' : t.recovery === 2 || t.recovery === 4 ? 'error' : 'info';
    // WARNING without an envelope caution means the control law is clipping
    // the stick's AoA demand, not that the AoA itself is high.
    if (t.recovery === 1 && !(t.envelope & ENVELOPE_CAUTION_MASK)) messages[1] = 'Protection limiting the AoA demand.';
    note(`${messages[t.recovery] ?? 'Recovery state changed.'} AoA ${fmt(t.aoa,1)}° · ${fmt(t.speed)} kt · ${fmt(t.altitude)} ft.`, kind);
    setText('live', `${recoveries[t.recovery] ?? 'Flight state changed'} · AoA ${fmt(t.aoa,1)} degrees`);
  }
}

// Engine frames (both modes).
function received(line, generation) {
  if (generation !== app.generation) return;
  const priorBoot = client.identity?.bootId;
  const previous = client.telemetry;
  const priorSeq = client.telemetry?.seq;
  if (!client.receive(line)) return;
  if (priorBoot !== undefined && client.identity?.bootId !== priorBoot) {
    history.reset(); app.lastSample = null;
    speedTape.invalidate(); altTape.invalidate(); throttleTape.invalidate();
  }
  const t = client.telemetry;
  if (!t || !client.fresh || t.seq === priorSeq) return;
  telemetryFeedback(priorBoot === client.identity?.bootId ? previous : null, t);
  const sample = `${client.source}:${client.identity.bootId}:${t.seq}`;
  if (sample === app.lastSample) return;
  app.lastSample = sample;
  history.add({ time: now(), source: client.source, bootId: client.identity.bootId,
    valid: true, sensorValid: t.sensorValid && t.calibrated,
    aoa: t.aoa, pitch: t.pitch, roll: t.roll, altitude: t.altitude,
    targetPitch: t.targetPitch, gamma: engineDiagnostics()?.flightPathDeg,
    profile: 'physics',
    demandPitch: t.targetPitch + (app.engine?.demoCommand?.pitchOffset ?? 0) });
  const d = connected() && rig.fresh ? rig.telemetry : null;
  const extra = connected() ? { rigBootId: rig.identity?.bootId ?? null, rigFresh: !!d,
    rigPitchDeg: d?.pitch ?? null, rigCommandDeg: app.engine?.rigTarget() ?? null,
    rigTargetDeg: d?.target ?? null, rigDrive: d ? DRIVE_STATES[d.drive] : null,
    rigLeftUs: d?.leftUs ?? null, rigRightUs: d?.rightUs ?? null, rigFault: d?.fault ?? null } : null;
  if (!recorder.append(connected() ? 'serial' : client.source,
    connected() ? rig.identity?.bootId ?? client.identity.bootId : client.identity.bootId, t,
    t.sensorValid && t.calibrated ? engineDiagnostics() : null, null, extra)) {
    recorder.stop(); toast.show('Recording reached its row limit. Export the CSV.', 'warning');
  }
  render();
}

// Rig frames (Connected only): measured pitch and arming into the engine,
// the engine's pitch command back out to the servos.
function rigReceived(line, generation) {
  if (generation !== app.generation) return;
  const priorBoot = rig.identity?.bootId;
  const message = rig.receive(line);
  if (!message) return;
  if (message.type === 'H' || message.type === 'R' ||
      ((message.type === 'K' || message.type === 'E') && logReader.pending?.id === message.id)) {
    logReader.receive(message, rig.identity?.bootId);
    render();
    return;
  }
  if (priorBoot !== undefined && rig.identity?.bootId !== priorBoot)
    logReader.abort('Rig restarted during onboard log retrieval; received rows remain exportable.');
  if (message.type === 'D') {
    feedEngine();
    if (rig.followReady && engineFlying()) rig.sendTarget(app.engine.rigTarget());
  }
  render();
}
function feedEngine() {
  if (!app.engine?.hardware) return;
  app.engine.setRigState({ pitchDeg: rig.effectivePitch, pitchRateDps: rig.effectivePitchRate,
    valid: rig.attitudeValid, armed: rig.followReady });
}

function startEngine(hardware) {
  const generation = app.generation;
  const engine = new PhysicsDevice({ intervalMs: 10, telemetryMs: 20 });
  engine.setHardwareMode(hardware);
  const diag = engine.getDiagnostics();
  app.physicsInitial = { speed: diag.speedKt, altitude: diag.altitudeFt,
    targetPitch: engine.config.targetPitch };
  syncPhysicsForm(true);
  engine.kind = 'simulation';
  app.engine = engine;
  client.attach('simulation', line => engine.send(line));
  engine.start(line => received(line, generation));
  client.sendQuery();
  clearInterval(app.heartbeat);
  app.heartbeat = setInterval(() => client.heartbeat(), 500);
}

async function disconnectAll() {
  app.generation++;
  clearInterval(app.heartbeat); app.heartbeat = null;
  clearInterval(app.rigHeartbeat); app.rigHeartbeat = null;
  const engine = app.engine, serial = app.serial;
  if (serial && rig.compatible) rig.stopServos();   // courtesy: the rig also stops on its own
  app.engine = null;
  app.serial = null;
  client.detach();
  rig.detach();
  logReader.abort();
  stopScenario(app.scenario ? 'The mode or connection changed, so the scenario stopped. The partial run was not saved.' : undefined);
  history.reset(); app.lastSample = null; app.lastStick = null;
  speedTape.invalidate(); altTape.invalidate(); throttleTape.invalidate();
  if (recorder.active) stopManualRecording();
  try { engine?.stop(); } catch {}
  if (serial) try { await serial.close(); } catch {}
  render();
}

async function startDemo() {
  const intent = ++app.intent;
  await disconnectAll();
  if (intent !== app.intent) return;
  app.mode = 'demo';
  startEngine(false);
  render();
  note('Demo flight physics active · generic browser force model; no hardware connected.');
}

async function connectHardware(portPromise, intent) {
  await disconnectAll();
  if (intent !== app.intent) return;
  app.mode = 'connected'; render();
  if (!serialSupported()) { toast.show('Connected mode needs Chrome or Edge with Web Serial.', 'warning'); return; }
  const selected = await portPromise;
  if (intent !== app.intent || app.mode !== 'connected') return;
  if (selected.error) {
    const error = selected.error;
    if (error.name !== 'NotFoundError') toast.show(`Port selection failed: ${error.message}`, 'error');
    return;
  }
  const generation = app.generation;
  try {
    const serial = await openSerial({ port: selected.port,
      onLine: line => rigReceived(line, generation),
      onClose: () => { if (generation === app.generation) void disconnectAll(); },
      onError: error => note(`Serial read error: ${error.message}`, 'error'),
    });
    if (intent !== app.intent || generation !== app.generation || app.mode !== 'connected') {
      await serial.close(); return;
    }
    attachRig(serial);
    note('ESP32 port opened. Reading rig identity and state.');
  } catch (error) {
    note(`Could not open ESP32 port: ${error.message}`, 'error'); render();
  }
}
// Shared by Web Serial and the development rig simulator (?rig=sim).
function attachRig(transport) {
  app.serial = transport;
  rig.attach(line => transport.send(line));
  startEngine(true);
  rig.query();
  clearInterval(app.rigHeartbeat);
  app.rigHeartbeat = setInterval(() => rig.heartbeat(), 500);
  render();
}

function requestHardware() {
  if (new URLSearchParams(location.search).get('rig') === 'sim') { void connectSimulatedRig(); return; }
  if (!serialSupported()) {
    const intent = ++app.intent;
    void disconnectAll().then(() => {
      if (intent !== app.intent) return;
      app.mode = 'connected'; render();
      toast.show('Web Serial requires Chrome or Edge on localhost.', 'warning');
    });
    return;
  }
  // Browser user activation is still live at this call from the click handler.
  let chosen;
  try {
    chosen = navigator.serial.requestPort().then(port => ({ port }), error => ({ error }));
  } catch (error) {
    toast.show(`Port selection failed: ${error.message}`, 'error');
    return;
  }
  const intent = ++app.intent;
  void connectHardware(chosen, intent);
}
// Development aid: a protocol-v3 rig simulator instead of a serial port.
// It is a stand-in for UI testing, not a model of the real servos.
async function connectSimulatedRig() {
  const intent = ++app.intent;
  await disconnectAll();
  if (intent !== app.intent) return;
  app.mode = 'connected';
  const { RigSimulator } = await import('../../simulation/rig-simulator.js');
  const generation = app.generation;
  const simulator = new RigSimulator();
  globalThis.__asracsRigSimulator = simulator;   // console controls for UI testing only
  simulator.start(line => rigReceived(line, generation));
  attachRig({ send: line => simulator.receive(line), close: async () => simulator.stop(), simulator });
  note('Simulated rig attached (?rig=sim): development stand-in, no hardware.', 'warning');
}

function applyPhysicsForm(event) {
  event.preventDefault();
  if (!client.fresh || !app.engine) return;
  const form = $('physics-form').elements;
  const fields = ['speed', 'altitude', 'targetPitch'];
  for (const field of fields) {
    const input = form[field];
    if (input.value.trim() === '' || !input.validity.valid || !Number.isFinite(Number(input.value))) {
      physicsFormError(input, `Enter ${field === 'targetPitch' ? 'target pitch' : field} from ${input.min} to ${input.max}.`);
      return;
    }
  }
  clearPhysicsError();
  const next = Object.fromEntries(fields.map(field => [field, Number(form[field].value)]));
  app.physicsInitial = { ...app.physicsInitial, ...next };
  app.engine.setPhysicsInputs({ targetPitch: next.targetPitch });
  app.engine.setInitialConditions({ speed: next.speed, altitude: next.altitude });
  settings.close();
  note(`Flight starting state set: ${fmt(next.speed)} kt, ${fmt(next.altitude)} ft.`);
  render();
}

function updateViewUi(name) {
  for (const button of document.querySelectorAll('#views button'))
    button.setAttribute('aria-checked', String(button.dataset.view === name));
}
function updateInsets() {
  if (!app.scene) return;
  const compact = window.innerWidth <= 900 || window.innerHeight <= 560;
  const sceneTop = compact ? $('scene').getBoundingClientRect().top : 0;
  document.documentElement.style.setProperty('--toolbar-bottom', `${$('toolbar').getBoundingClientRect().bottom - sceneTop}px`);
  if (window.innerWidth <= 900 || window.innerHeight <= 560) {
    const scene = $('scene').getBoundingClientRect();
    const upper = Math.max($('toolbar').getBoundingClientRect().bottom, $('scene-status').getBoundingClientRect().bottom);
    const lower = Math.min($('views').getBoundingClientRect().top, document.querySelector('.scene-provenance').getBoundingClientRect().top);
    app.scene.setInsets({ left: 0, right: 0, top: Math.max(0, upper - scene.top + 12), bottom: Math.max(0, scene.bottom - lower + 8) });
    return;
  }
  const left = $('sidestick').hidden ? $('speed-tape').getBoundingClientRect()
    : $('sidestick').getBoundingClientRect();
  const right = $('alt-panel').getBoundingClientRect();
  const toolbar = $('toolbar').getBoundingClientRect();
  const narrow = window.innerWidth < 900;
  app.scene.setInsets({
    left: narrow ? 0 : left.right + 8,
    right: narrow ? 0 : window.innerWidth - right.left + 8,
    top: toolbar.bottom,
    bottom: 68,
  });
}
function applyTheme() {
  app.scene?.setTimeOfDay(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dusk' : 'day');
  speedTape.refreshColors(); altTape.refreshColors(); throttleTape.refreshColors(); vsi.refreshColors();
  trend.refreshColors();
  trend.draw(true);
}
import('./scene.js').then(({ createScene }) => {
  app.scene = createScene($('scene'), { reducedMotion: prefersReducedMotion(), onViewChange: updateViewUi });
  updateInsets(); applyTheme();
  render();
}).catch(error => {
  $('scene-fallback').hidden = false;
  $('scene').hidden = true;
  note(`3D view unavailable: ${error.message}`, 'warning');
});

$('mode-demo').addEventListener('click', () => { if (connected() || !app.engine) void startDemo(); });
$('mode-connected').addEventListener('click', requestHardware);
$('btn-connect').addEventListener('click', requestHardware);
$('btn-disconnect').addEventListener('click', () => { app.intent++; void disconnectAll(); });
$('btn-arm').addEventListener('click', () => {
  if (connected() || !app.engine || !client.fresh) return;
  app.engine.setSwitch(!client.telemetry.killed);
});
$('btn-sound').addEventListener('click', () => {
  sounds.enabled = !sounds.enabled;
  if (sounds.enabled) sounds.unlock();
  $('btn-sound').setAttribute('aria-pressed', String(sounds.enabled));
  note(`Browser alert sounds ${sounds.enabled ? 'on' : 'off'}.`);
});
$('set-voice').addEventListener('change', event => { sounds.voice = event.target.checked; });
document.addEventListener('pointerdown', () => sounds.unlock(), { once: true });
// Escape parks the Demo, or stops the rig's servos in Connected mode.
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.target.closest('input, .popover')) return;
  stopScenario('Scenario stopped (Escape). The partial run was not saved.');
  if (connected()) {
    if (rig.compatible && rig.stopServos()) note('Servos stopped (Escape). The Connected flight is paused until you resume in Settings.', 'warning');
  } else if (app.engine && client.fresh && !client.telemetry.killed) app.engine.setSwitch(true);
});
window.addEventListener('pagehide', () => { if (connected() && rig.compatible) rig.stopServos(); });
// The engine's simulated AoA-limiting control law, in both modes.
$('prot-on').addEventListener('click', () => {
  if (app.engine && client.fresh) app.engine.setPhysicsInputs({ protection: true });
});
$('prot-off').addEventListener('click', () => {
  if (app.engine && client.fresh) app.engine.setPhysicsInputs({ protection: false });
});
$('btn-calibrate').addEventListener('click', () => {
  if (!rig.requestImuCalibration()) toast.show('IMU calibration needs a current rig with the switch open and the model still.', 'warning');
});
$('btn-servo-cal').addEventListener('click', () => {
  const mode = Number($('servo-cal-mode').value);
  if (!rig.requestServoCalibration(mode))
    toast.show(mode === 3 && !(rig.report?.haveL && rig.report?.haveR)
      ? 'The pair check needs both servos calibrated first (left only, then right only).'
      : 'Servo calibration needs the switch closed and armed, a ready IMU and the model within ±18° of level.', 'warning');
  else settings.close();
});
$('servo-cal-mode').addEventListener('change', () => renderRig());
// Toolbar Calibrate: the IMU with the switch open, the servos (mode from
// Settings) with it closed. Servo calibration moves the model, so it asks first.
$('btn-toolbar-cal').addEventListener('click', () => {
  const action = $('btn-toolbar-cal').dataset.action;
  if (action === 'imu') {
    if (!rig.requestImuCalibration()) toast.show('IMU calibration needs the switch open and the model still.', 'warning');
    return;
  }
  if (action !== 'servo') return;
  const mode = Number($('servo-cal-mode').value);
  const setup = ['Both horns on the dowel.', 'Right servo horn OFF the dowel.', 'Left servo horn OFF the dowel.',
    'Both horns on the dowel.'][mode];
  if (!window.confirm(`Servo calibration (${CAL_MODES[mode]}). ${setup} The model will turn about 6° up and down (never more than 12°) and come back. Hands clear of the model and horns. Start?`)) return;
  if (!rig.requestServoCalibration(mode))
    toast.show('Servo calibration needs the switch closed and armed, a ready IMU and the model within ±18° of level.', 'warning');
});
$('btn-servo-stop').addEventListener('click', () => {
  if (rig.held) rig.resumeServos();
  else if (rig.stopServos()) note('Servos stopped. The Connected flight is paused until you resume.', 'warning');
  render();
});
$('servo-speed-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('servo-speed-form').elements.speed;
  const value = Number(input.value);
  const error = $('servo-speed-error');
  if (input.value.trim() === '' || !Number.isFinite(value) || value < 1 || value > 60) {
    error.hidden = false; error.textContent = 'Enter a ramp speed from 1 to 60 °/s.';
    input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', 'servo-speed-error');
    input.focus(); return;
  }
  error.hidden = true; input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby');
  if (!rig.setSpeed(value)) toast.show('The rig is not connected.', 'warning');
});
$('btn-refresh').addEventListener('click', () => rig.query());
$('physics-form').addEventListener('submit', applyPhysicsForm);
$('physics-form').addEventListener('input', event => {
  const input = event.target;
  input.removeAttribute('aria-invalid');
  if (input.getAttribute('aria-describedby') === 'physics-error') input.removeAttribute('aria-describedby');
  $('physics-error').hidden = true;
});
$('btn-physics-trim').addEventListener('click', () => {
  if (!app.engine || !client.fresh) return;
  const diagnostics = app.engine.trim();
  if (!diagnostics) {
    physicsFormError($('physics-form').elements.speed, 'No steady trim exists here. Set a higher speed or lower altitude, then try again.');
    return;
  }
  clearPhysicsError();
  app.physicsInitial = { speed: diagnostics.speedKt, altitude: diagnostics.altitudeFt,
    targetPitch: app.engine.config.targetPitch };
  syncPhysicsForm(true);
  note('Flight trimmed to a steady starting condition.');
  render();
});
// While a scenario runs, the Scenario button is its stop button (as in ASCS).
$('btn-scenario').addEventListener('click', event => {
  if (!app.scenario) return;
  event.stopImmediatePropagation();
  stopScenario('Scenario stopped. The partial run was not saved.');
}, { capture: true });
$('btn-record').addEventListener('click', () => {
  if (recorder.active) stopManualRecording();
  else if (client.fresh) { recorder.start(); note('Recording started.'); render(); }
  else toast.show('Wait for current telemetry before recording.', 'warning');
});
$('btn-export').addEventListener('click', () => recorder.download());
$('btn-device-log').addEventListener('click', () => {
  if (!connected() || !rig.compatible) return;
  logReader.start();
  note('Reading volatile onboard records without changing device storage.');
});
$('btn-device-log-export').addEventListener('click', () => logReader.download());
$('fault-sensor').addEventListener('change', event => { if (!connected()) app.engine?.setFault('sensor', event.target.checked); });
$('fault-telemetry').addEventListener('change', event => { if (!connected()) app.engine?.setFault('telemetry', event.target.checked); });
$('btn-demo-reset').addEventListener('click', () => {
  if (connected() || !app.engine) return;
  app.engine.reset();
  const diag = app.engine.getDiagnostics();
  app.physicsInitial = { speed: diag.speedKt, altitude: diag.altitudeFt,
    targetPitch: app.engine.config.targetPitch };
  syncPhysicsForm(true);
  clearPhysicsError();
  app.lastStick = null;
  $('fault-sensor').checked = $('fault-telemetry').checked = false;
});
$('btn-gust').addEventListener('click', () => {
  if (connected() || !app.engine || !client.fresh) return;
  app.engine.setDemoGust(9);
  note('Demo nose gust applied.');
});
for (const button of document.querySelectorAll('#views button'))
  button.addEventListener('click', () => app.scene?.setView(button.dataset.view));
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
darkScheme.addEventListener?.('change', applyTheme);
const motionScheme = window.matchMedia('(prefers-reduced-motion: reduce)');
motionScheme.addEventListener?.('change', event => app.scene?.setReducedMotion(event.matches));
window.addEventListener('resize', updateInsets);
const layoutObserver = new ResizeObserver(updateInsets);
for (const id of ['toolbar','speed-tape','throttle-tape','sidestick','alt-panel','sheet']) layoutObserver.observe($(id));

function frame(time) {
  const elapsed = Math.max(0, (time - app.lastFrame) / 1000);
  const dt = Math.min(0.05, elapsed);
  app.lastFrame = time;
  const wasFresh = !!client.telemetry && !client.stale;
  client.tick();
  if (connected()) {
    const wasValid = rig.attitudeValid;
    const rigWasFresh = rig.fresh;
    rig.tick();
    if ((rigWasFresh && !rig.fresh) || (wasValid && !rig.attitudeValid)) { feedEngine(); render(); }
  }
  if (wasFresh && client.stale) {
    history.add({ time, source: client.source, bootId: client.identity?.bootId, valid: false });
    render();
  }
  runScenario(elapsed);
  speedTape.step(dt); altTape.step(dt); throttleTape.step(dt); vsi.step(dt); stick.step(dt);
  const stickActive = !!app.engine && client.fresh && !client.telemetry?.killed;
  $('sidestick').classList.toggle('is-idle', !stickActive);
  setText('stick-readout', stickReadout(stick.value, { active: stickActive, mode: app.mode }));
  if (shownValid) for (const spring of Object.values(shown)) spring.step(dt);
  drawMotion();
  pill.step(dt); sheet.step(dt); settings.step(dt); scenarioMenu.step(dt);
  if (sheet.open) trend.draw();
  // The sidestick drives the engine's attitude demand in both modes.
  if (app.engine && client.fresh && !app.scenario && time - app.lastStickAt >= 33) {
    const value = stick.value;
    const next = { pitch: Math.round(value.pitch * STICK_RANGE.pitchDeg * 10) / 10,
      roll: Math.round(value.roll * STICK_RANGE.bankDeg * 10) / 10 };
    if (!app.lastStick || Math.abs(next.pitch - app.lastStick.pitch) >= 0.2 ||
        Math.abs(next.roll - app.lastStick.roll) >= 0.2) {
      app.engine.setDemoCommand({ pitchOffset: next.pitch, rollTarget: next.roll });
      app.lastStick = next;
    }
    app.lastStickAt = time;
  }
  if (client.fresh && engineStall(client.telemetry)) sounds.tick(DEMO_STALL);
  app.scene?.render(dt);
  requestAnimationFrame(frame);
}

buildScenarioList();
render();
void startDemo();
requestAnimationFrame(frame);
