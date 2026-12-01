import { parseLine } from '../communication/protocol.js';
import { stepFlight } from '../../simulation/flight-physics.js';

export const MAX_IMPORT_BYTES = 16 * 1024 * 1024;
export const MAX_RECORDS = 50000;
const booleanFields = ['killed','sensorValid','calibrated','link','protection','calibrating'];
const telemetryFields = ['seq','ms','state','killed','sensorValid','calibrated','pitch','roll',
  'aoa','pitchRate','rollRate','link','protection','targetPitch','targetAlt','speed',
  'altitude','vs','throttle','recovery','drops','errors','calibrating','gamma'];
// Protocol v2 recordings add these after gamma; v1 recordings lack them.
const telemetryV2Fields = ['envelope','loadFactor'];
// Onboard RAM log rows. v1 (firmware 0.6-0.7) logged the onboard model's speed,
// altitude and vertical speed; v2 (firmware 0.8, protocol v3) logs the servo
// target pitch and the two pulse widths (0 = no signal).
const onboardBase = ['bootId','index','ms','kind','state','flags','ax','ay','az',
  'gx','gy','gz','pitch','roll'];
const onboardFields = [...onboardBase, 'speedKt','altitudeFt','verticalSpeedFpm'];
const onboardFieldsV2 = [...onboardBase, 'targetDeg','leftUs','rightUs'];
const pulseOk = value => value === 0 || (value >= 500 && value <= 2500);
const physicsFields = ['flightPathDeg','verticalSpeedFpm','densityKgM3','dynamicPressurePa',
  'loadFactor','projectedLiftRatio','stallSpeedKt','liftN','dragN','thrustN','weightN'];
const diagnosticFields = ['specificEnergyJPerKg','netSpecificPowerWPerKg',
  'pitchSurfaceCommand','rollSurfaceCommand','pitchMomentNm','rollMomentNm'];
const boolCell = value => value === 'true' || value === '1' ? '1' :
  value === 'false' || value === '0' ? '0' : null;
const numberCell = value => typeof value === 'string' &&
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const issue = (kind, detail, at, severity = 'caution') => ({ kind, detail, at, severity });

function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false, afterQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') { quoted = false; afterQuote = true; }
      else cell += ch;
    } else if (afterQuote) {
      if (ch === ',') { row.push(cell); cell = ''; afterQuote = false; }
      else if (ch === '\n' || ch === '\r') {
        row.push(cell); rows.push(row); row = []; cell = ''; afterQuote = false;
        if (ch === '\r' && text[i + 1] === '\n') i++;
      } else throw new Error('Characters after a quoted CSV field');
    } else if (ch === '"') {
      if (cell) throw new Error('Quote inside an unquoted CSV field');
      quoted = true;
    } else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      row.push(cell); rows.push(row); row = []; cell = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else cell += ch;
  }
  if (quoted) throw new Error('Unclosed quoted CSV field');
  if (cell || row.length || afterQuote) { row.push(cell); rows.push(row); }
  return rows;
}

function csvTelemetry(row) {
  const v2 = row.envelope !== undefined && row.envelope !== '';
  const parts = (v2 ? [...telemetryFields, ...telemetryV2Fields] : telemetryFields).map(field => {
    const value = row[field];
    return booleanFields.includes(field) ? boolCell(value) : value;
  });
  if (parts.includes(null) || parts.includes(undefined)) return null;
  return parseLine(`T,${parts.join(',')}`, { legacy: true });
}

function physicsFrom(row) {
  if (!['generic-fixed-wing','generic-fixed-wing-onboard-illustrative'].includes(row.flightModel)) return null;
  const physics = { flightModel: row.flightModel };
  for (const field of physicsFields) {
    const value = numberCell(row[field]);
    if (value === null) return null;
    physics[field] = value;
  }
  for (const field of ['stalled','groundContact']) {
    const value = boolCell(row[field]);
    if (value === null) return null;
    physics[field] = value === '1';
  }
  return physics;
}

