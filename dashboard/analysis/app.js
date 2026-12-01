import { parseFlightLog, MAX_IMPORT_BYTES } from './log.js';

// Offline inspection only. This module has no serial, DeviceClient or command import.
const $ = id => document.getElementById(id);
let report = null, fileName = '', index = 0, playing = false, lastFrame = 0, fraction = 0;
let recordsPerSecond = 1;
const color = token => getComputedStyle(document.documentElement).getPropertyValue(token).trim();
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fmt = (value, digits = 1) => finite(value) ? value.toFixed(digits) : '—';
const text = (id, value) => { const el = $(id); if (el.textContent !== String(value)) el.textContent = String(value); };

function message(value, error = false) {
  text('message', value);
  $('message').classList.toggle('error', error);
}

function download(name, content, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function cadence(samples) {
  const gaps = [];
  for (let i = 1; i < Math.min(samples.length, 300); i++) {
    const a = samples[i - 1], b = samples[i];
    if (a.bootId !== b.bootId || a.source !== b.source) continue;
    const delta = a.timeMs !== null && b.timeMs !== null ? b.timeMs - a.timeMs :
      a.t.ms !== null && b.t.ms !== null ? (b.t.ms - a.t.ms + 0x100000000) % 0x100000000 : null;
    if (delta !== null && delta >= 10 && delta <= 10000) gaps.push(delta);
  }
  if (!gaps.length) return 1;
  gaps.sort((a,b) => a-b);
  return Math.max(0.5, Math.min(100, 1000 / gaps[Math.floor(gaps.length / 2)]));
}

function detail(label, value) {
  const wrap = document.createElement('div');
  const term = document.createElement('dt'); term.textContent = label;
  const data = document.createElement('dd'); data.textContent = value;
  wrap.append(term, data);
  $('record-detail').append(wrap);
}

function select(next) {
  if (!report) return;
  index = Math.max(0, Math.min(report.samples.length - 1, Math.round(next)));
  const sample = report.samples[index], t = sample.t;
  $('scrubber').value = String(index);
  text('position', `${index + 1} / ${report.samples.length}`);
  $('chart-cursor').hidden = false;
  const chartWidth = Math.max(300, $('chart-wrap').clientWidth);
  $('chart-cursor').style.left = `${(72 + (report.samples.length === 1 ? 0 : index/(report.samples.length-1))*(chartWidth-90))/chartWidth*100}%`;
  $('record-detail').replaceChildren();
  detail('Record', `${index + 1} · row/line ${sample.row}`);
  detail('Source', sample.source);
  detail('Boot', sample.source === 'historical' ? 'Not applicable' : String(sample.bootId));
  detail('Time', sample.historical?.timeText ?? sample.msfs?.timeText ?? (sample.timeMs === null ?
    `uptime ${t.ms ?? '—'} ms` : new Date(sample.timeMs).toISOString()));
  if (sample.historical) {
    detail('Recorded airspeed', `${fmt(t.speed)} kt · ${sample.historical.speedBasis}`);
    detail('Recorded pressure altitude', `${fmt(t.altitude)} ft`);
    detail('Recorded pitch / bank', `${fmt(t.pitch)}° / ${fmt(t.roll)}°`);
    detail('Aircraft', sample.historical.aircraft || 'Not supplied');
  } else if (sample.msfs) {
    detail('Simulator', 'Microsoft Flight Simulator');
    detail('Aircraft', sample.msfs.aircraft || 'Not supplied');
    detail('Simulated true airspeed', `${fmt(t.speed)} kt`);
    detail('Simulated MSL altitude', `${fmt(t.altitude)} ft`);
    detail('Simulated pitch / bank', `${fmt(t.pitch)}° / ${fmt(t.roll)}°`);
    detail('Simulated vertical speed', `${fmt(t.vs)} ft/min`);
    detail('Simulated angle of attack', `${fmt(t.aoa)}°`);
  } else if (sample.onboard) {
    detail('State / kind', `${t.state} / ${sample.onboard.kind ? 'transition' : 'periodic'}`);
    detail('Flags', `0x${sample.onboard.flags.toString(16)} · volatile RAM`);
    detail('IMU pitch / bank', `${fmt(t.pitch)}° / ${fmt(t.roll)}°`);
    detail('Raw acceleration', `${fmt(sample.onboard.ax,3)}, ${fmt(sample.onboard.ay,3)}, ${fmt(sample.onboard.az,3)} g`);
    detail('Raw angular rates', `${fmt(sample.onboard.gx,2)}, ${fmt(sample.onboard.gy,2)}, ${fmt(sample.onboard.gz,2)} °/s`);
    if (sample.onboard.version === 2) {
      const pulse = us => us ? `${us} µs` : 'off';
      detail('Servo target', `${fmt(sample.onboard.targetDeg)}°`);
      detail('Servo pulses L / R', `${pulse(sample.onboard.leftUs)} / ${pulse(sample.onboard.rightUs)}`);
    } else {
      detail('Virtual speed / altitude', `${fmt(t.speed)} kt / ${fmt(t.altitude)} ft`);
      detail('Virtual vertical speed', `${fmt(t.vs)} ft/min`);
    }
  } else {
    detail('Sequence / uptime', `${t.seq} / ${t.ms} ms`);
    detail('State / recovery', `${t.state} / ${t.recovery}`);
    detail('IMU health', t.sensorValid && t.calibrated ? 'Valid and calibrated' : 'Invalid or uncalibrated');
    detail('Physical switch', t.killed ? 'Killed' : 'Enabled');
    detail('IMU pitch / bank', t.sensorValid && t.calibrated ? `${fmt(t.pitch)}° / ${fmt(t.roll)}°` : 'Unavailable');
    detail('Derived AoA', t.sensorValid && t.calibrated ? `${fmt(t.aoa)}°` : 'Unavailable');
    detail('Virtual speed / altitude', `${fmt(t.speed)} kt / ${fmt(t.altitude)} ft`);
    detail('Virtual vertical speed', `${fmt(t.vs)} ft/min`);
    detail('Device drops / errors', `${t.drops} / ${t.errors}`);
  }
  if (sample.diagnostics) {
    const d = sample.diagnostics;
    if (finite(d.specificEnergyJPerKg)) detail('Specific energy', `${fmt(d.specificEnergyJPerKg / 1000, 2)} kJ/kg`);
    if (finite(d.netSpecificPowerWPerKg)) detail('Net specific power', `${fmt(d.netSpecificPowerWPerKg, 2)} W/kg`);
    if (finite(d.pitchSurfaceCommand)) detail('Pitch surface command', fmt(d.pitchSurfaceCommand, 3));
    if (finite(d.rollSurfaceCommand)) detail('Roll surface command', fmt(d.rollSurfaceCommand, 3));
    if (finite(d.pitchMomentNm)) detail('Pitch moment', `${fmt(d.pitchMomentNm, 1)} N·m`);
    if (finite(d.rollMomentNm)) detail('Roll moment', `${fmt(d.rollMomentNm, 1)} N·m`);
  }
  const provenance = $('provenance'); provenance.replaceChildren();
  const notes = sample.historical ? [
    `Official-source reference: ${sample.historical.reference}`,
    `Speed basis: ${sample.historical.speedBasis}; altitude basis: recorded pressure altitude. These are not ASRACS virtual airspeed or geometric height.`,
    sample.historical.notes || 'Missing channels remain unavailable; no values are inferred.',
  ] : sample.msfs ? [
    'Microsoft Flight Simulator export. All values are simulated, not aircraft measurements or ASRACS device telemetry.',
    'True airspeed and MSL altitude retain their simulator bases. Pitch and bank must be exported as normalized +nose-up / +right-roll degrees.',
    'Blank source cells remain unavailable. No generic-aircraft prediction is made for this recording.',
  ] : sample.onboard ? [
    'Onboard RAM log: volatile 256-record ring. Raw accelerations are in g; angular rates in degrees per second.',
    sample.onboard.version === 2
      ? 'Servo rig log (0.8+): pitch/bank are filtered IMU estimates of the model on its dowel; target and pulse widths are what the servo controller commanded. The rig has no flight model.'
      : 'Pitch/bank are filtered IMU estimates. Speed, altitude and vertical speed are virtual values; no airdata or altimeter was fitted.',
    `Flags: 0x${sample.onboard.flags.toString(16)}. Missing channels are not reconstructed as telemetry.`,
  ] : [
    sample.source === 'serial'
      ? 'Connected recording. Pitch is measured by the rig IMU; from 0.8 bank, rates, AoA, speed and altitude come from the browser flight engine (0.7 recordings also measured bank).'
      : `${sample.source} recording. Pitch/bank/rates come from a synthetic IMU; speed and altitude are virtual.`,
    sample.physics ? 'Tagged browser generic fixed-wing simulation. Coefficients are illustrative and not MQ-9 performance data.' :
      sample.model ? `Onboard illustrative model sidecar. Confidence ${fmt(sample.model.confidence,2)}; flags ${sample.model.flags}; age ${sample.model.ageMs} ms. This is not aircraft ground truth.` :
      'No compatible synthetic physics record is available for a model comparison.',
  ];
  for (const note of notes) { const p = document.createElement('p'); p.textContent = note; provenance.append(p); }
  const prediction = $('prediction');
  prediction.textContent = sample.comparison ?
    `Illustrative one-step prediction (${fmt(sample.comparison.dtSeconds,3)} s): speed residual ${fmt(sample.comparison.speedResidualKt,3)} kt; altitude residual ${fmt(sample.comparison.altitudeResidualFt,3)} ft. This is a same-model consistency check, not independent aircraft ground truth.` :
    sample.msfs ? 'Physics comparison unavailable for simulator export. MSFS values are kept separate from the generic ASRACS browser model.' :
    'Physics comparison unavailable for this record. It is limited to consecutive, valid browser synthetic rows with a documented generic model and 10–500 ms spacing.';
}

function findingList(id, findings) {
  const list = $(id); list.replaceChildren();
  const limit = 200;
  for (const item of findings.slice(0, limit)) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = item.detail;
    button.className = item.severity;
    const lineFinding = id === 'issue-list' && ['corrupt','orphan','physics-invalid'].includes(item.kind);
    if (!lineFinding && Number.isInteger(item.at) && item.at >= 0 && item.at < report.samples.length)
      button.addEventListener('click', () => select(item.at));
    else button.disabled = true;
    const where = document.createElement('small'); where.textContent = `#${item.at}`;
    li.append(button, where); list.append(li);
  }
  if (findings.length > limit) {
    const li = document.createElement('li'); li.textContent = `${findings.length - limit} more findings are included in JSON export.`; list.append(li);
  }
}

