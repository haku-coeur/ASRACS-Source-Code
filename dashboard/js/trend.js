// ASCS three-strip trend drawing, adapted to ASRACS protocol data and validity.
// Sensor faults and telemetry gaps break lines; source/boot changes clear history.
export const WINDOW_MS = 20_000;
// The engine reports at 50 Hz: the 20 s window plus its 1 s margin is 1,050
// samples. (512 kept only about 10 s, so the lines filled half the plot.)
const MAX_SAMPLES = 1200;
const GAP_MS = 450;

const PLOTS = [
  {
    share: 0.48, min: -5, max: 25, grid: [0, 10, 20],
    series: [
      { field: 'aoa', name: 'AoA · derived', color: 'series-1', width: 2, unit: '°' },
      { field: 'targetAoa', name: 'Target · virtual', color: 'series-3', width: 1.5, unit: '°', dash: [5, 4] },
    ],
    lines: [
      { value: 12, label: '12° warning · educational', color: 'caution' },
      { value: 15, label: '15° stall · educational', color: 'critical' },
    ],
  },
  {
    share: 0.26, min: -45, max: 45, grid: [-40, 0, 40],
    series: [
      { field: 'pitch', name: 'Pitch · IMU', color: 'series-4', width: 2, unit: '°' },
      { field: 'roll', name: 'Bank · IMU', color: 'series-5', width: 2, unit: '°' },
    ],
    lines: [],
  },
  {
    share: 0.26, auto: true, minSpan: 400,
    series: [{ field: 'altitude', name: 'Altitude · virtual', color: 'series-6', width: 2, unit: ' ft' }],
    lines: [],
  },
];
export const TREND_SERIES = PLOTS.flatMap(plot => plot.series);
export const formatSeries = (series, value) => value === null || !Number.isFinite(value)
  ? 'unavailable' : series.unit === ' ft'
    ? `${Math.round(value).toLocaleString('en-US')} ft`
    : `${value.toFixed(1)}°`;

export class TrendHistory {
  constructor() { this.reset(); }
  reset() { this.samples = []; this.source = null; this.bootId = null; }
  add(record) {
    const { time, source, bootId } = record;
    if (!Number.isFinite(time)) throw new TypeError('Trend time must be finite');
    if (this.source !== null && (source !== this.source || bootId !== this.bootId)) this.reset();
    this.source = source;
    this.bootId = bootId;
    const valid = record.valid !== false;
    const sensorValid = valid && record.sensorValid !== false;
    const targetPitch = Number.isFinite(record.demandPitch) ? record.demandPitch : record.targetPitch;
    this.samples.push({
      time, source, bootId, profile: record.profile ?? null,
      aoa: sensorValid && Number.isFinite(record.aoa) ? record.aoa : null,
      targetAoa: sensorValid && Number.isFinite(targetPitch) && Number.isFinite(record.gamma)
        ? targetPitch - record.gamma : null,
      pitch: sensorValid && Number.isFinite(record.pitch) ? record.pitch : null,
      roll: sensorValid && Number.isFinite(record.roll) ? record.roll : null,
      altitude: valid && Number.isFinite(record.altitude) ? record.altitude : null,
    });
    while (this.samples.length > MAX_SAMPLES || (this.samples.length && time - this.samples[0].time > WINDOW_MS + 1000)) this.samples.shift();
  }
}

export class TrendPlot {
  constructor(canvas, tooltip, history) {
    this.canvas = canvas;
    this.tooltip = tooltip;
    this.history = history;
    this.ctx = canvas.getContext('2d');
    this.hoverX = null;
    this.lastDraw = 0;
    this.colors = {};
    this.buildLegend();
    this.refreshColors();
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('pointermove', event => {
      this.hoverX = event.clientX - canvas.getBoundingClientRect().left;
      this.draw(true);
    });
    canvas.addEventListener('pointerleave', () => {
      this.hoverX = null;
      tooltip.hidden = true;
      this.draw(true);
    });
    this.resize();
  }

  buildLegend() {
    this.legendValues = [];
    const legend = document.getElementById('legend');
    if (!legend) return;
    legend.replaceChildren(...TREND_SERIES.map(series => {
      const item = document.createElement('span');
      item.className = 'legend-item';
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.setProperty('--swatch', `var(--${series.color})`);
      const value = document.createElement('b');
      value.textContent = '–';
      this.legendValues.push({ series, value });
      item.append(swatch, document.createTextNode(series.name), value);
      return item;
    }));
  }

  refreshColors() {
    const style = getComputedStyle(this.canvas);
    const names = ['series-1', 'series-3', 'series-4', 'series-5', 'series-6', 'caution', 'critical', 'ink-2', 'ink-3', 'grid'];
    this.colors = Object.fromEntries(names.map(name => [name, style.getPropertyValue(`--${name}`).trim()]));
    this.lastDraw = 0;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw(true);
  }