function onboardModelFrom(row) {
  const fields = ['flightPathDeg','verticalSpeedFpm','densityKgM3','dynamicPressurePa',
    'loadFactor','liftN','dragN','thrustN','weightN'];
  const values = Object.fromEntries(fields.map(field => [field, numberCell(row[field])]));
  return Object.values(values).some(value => value === null) ? null : values;
}

function parseRecorderCsv(text) {
  const rows = csvRows(text);
  if (!rows.length) throw new Error('CSV is empty');
  if (rows.length > MAX_RECORDS + 1) throw new Error(`Import exceeds ${MAX_RECORDS} rows`);
  const header = rows.shift();
  if (new Set(header).size !== header.length) throw new Error('CSV has duplicate column names');
  const required = ['time','source','bootId',...telemetryFields];
  if (required.some(field => !header.includes(field))) throw new Error('CSV lacks Recorder telemetry columns');
  const samples = [], issues = [];
  for (let index = 0; index < rows.length; index++) {
    if (samples.length >= MAX_RECORDS) throw new Error(`Import exceeds ${MAX_RECORDS} records`);
    const cells = rows[index];
    if (cells.length === 1 && cells[0] === '') continue;
    if (cells.length !== header.length) {
      issues.push(issue('corrupt', `CSV row ${index + 2} has ${cells.length} cells`, index + 2, 'fault'));
      continue;
    }
    const row = Object.fromEntries(header.map((field, i) => [field, cells[i]]));
    const t = csvTelemetry(row);
    const timeMs = Date.parse(row.time);
    const bootId = numberCell(row.bootId);
    if (!t || !Number.isFinite(timeMs) || !Number.isSafeInteger(bootId) ||
        bootId < 0 || bootId > 0xffffffff || !['serial','simulation'].includes(row.source)) {
      issues.push(issue('corrupt', `CSV row ${index + 2} has invalid telemetry, time or provenance`, index + 2, 'fault'));
      continue;
    }
    const modelValues = row.flightModel === 'generic-fixed-wing-onboard-illustrative' ?
      onboardModelFrom(row) : row.flightModel ? physicsFrom(row) : null;
    const physics = row.flightModel === 'generic-fixed-wing' && row.source === 'simulation' ? modelValues : null;
    const modelStatus = row.source === 'serial' && row.modelFlags !== undefined && row.modelFlags !== '' ? {
      confidence: numberCell(row.modelConfidence), flags: numberCell(row.modelFlags),
      valid: boolCell(row.modelValid) === '1', ageMs: numberCell(row.modelAgeMs) } : null;
    const model = row.flightModel === 'generic-fixed-wing-onboard-illustrative' &&
      row.source === 'serial' && modelValues ? { ...modelValues, ...modelStatus } : modelStatus;
    const diagnostics = diagnosticFields.some(field => header.includes(field)) ?
      Object.fromEntries(diagnosticFields.map(field => [field,
        row[field] === '' || row[field] === undefined ? null : numberCell(row[field])])) : null;
    if (diagnostics && diagnosticFields.some(field => row[field] !== '' &&
        row[field] !== undefined && diagnostics[field] === null))
      issues.push(issue('diagnostics-invalid', `CSV row ${index + 2} has an invalid optional diagnostic`, index + 2));
    if (row.flightModel && !modelValues)
      issues.push(issue('physics-invalid', `CSV row ${index + 2} has incomplete physics fields`, index + 2));
    samples.push({ t, timeMs, source: row.source, bootId, physics, model, diagnostics,
      position: samples.length, row: index + 2 });
  }
  return { format: 'recorder-csv', samples, issues, controls: [] };
}