function drawChart() {
  if (!report) return;
  const canvas = $('chart'), box = $('chart-wrap');
  const width = Math.max(300, box.clientWidth), height = Math.max(250, box.clientHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,width,height);
  const tracks = [
    { name: 'Speed', unit: 'kt', key: 'speed', token: '--speed', valid: () => true },
    { name: 'Altitude', unit: 'ft', key: 'altitude', token: '--alt', valid: () => true },
    { name: 'Pitch', unit: '°', key: 'pitch', token: '--pitch', valid: sample =>
      ['historical','msfs'].includes(sample.source) || sample.t.sensorValid && sample.t.calibrated },
    report.format === 'historical-csv' ?
      { name: 'Roll', unit: '°', key: 'roll', token: '--aoa', valid: () => true } :
      { name: 'AoA', unit: '°', key: 'aoa', token: '--aoa', valid: sample =>
        sample.source === 'msfs' || sample.t.sensorValid && sample.t.calibrated },
  ];
  const left = 72, right = 18, top = 13, rowHeight = (height - 24) / tracks.length;
  const count = report.samples.length;
  for (let row = 0; row < tracks.length; row++) {
    const track = tracks[row], y0 = top + row * rowHeight, y1 = y0 + rowHeight;
    ctx.strokeStyle = color('--line'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(left,y1); ctx.lineTo(width-right,y1); ctx.stroke();
    const values = report.samples.filter(track.valid).map(sample => sample.t[track.key]).filter(finite);
    const min = values.length ? Math.min(...values.slice(0,10000)) : 0;
    const max = values.length ? Math.max(...values.slice(0,10000)) : 1;
    // Remaining values are scanned without argument-list expansion for large logs.
    let lo = min, hi = max;
    for (let i = 10000; i < values.length; i++) { lo = Math.min(lo,values[i]); hi = Math.max(hi,values[i]); }
    const pad = Math.max((hi-lo)*0.12, track.key === 'altitude' ? 5 : 1);
    lo -= pad; hi += pad;
    ctx.fillStyle = color('--muted'); ctx.font = '12px Barlow, sans-serif';
    ctx.fillText(track.name,8,y0+17);
    ctx.fillText(`${fmt(hi,0)} ${track.unit}`,8,y0+32);
    ctx.fillText(fmt(lo,0),8,y1-7);
    ctx.strokeStyle = color(track.token); ctx.lineWidth = 1.8;
    ctx.beginPath(); let active = false;
    for (let i = 0; i < count; i++) {
      const sample = report.samples[i], value = sample.t[track.key];
      if (!track.valid(sample) || !finite(value)) { active = false; continue; }
      const x = left + (count === 1 ? 0 : i/(count-1))*(width-left-right);
      const y = y1-8 - (value-lo)/(hi-lo)*(rowHeight-25);
      if (!active) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      active = true;
    }
    ctx.stroke();
    if (['historical-csv','msfs-csv'].includes(report.format) && count <= 5000) {
      ctx.fillStyle = color(track.token);
      for (let i = 0; i < count; i++) {
        const sample = report.samples[i], value = sample.t[track.key];
        if (!finite(value)) continue;
        const x = left + (count === 1 ? 0 : i/(count-1))*(width-left-right);
        const y = y1-8 - (value-lo)/(hi-lo)*(rowHeight-25);
        ctx.beginPath(); ctx.arc(x,y,2,0,Math.PI*2); ctx.fill();
      }
    }
  }
  ctx.strokeStyle = color('--line'); ctx.setLineDash([3,5]);
  for (let i = 1; i < count; i++) if (report.samples[i].bootId !== report.samples[i-1].bootId ||
      report.samples[i].source !== report.samples[i-1].source) {
    const x = left + i/(count-1)*(width-left-right);
    ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,height); ctx.stroke();
  }
  ctx.setLineDash([]);
  // Cursor uses the same plot x range as the traces.
  $('chart-cursor').style.left = `${(left + (count === 1 ? 0 : index/(count-1))*(width-left-right))/width*100}%`;
}