  range(plot) {
    if (!plot.auto) return { min: plot.min, max: plot.max, grid: plot.grid };
    const values = this.history.samples.map(sample => sample.altitude).filter(Number.isFinite);
    let low = values.length ? Math.min(...values) : 0;
    let high = values.length ? Math.max(...values) : 0;
    const pad = Math.max((plot.minSpan - (high - low)) / 2, (high - low) * 0.1);
    low = Math.max(0, Math.floor((low - pad) / 100) * 100);
    high = Math.max(low + plot.minSpan, Math.ceil((high + pad) / 100) * 100);
    return { min: low, max: high, grid: [low, Math.round((low + high) / 200) * 100, high] };
  }

  draw(force = false) {
    const now = performance.now();
    if (!force && now - this.lastDraw < 33) return;
    this.lastDraw = now;
    const sample = this.history.samples.at(-1);
    for (const { series, value } of this.legendValues) {
      const number = sample?.[series.field];
      const label = Number.isFinite(number) ? formatSeries(series, number) : '–';
      if (value.textContent !== label) value.textContent = label;
    }
    const { ctx, colors: c } = this;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const left = 46, right = w - 8, axisH = 18, gap = 12;
    const usable = h - axisH - gap * (PLOTS.length - 1);
    const x = time => right - ((now - time) / WINDOW_MS) * (right - left);
    const frames = [];
    let top = 4;
    ctx.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';

    for (const plot of PLOTS) {
      const ph = usable * plot.share - 4;
      const { min, max, grid } = this.range(plot);
      const y = value => top + ((max - value) / (max - min)) * ph;
      frames.push({ top, ph });
      ctx.textAlign = 'right';
      for (const tick of grid) {
        ctx.fillStyle = c.grid;
        ctx.fillRect(left, Math.round(y(tick)), right - left, 1);
        ctx.fillStyle = c['ink-3'];
        ctx.fillText(plot.auto ? Math.round(tick).toLocaleString('en-US') : `${tick}°`, left - 6, y(tick));
      }
      for (const line of plot.lines) {
        ctx.strokeStyle = c[line.color];
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(left, y(line.value));
        ctx.lineTo(right, y(line.value));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = c['ink-2'];
        ctx.textAlign = 'left';
        ctx.fillText(line.label, left + 4, y(line.value) - 7);
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top - 2, right - left, ph + 4);
      ctx.clip();
      for (const series of plot.series) {
        ctx.strokeStyle = c[series.color];
        ctx.lineWidth = series.width;
        ctx.lineJoin = 'round';
        ctx.setLineDash(series.dash || []);
        ctx.beginPath();
        let prior = null;
        for (const sample of this.history.samples) {
          const value = sample[series.field];
          const px = x(sample.time);
          if (px < left - 4 || value === null) { prior = null; continue; }
          const py = y(value);
          if (prior && sample.time - prior.time <= GAP_MS) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
          prior = sample;
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
      top += ph + 4 + gap;
    }
    ctx.fillStyle = c['ink-3'];
    ctx.textAlign = 'center';
    const axisY = h - axisH / 2;
    for (let seconds = 20; seconds >= 0; seconds -= 5) {
      const px = right - (seconds / 20) * (right - left);
      ctx.fillText(seconds === 0 ? 'now' : `−${seconds} s`, Math.min(px, right - 12), axisY);
    }
    this.drawHover(left, right, frames, now, x);
  }

  drawHover(left, right, frames, now, x) {
    if (this.hoverX === null || this.hoverX < left || this.hoverX > right || !this.history.samples.length) {
      this.tooltip.hidden = true;
      return;
    }
    const time = now - ((right - this.hoverX) / (right - left)) * WINDOW_MS;
    const nearest = this.history.samples.reduce((best, sample) =>
      Math.abs(sample.time - time) < Math.abs(best.time - time) ? sample : best);
    const px = x(nearest.time);
    const last = frames[frames.length - 1];
    this.ctx.fillStyle = this.colors['ink-2'];
    this.ctx.fillRect(Math.round(px), frames[0].top, 1, last.top + last.ph - frames[0].top);
    const heading = document.createElement('div');
    heading.className = 'tt-time';
    heading.textContent = `${((now - nearest.time) / 1000).toFixed(1)} s ago · ${nearest.profile === 'physics' ? 'Flight physics' : nearest.source === 'simulation' ? 'Demo' : 'Connected'}`;
    const rows = TREND_SERIES.map(series => {
      const row = document.createElement('div');
      row.className = 'tt-row';
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.setProperty('--swatch', `var(--${series.color})`);
      const label = document.createElement('span');
      label.textContent = series.name;
      const value = document.createElement('b');
      value.textContent = formatSeries(series, nearest[series.field]);
      row.append(swatch, label, value);
      return row;
    });
    this.tooltip.replaceChildren(heading, ...rows);
    this.tooltip.hidden = false;
    const flip = px > this.canvas.clientWidth - 200;
    this.tooltip.style.left = `${flip ? px - 12 : px + 12}px`;
    this.tooltip.style.translate = flip ? '-100% 0' : '0 0';
  }
}