function onboardSample(row, at, version = 1) {
  const fields = version === 2 ? onboardFieldsV2 : onboardFields;
  const values = Object.fromEntries(fields.map(field => [field, numberCell(row[field])]));
  if (Object.values(values).some(value => value === null) ||
      ![values.bootId,values.index,values.ms,values.flags].every(value =>
        Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff) ||
      !Number.isInteger(values.kind) || values.kind < 0 || values.kind > 1 ||
      !Number.isInteger(values.state) || values.state < 0 || values.state > 3 ||
      Math.abs(values.pitch) > 180 || Math.abs(values.roll) > 180) return null;
  if (version === 2 ? Math.abs(values.targetDeg) > 90 || !pulseOk(values.leftUs) || !pulseOk(values.rightUs)
    : values.speedKt < 0 || values.speedKt > 300 ||
      values.altitudeFt < 0 || values.altitudeFt > 10000 ||
      Math.abs(values.verticalSpeedFpm) > 10000) return null;
  const flags = values.flags >>> 0;
  return { source: 'onboard-ram', bootId: values.bootId, timeMs: null,
    row: at, physics: null, onboard: { ...values, version },
    t: { seq: values.index, ms: values.ms, state: values.state,
      killed: !!(flags & 4), sensorValid: !(flags & 1), calibrated: !(flags & 2),
      link: !(flags & 8), pitch: values.pitch, roll: values.roll,
      speed: version === 2 ? null : values.speedKt,
      altitude: version === 2 ? null : values.altitudeFt,
      vs: version === 2 ? null : values.verticalSpeedFpm, aoa: null, recovery: null,
      servoTarget: version === 2 ? values.targetDeg : null,
      drops: null, errors: null }, position: -1 };
}

function parseOnboardCsv(text) {
  const rows = csvRows(text);
  if (!rows.length) throw new Error('Onboard CSV is empty');
  if (rows.length > MAX_RECORDS + 1) throw new Error(`Import exceeds ${MAX_RECORDS} rows`);
  const header = rows.shift();
  const version = header.includes('targetDeg') ? 2 : 1;
  if (new Set(header).size !== header.length ||
      (version === 2 ? onboardFieldsV2 : onboardFields).some(field => !header.includes(field)))
    throw new Error('Onboard CSV lacks required columns');
  const samples = [], issues = [];
  for (let index = 0; index < rows.length; index++) {
    const cells = rows[index];
    if (cells.length === 1 && cells[0] === '') continue;
    if (cells.length !== header.length) {
      issues.push(issue('corrupt', `Onboard row ${index + 2} has ${cells.length} cells`, index + 2, 'fault'));
      continue;
    }
    const row = Object.fromEntries(header.map((field, i) => [field, cells[i]]));
    const sample = onboardSample(row, index + 2, version);
    if (!sample) issues.push(issue('corrupt', `Onboard row ${index + 2} is invalid`, index + 2, 'fault'));
    else { sample.position = samples.length; samples.push(sample); }
  }
  return { format: 'onboard-csv', samples, issues, controls: [],
    metadata: { volatile: true, capacity: 256 } };
}

function parseOnboardRaw(text) {
  const samples = [], issues = [], controls = [];
  let metadata = null;
  const lines = text.split(/\r?\n/);
  if (lines.length > MAX_RECORDS * 4) throw new Error('Import has too many lines');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim()) continue;
    const cells = line.split(',');
    if (cells[0] === 'H') {
      const [type,version,bootId,oldest,next,capacity,volatileFlag] = cells;
      if (cells.length !== 7 || version !== '1' || volatileFlag !== '1' ||
          [bootId,oldest,next,capacity].some(value => numberCell(value) === null)) {
        issues.push(issue('corrupt', `Invalid onboard metadata line ${index + 1}`, index + 1, 'fault'));
        continue;
      }
      metadata = { bootId: Number(bootId), oldest: Number(oldest), next: Number(next),
        capacity: Number(capacity), volatile: true };
      if (![metadata.bootId,metadata.oldest,metadata.next].every(value =>
          Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff) ||
          !Number.isSafeInteger(metadata.capacity) || metadata.capacity < 1 ||
          metadata.capacity > 65536 || metadata.oldest > metadata.next) {
        issues.push(issue('corrupt', `Invalid onboard metadata line ${index + 1}`, index + 1, 'fault'));
        metadata = null;
      }
      continue;
    }
    if (cells[0] === 'R') {
      if (!metadata || cells.length !== 18 || (cells[1] !== '1' && cells[1] !== '2')) {
        issues.push(issue('orphan', `Invalid or unscoped onboard row ${index + 1}`, index + 1, 'fault'));
        continue;
      }
      const version = Number(cells[1]);
      const row = Object.fromEntries((version === 2 ? onboardFieldsV2 : onboardFields).map((field, i) =>
        [field, i === 0 ? String(metadata.bootId) : cells[i + 1]]));
      const sample = onboardSample(row, index + 1, version);
      if (!sample) issues.push(issue('corrupt', `Invalid onboard row ${index + 1}`, index + 1, 'fault'));
      else { sample.position = samples.length; samples.push(sample); }
      continue;
    }
    const message = parseLine(line, { legacy: true });
    if (message?.type === 'K' || message?.type === 'E')
      controls.push({ type: message.type, id: message.id,
        verb: message.verb ?? message.code, row: index + 1 });
    else issues.push(issue('corrupt', `Unknown onboard line ${index + 1}`, index + 1, 'fault'));
  }
  return { format: 'onboard-raw', samples, issues, controls, metadata };
}