function renderHistoricalChannels(channels) {
  const section = $('historical-summary');
  const body = $('historical-channel-rows');
  body.replaceChildren();
  section.hidden = !channels;
  if (!channels) return;
  const number = value => value === null ? '—' : new Intl.NumberFormat(undefined,
    { maximumFractionDigits: 6 }).format(value);
  const interval = ms => ms === null ? '—' : `${number(ms / 1000)} s`;
  for (const channel of channels) {
    const row = document.createElement('tr');
    const cells = [
      channel.label,
      `${number(channel.observed)} / ${number(channel.blank)}`,
      `${number(channel.min)}–${number(channel.max)} ${channel.unit}`,
      `${interval(channel.medianIntervalMs)} / ${interval(channel.maxIntervalMs)}`,
      `${number(channel.first)} → ${number(channel.last)} ${channel.unit}`,
      `${channel.delta > 0 ? '+' : ''}${number(channel.delta)} ${channel.unit}`,
    ];
    for (const [index, value] of cells.entries()) {
      const cell = document.createElement(index ? 'td' : 'th');
      if (!index) cell.scope = 'row';
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  }
}

function load(reportValue, name) {
  report = reportValue; fileName = name; index = 0; fraction = 0; playing = false;
  text('play-button','Play');
  recordsPerSecond = cadence(report.samples);
  $('workspace').hidden = false;
  $('scrubber').max = String(report.samples.length - 1);
  text('summary-file', name);
  text('summary-format', report.format.replaceAll('-', ' '));
  text('legend-fourth', report.format === 'historical-csv' ? 'Roll' : 'AoA');
  text('summary-records', report.summary.records.toLocaleString());
  text('summary-sessions', report.summary.segments);
  text('summary-missing', report.summary.missing.toLocaleString());
  text('summary-issues', report.summary.issues.toLocaleString());
  renderHistoricalChannels(report.summary.historicalChannels);
  text('event-count', `${report.events.length} events`);
  text('issue-count', `${report.issues.length} findings`);
  text('chart-note', report.format === 'historical-csv' ?
    `Record order. Speed is ${report.metadata.speedBasis}; altitude is recorded pressure altitude. Missing channels remain gaps.` :
    report.format === 'msfs-csv' ?
      'Record order. Microsoft Flight Simulator values are simulated true airspeed, MSL altitude, normalized attitude and angle of attack. Blank cells remain gaps.' :
      'Record order. Dashed boundaries mark source or boot changes. Sensor-invalid samples create gaps in attitude traces.');
  findingList('event-list', report.events);
  findingList('issue-list', report.issues);
  drawChart(); select(0);
  message(`Loaded ${report.samples.length.toLocaleString()} records from ${name}. Analysis is local and read only.`);
}

async function readFile(file) {
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) { message('File exceeds the 16 MiB import limit.', true); return; }
  try {
    const value = parseFlightLog(await file.text(), file.name);
    load(value, file.name);
  } catch (error) { message(`Import rejected: ${error.message}`, true); }
}