function parseMsfsCsv(text) {
  const rows = csvRows(text);
  if (!rows.length) throw new Error('MSFS CSV is empty');
  if (rows.length > MAX_RECORDS + 1) throw new Error(`Import exceeds ${MAX_RECORDS} rows`);
  const header = rows.shift();
  const numericFields = ['trueAirspeedKt','altitudeMslFt','pitchDeg','rollDeg','verticalSpeedFpm','aoaDeg'];
  const required = ['time','source','aircraft',...numericFields];
  if (new Set(header).size !== header.length || required.some(field => !header.includes(field)))
    throw new Error('MSFS CSV lacks required simulator columns');
  const samples = [], issues = [];
  for (let index = 0; index < rows.length; index++) {
    const cells = rows[index];
    if (cells.length === 1 && cells[0] === '') continue;
    if (cells.length !== header.length) {
      issues.push(issue('corrupt', `MSFS row ${index + 2} has ${cells.length} cells`, index + 2, 'fault'));
      continue;
    }
    const row = Object.fromEntries(header.map((field, i) => [field, cells[i]]));
    const timeMs = Date.parse(row.time);
    const numeric = Object.fromEntries(numericFields.map(field =>
      [field, row[field] === '' ? null : numberCell(row[field])]));
    if (row.source !== 'msfs' || !/^\d{4}-\d{2}-\d{2}T/.test(row.time) || !Number.isFinite(timeMs) ||
        numericFields.some(field => row[field] !== '' && numeric[field] === null)) {
      issues.push(issue('corrupt', `MSFS row ${index + 2} has invalid source, time or value`, index + 2, 'fault'));
      continue;
    }
    samples.push({ source: 'msfs', bootId: 0, timeMs, row: index + 2,
      physics: null, position: samples.length,
      msfs: { aircraft: row.aircraft, timeText: row.time },
      t: { seq: samples.length, ms: null, state: null, speed: numeric.trueAirspeedKt,
        altitude: numeric.altitudeMslFt, pitch: numeric.pitchDeg, roll: numeric.rollDeg,
        aoa: numeric.aoaDeg, vs: numeric.verticalSpeedFpm, recovery: null,
        sensorValid: null, calibrated: null, killed: null, errors: null, drops: null } });
  }
  return { format: 'msfs-csv', samples, issues, controls: [], metadata: {
    speedBasis: 'MSFS simulated true airspeed', altitudeBasis: 'MSFS simulated MSL altitude',
    attitudeBasis: 'user-exported normalized pitch and bank in degrees', prediction: 'unsupported' } };
}

function parseHistoricalCsv(text) {
  const rows = csvRows(text);
  if (!rows.length) throw new Error('Historical CSV is empty');
  if (rows.length > MAX_RECORDS + 1) throw new Error(`Import exceeds ${MAX_RECORDS} rows`);
  const header = rows.shift();
  const speedField = header.includes('speedComputedKt') ? 'speedComputedKt' : 'speedCasKt';
  const required = ['time','source','reference',speedField,'pressureAltitudeFt','pitchDeg','rollDeg'];
  if (new Set(header).size !== header.length || required.some(field => !header.includes(field)))
    throw new Error('Historical CSV lacks required provenance/measurement columns');
  const samples = [], issues = [];
  for (let index = 0; index < rows.length; index++) {
    const cells = rows[index];
    if (cells.length === 1 && cells[0] === '') continue;
    if (cells.length !== header.length) {
      issues.push(issue('corrupt', `Historical row ${index + 2} has ${cells.length} cells`, index + 2, 'fault'));
      continue;
    }
    const row = Object.fromEntries(header.map((field, i) => [field, cells[i]]));
    const timeMs = Date.parse(row.time);
    const numeric = Object.fromEntries([speedField,'pressureAltitudeFt','pitchDeg','rollDeg']
      .map(field => [field, row[field] === '' ? null : numberCell(row[field])]));
    if (row.source !== 'historical' || !row.reference?.trim() || !Number.isFinite(timeMs) ||
        (row[speedField] !== '' && (numeric[speedField] === null || numeric[speedField] < 0 || numeric[speedField] > 1000)) ||
        (row.pressureAltitudeFt !== '' && (numeric.pressureAltitudeFt === null ||
          numeric.pressureAltitudeFt < -2000 || numeric.pressureAltitudeFt > 70000)) ||
        (row.pitchDeg !== '' && (numeric.pitchDeg === null || Math.abs(numeric.pitchDeg) > 180)) ||
        (row.rollDeg !== '' && (numeric.rollDeg === null || Math.abs(numeric.rollDeg) > 180))) {
      issues.push(issue('corrupt', `Historical row ${index + 2} has invalid provenance or measurement`, index + 2, 'fault'));
      continue;
    }
    samples.push({ source: 'historical', bootId: 0, timeMs, row: index + 2,
      physics: null, position: samples.length,
      historical: { reference: row.reference, aircraft: row.aircraft ?? '',
        timeText: row.time,
        notes: row.notes ?? '', speedBasis: speedField === 'speedComputedKt' ?
          'recorded computed airspeed' : 'recorded calibrated airspeed (CAS)', ...numeric },
      t: { seq: samples.length, ms: null, state: null,
        speed: numeric[speedField], altitude: numeric.pressureAltitudeFt,
        pitch: numeric.pitchDeg, roll: numeric.rollDeg,
        aoa: null, vs: null, recovery: null, sensorValid: null,
        calibrated: null, killed: null, errors: null, drops: null } });
  }
  return { format: 'historical-csv', samples, issues, controls: [],
    metadata: { speedBasis: speedField === 'speedComputedKt' ?
      'recorded computed airspeed' : 'recorded calibrated airspeed (CAS)',
      altitudeBasis: 'recorded pressure altitude', prediction: 'unsupported' } };
}

function parseRawV1(text) {
  const samples = [], issues = [], controls = [];
  let identity = null;
  const lines = text.split(/\r?\n/);
  if (lines.length > MAX_RECORDS * 4) throw new Error('Import has too many lines');
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    if (!raw.trim()) continue;
    if (samples.length >= MAX_RECORDS) throw new Error(`Import exceeds ${MAX_RECORDS} records`);
    const parsed = parseLine(raw, { legacy: true });
    if (!parsed) {
      issues.push(issue('corrupt', `Line ${index + 1} is not a valid v1/v2 frame`, index + 1, 'fault'));
      continue;
    }
    if (parsed.type === 'I') identity = parsed;
    else if (parsed.type === 'T') {
      if (!identity) {
        issues.push(issue('orphan', `Telemetry line ${index + 1} precedes identity`, index + 1, 'fault'));
        continue;
      }
      samples.push({ t: parsed, timeMs: null, source: 'raw-v1',
        bootId: identity.bootId, physics: null, position: samples.length, row: index + 1 });
    } else controls.push({ type: parsed.type, id: parsed.id,
      verb: parsed.verb ?? parsed.code, row: index + 1 });
  }
  return { format: 'raw-v1', samples, issues, controls };
}