$('file-input').addEventListener('change', event => void readFile(event.target.files?.[0]));
const zone = $('drop-zone');
zone.addEventListener('dragover', event => { event.preventDefault(); zone.classList.add('drag-over'); });
zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
zone.addEventListener('drop', event => {
  event.preventDefault(); zone.classList.remove('drag-over');
  void readFile(event.dataTransfer?.files?.[0]);
});
$('scrubber').addEventListener('input', event => { playing = false; text('play-button','Play'); select(Number(event.target.value)); });
$('play-button').addEventListener('click', () => {
  if (!report) return;
  if (index >= report.samples.length - 1) select(0);
  playing = !playing; lastFrame = performance.now(); text('play-button',playing ? 'Pause' : 'Play');
});
$('chart').addEventListener('click', event => {
  if (!report) return;
  const box = $('chart').getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (event.clientX-box.left-72)/(box.width-90)));
  select(ratio*(report.samples.length-1));
});
$('export-json').addEventListener('click', () => {
  if (!report) return;
  download(`${fileName.replace(/\.[^.]+$/,'')}-analysis.json`,
    JSON.stringify({ sourceFile: fileName, generatedAt: new Date().toISOString(), ...report }, null, 2),
    'application/json');
});
$('export-events').addEventListener('click', () => {
  if (!report) return;
  const quote = value => `"${String(value ?? '').replaceAll('"','""')}"`;
  const lines = ['category,kind,severity,position,detail',
    ...report.events.map(item => ['event',item.kind,item.severity,item.at,item.detail].map(quote).join(',')),
    ...report.issues.map(item => ['integrity',item.kind,item.severity,item.at,item.detail].map(quote).join(','))];
  download(`${fileName.replace(/\.[^.]+$/,'')}-events.csv`, lines.join('\r\n')+'\r\n', 'text/csv');
});
new ResizeObserver(() => drawChart()).observe($('chart-wrap'));
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', drawChart);

function frame(time) {
  if (playing && report) {
    fraction += Math.min(0.25,(time-lastFrame)/1000) * recordsPerSecond * Number($('play-rate').value);
    if (fraction >= 1) { select(index + Math.floor(fraction)); fraction %= 1; }
    if (index >= report.samples.length - 1) { playing = false; text('play-button','Play'); }
  }
  lastFrame = time;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