export function parseFlightLog(text, filename = '') {
  if (typeof text !== 'string') throw new TypeError('log text required');
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES)
    throw new Error(`Import exceeds ${MAX_IMPORT_BYTES / 1048576} MiB`);
  const first = text.replace(/^\uFEFF/, '').trimStart();
  const header = first.split(/\r?\n/,1)[0];
  const log = first.startsWith('bootId,') || first.startsWith('"bootId",') ?
    parseOnboardCsv(first) : /(?:^|\n)H,1,/.test(first.slice(0,4096)) ? parseOnboardRaw(first) :
      header.includes('trueAirspeedKt') && header.includes('altitudeMslFt') ? parseMsfsCsv(first) :
      header.includes('speedCasKt') || header.includes('speedComputedKt') ? parseHistoricalCsv(first) :
      first.startsWith('time,') || first.startsWith('"time",') || filename.toLowerCase().endsWith('.csv') ?
        parseRecorderCsv(first) : parseRawV1(first);
  if (!log.samples.length) throw new Error('No valid telemetry records found');
  return analyzeFlightLog(log);
}

function physicsComparison(previous, sample) {
  if (!previous?.physics || !sample.physics || previous.source !== 'simulation' ||
      sample.source !== 'simulation' || previous.bootId !== sample.bootId ||
      !previous.t.sensorValid || !sample.t.sensorValid ||
      !previous.t.calibrated || !sample.t.calibrated ||
      previous.physics.groundContact || sample.physics.groundContact) return null;
  const dt = (sample.timeMs - previous.timeMs) / 1000;
  if (!(dt >= 0.01 && dt <= 0.5)) return null;
  try {
    const predicted = stepFlight({ speedKt: previous.physics.speedKt ?? previous.t.speed,
      altitudeFt: previous.physics.altitudeFt ?? previous.t.altitude,
      gammaDeg: previous.physics.flightPathDeg },
      { pitchDeg: previous.t.pitch, bankDeg: previous.t.roll,
        throttle: previous.t.throttle }, dt);
    return { predictedSpeedKt: predicted.speedKt,
      predictedAltitudeFt: predicted.altitudeFt,
      speedResidualKt: sample.t.speed - predicted.speedKt,
      altitudeResidualFt: sample.t.altitude - predicted.altitudeFt,
      dtSeconds: dt };
  } catch { return null; }
}

export function analyzeFlightLog(log) {
  const samples = log.samples.map(sample => ({ ...sample }));
  const issues = [...log.issues];
  const events = [];
  let previous = null, segments = 0, predicted = 0, missing = 0;
  for (const sample of samples) {
    const t = sample.t;
    const changed = !previous || sample.source !== previous.source || sample.bootId !== previous.bootId;
    if (changed) {
      segments++;
      events.push(issue('session', `${sample.source} Â· boot ${sample.bootId}`, sample.position, 'info'));
      if (!['historical','msfs'].includes(sample.source) && (!t.sensorValid || !t.calibrated))
        events.push(issue('sensor', 'IMU invalid at session start', sample.position, 'fault'));
      if (sample.onboard?.flags)
        events.push(issue('onboard-flags', `RAM log initial flags 0x${sample.onboard.flags.toString(16)}`,
          sample.position, sample.onboard.flags & 3 ? 'fault' : 'info'));
    } else {
      const delta = (t.seq - previous.t.seq) >>> 0;
      if (delta === 0) issues.push(issue('duplicate', `Sequence ${t.seq} repeated`, sample.position));
      else if (delta >= 0x80000000) issues.push(issue('order', `Sequence ${t.seq} moved backward`, sample.position, 'fault'));
      else if (delta > 1) {
        missing += delta - 1;
        issues.push(issue('missing', `${delta - 1} telemetry sequence(s) missing`, sample.position));
      }
      if (sample.timeMs !== null && previous.timeMs !== null && sample.timeMs < previous.timeMs)
        issues.push(issue('time-order', 'Recorder timestamp moved backward', sample.position));
      if (!['historical','msfs'].includes(sample.source) &&
          (previous.t.sensorValid !== t.sensorValid || previous.t.calibrated !== t.calibrated))
        events.push(issue('sensor', `IMU ${t.sensorValid && t.calibrated ? 'valid' : 'invalid'}`, sample.position,
          t.sensorValid && t.calibrated ? 'info' : 'fault'));
      if (!['historical','msfs'].includes(sample.source) && previous.t.killed !== t.killed)
        events.push(issue('switch', t.killed ? 'Physical switch killed' : 'Physical switch enabled', sample.position));
      if (previous.t.recovery !== t.recovery)
        events.push(issue('recovery', `Recovery phase ${t.recovery}`, sample.position,
          t.recovery >= 2 ? 'warning' : 'info'));
      if (t.errors > previous.t.errors)
        events.push(issue('device-errors', `Device error count +${t.errors - previous.t.errors}`, sample.position));
      if (t.drops > previous.t.drops)
        events.push(issue('device-drops', `Device drop count +${t.drops - previous.t.drops}`, sample.position));
      if (sample.onboard && (sample.onboard.kind === 1 ||
          sample.onboard.flags !== previous.onboard?.flags))
        events.push(issue('onboard-flags', `RAM log flags 0x${sample.onboard.flags.toString(16)}${sample.onboard.kind ? ' Â· transition' : ''}`,
          sample.position, sample.onboard.flags & 3 ? 'fault' : 'info'));
      sample.comparison = physicsComparison(previous, sample);
      if (sample.comparison) predicted++;
    }
    previous = sample;
  }
  const firstTime = samples.find(sample => sample.timeMs !== null)?.timeMs;
  const lastTime = [...samples].reverse().find(sample => sample.timeMs !== null)?.timeMs;
  const historicalChannels = log.format === 'historical-csv' ? [
    ['speed', log.metadata.speedBasis === 'recorded computed airspeed' ? 'Airspeed Comp' : 'Airspeed CAS', 'kt'],
    ['altitude', 'Altitude Press', 'ft'],
    ['pitch', 'Pitch', 'Â°'],
    ['roll', 'Roll', 'Â°'],
  ].map(([key, label, unit]) => {
    const observations = samples.filter(sample => Number.isFinite(sample.t[key]))
      .map(sample => ({ value: sample.t[key], timeMs: sample.timeMs }));
    const values = observations.map(observation => observation.value);
    const intervalsMs = observations.slice(1).map((observation, index) =>
      observation.timeMs - observations[index].timeMs).filter(interval => interval >= 0)
      .sort((a, b) => a - b);
    const middle = Math.floor(intervalsMs.length / 2);
    return { key, label, unit, observed: values.length, blank: samples.length - values.length,
      min: values.length ? Math.min(...values) : null,
      max: values.length ? Math.max(...values) : null,
      first: values[0] ?? null, last: values.at(-1) ?? null,
      delta: values.length ? Number((values.at(-1) - values[0]).toFixed(6)) : null,
      medianIntervalMs: intervalsMs.length ? intervalsMs.length % 2 ? intervalsMs[middle] :
        (intervalsMs[middle - 1] + intervalsMs[middle]) / 2 : null,
      maxIntervalMs: intervalsMs.at(-1) ?? null };
  }) : null;
  return { ...log, samples, issues, events, summary: { records: samples.length,
    segments, missing, issues: issues.length, events: events.length,
    predictions: predicted, durationMs: firstTime !== undefined && lastTime !== undefined ?
      Math.max(0, lastTime - firstTime) : null,
    historicalChannels } };
}

export const RECORDER_TELEMETRY_FIELDS = telemetryFields;
