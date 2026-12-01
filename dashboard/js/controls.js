// controls.js - adapted from the ASCS canvas tapes, vertical speed indicator and demo stick.
// Tapes and stick follow the finger 1:1, keep the grab
// offset, can be grabbed mid-animation, and hand their release velocity to a spring
// (Apple's "Designing Fluid Interfaces").
import { Spring, VelocityTracker, project, rubberband, prefersReducedMotion } from './spring.js';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const SLOP_PX = 6; // movement before a press becomes a drag
const FONT = '600 13px system-ui, -apple-system, "Segoe UI", sans-serif';

function cssColors(el, names) {
  const style = getComputedStyle(el);
  return Object.fromEntries(names.map((n) => [n, style.getPropertyValue(`--${n}`).trim()]));
}

function fitCanvas(canvas, ctx) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ---------------------------------------------------------------------------------------------
// A vertical tape. Higher values sit above; drag down to increase. A flick throws it and snaps
// to the nearest step; past the limits it rubber-bands.
//   follow: the tape shows a live value (altitude) except while you're setting it
export class Tape {
  constructor(root, opts) {
    this.root = root;
    this.o = opts;
    this.canvas = root.querySelector('canvas');
    this.slider = root.querySelector('.tape-gesture') ?? root;
    this.ctx = this.canvas.getContext('2d');
    this.readout = root.querySelector('.tape-readout');
    this.input = root.querySelector('.tape-input');
    this.spring = new Spring(opts.value, { response: 0.4, damping: 1 });
    this.tracker = new VelocityTracker();
    this.pointer = null;
    this.userDriven = false; // the shown value comes from you, not from the live feed
    this.userUntil = 0;
    this.enabled = false;
    this.valid = false;
    this.liveValue = null;
    this.draftHeld = false;
    this.keyDirty = false;
    this.error = root.querySelector('.tape-error');
    this.needle = root.querySelector('.speed-needle');
    this.speedArc = root.querySelector('.speed-arc-track');
    this.marks = {};
    this.lastDrawn = null;
    this.refreshColors();
    this.bindPointer();
    this.bindKeys();
    this.bindEditor();
    new ResizeObserver(() => {
      fitCanvas(this.canvas, this.ctx);
      this.lastDrawn = null;
    }).observe(this.canvas);
  }

  get value() {
    return clamp(Math.round(this.spring.value * 10) / 10, this.o.min, this.o.max);
  }

  // True while you're dragging, typing, or the tape is still settling from your input.
  get userActive() {
    return this.pointer !== null || !this.input.hidden || this.userDriven || this.draftHeld;
  }

  refreshColors() {
    this.colors = cssColors(this.root, ['ink', 'ink-2', 'ink-3', 'caution', 'critical', 'reference', 'accent', 'ground']);
    this.lastDrawn = null;
  }

  // Extra marks drawn on the tape, e.g. { vs, vls } for speed or { set } for altitude.
  setMarks(marks) {
    const changed = Object.keys(marks).length !== Object.keys(this.marks).length ||
      Object.keys(marks).some(k => !Number.isFinite(this.marks[k]) || Math.abs(this.marks[k] - marks[k]) > 0.05);
    if (changed) {
      this.marks = { ...marks };
      this.lastDrawn = null;
    }
  }

  // A live value (telemetry) or a scenario. Never fights your finger.
  feed(value, { immediate = false } = {}) {
    if (!Number.isFinite(value)) { this.invalidate(); return; }
    const wasValid = this.valid;
    this.valid = true;
    this.liveValue = value;
    if (this.userActive) return;
    if (immediate || !wasValid) this.spring.jump(value);
    else this.spring.configure({ damping: 1, response: 0.12 }).to(value);
  }

  touched() {
    if (!this.enabled || !this.valid) return;
    this.userDriven = true;
    this.userUntil = performance.now() + 700;
    this.o.onGrab?.();
  }

  setTarget(value, velocity) {
    this.userDriven = true;
    this.userUntil = performance.now() + 700;
    this.spring.to(clamp(value, this.o.min, this.o.max), velocity);
  }

  setEnabled(enabled) {
    this.enabled = !!enabled && this.valid;
    this.slider.setAttribute('aria-disabled', String(!this.enabled));
    this.readout.disabled = !this.enabled;
    this.input.disabled = !this.enabled;
    if (!this.enabled) {
      this.pointer = null;
      this.keyDirty = false;
      this.root.classList.remove('is-pressed');
      this.o.onPreview?.(null);
      if (!this.input.hidden) this.cancelEditor(false);
    }
  }

  invalidate() {
    this.valid = false;
    this.liveValue = null;
    this.draftHeld = false;
    this.userDriven = false;
    this.setEnabled(false);
    this.slider.removeAttribute('aria-valuenow');
    this.slider.setAttribute('aria-valuetext', 'Unavailable: telemetry is stale or disconnected');
    this.readout.textContent = '—';
    if (this.needle) this.needle.style.transform = 'rotate(-90deg)';
    if (this.speedArc) this.speedArc.style.strokeDasharray = '0 283';
    this.ctx.clearRect(0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
    this.lastDrawn = null;
  }

  clearDraft() {
    this.draftHeld = false;
    this.root.classList.remove('is-pending');
    // Let the ASCS release spring finish. The next live feed takes over after
    // its normal 700 ms handoff; an acknowledgement must not snap the tape.
    if (!this.userDriven && this.valid && Number.isFinite(this.liveValue))
      this.feed(this.liveValue);
  }

  commit(value, source) {
    if (!this.enabled || !this.valid) return false;
    const target = clamp(value, this.o.min, this.o.max);
    if (this.o.onCommit?.(target, source) === false) return false;
    this.draftHeld = true;
    this.root.classList.add('is-pending');
    return true;
  }

  cancelEditor(restoreFocus = true) {
    this.input.hidden = true;
    this.readout.hidden = false;
    this.error.hidden = true;
    this.error.textContent = '';
    this.input.removeAttribute('aria-invalid');
    if (restoreFocus) this.slider.focus();
  }

  bindPointer() {
    const el = this.root;
    el.addEventListener('pointerdown', (e) => {
      if (!this.enabled || !this.valid || e.target === this.input || e.button > 0) return;
      el.setPointerCapture(e.pointerId);
      this.spring.jump(this.spring.value); // grab it wherever it is on screen
      const position = this.o.axis === 'horizontal' ? e.clientX : e.clientY;
      this.pointer = { id: e.pointerId, y: position, startValue: this.spring.value, dragging: false, onReadout: e.target === this.readout };
      this.tracker.reset();
      this.tracker.add(this.spring.value);
      el.classList.add('is-pressed');
      this.touched();
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      if (!this.enabled) { this.pointer = null; return; }
      const position = this.o.axis === 'horizontal' ? e.clientX : e.clientY;
      if (!p.dragging) {
        if (Math.abs(position - p.y) < SLOP_PX) return;
        p.dragging = true;
        p.y = position; // start tracking from here so the tape doesn't jump
      }
      const { min, max, pxPerUnit, rubber } = this.o;
      const raw = p.startValue + (position - p.y) / pxPerUnit;
      let shown = raw;
      if (raw > max) shown = max + rubberband(raw - max, rubber);
      if (raw < min) shown = min - rubberband(min - raw, rubber);
      this.spring.jump(shown);
      this.tracker.add(raw);
      this.o.onPreview?.(clamp(Math.round(raw * 10) / 10, min, max));
    });
    const release = (e) => {
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      this.pointer = null;
      el.classList.remove('is-pressed');
      this.o.onPreview?.(null);
      if (!p.dragging) {
        if (p.onReadout && e.type === 'pointerup') this.openEditor();
        return;
      }
      if (!this.enabled || !this.valid) return;
      const { min, max, snap, flickSpeed } = this.o;
      const reduced = prefersReducedMotion();
      const v = this.tracker.velocity;
      const current = this.spring.value;
      let target;
      if (current > max) target = max;
      else if (current < min) target = min;
      else target = clamp(Math.round((current + project(v, 0.99)) / snap) * snap, min, max);
      const flicked = Math.abs(v) > flickSpeed;
      this.spring.configure({ damping: flicked && !reduced ? 0.85 : 1, response: 0.4 }).to(target, reduced ? 0 : v);
      this.commit(target, 'pointer');
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', (e) => {
      if (this.pointer?.id !== e.pointerId) return;
      this.pointer = null;
      el.classList.remove('is-pressed');
      this.o.onPreview?.(null);
      this.userDriven = false;
      if (!this.draftHeld && Number.isFinite(this.liveValue)) this.feed(this.liveValue, { immediate: true });
    });
  }

  bindKeys() {
    this.root.addEventListener('keydown', (e) => {
      if (e.target === this.input) return;
      if (!this.enabled || !this.valid || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        this.openEditor();
        return;
      }
      const { small, large } = this.o.keySteps;
      const steps = { ArrowUp: small, ArrowDown: -small, PageUp: large, PageDown: -large };
      if (this.o.axis === 'horizontal') {
        steps.ArrowRight = small;
        steps.ArrowLeft = -small;
      }
      const base = this.userActive ? this.spring.target : Math.round(this.spring.value / small) * small;
      let target;
      if (e.key in steps) target = base + steps[e.key] * (e.shiftKey && Math.abs(steps[e.key]) === small ? large / small : 1);
      else if (e.key === 'Home') target = this.o.min;
      else if (e.key === 'End') target = this.o.max;
      else return;
      e.preventDefault();
      this.touched();
      this.spring.configure({ damping: 1, response: 0.3 });
      this.setTarget(target);
      this.keyDirty = true;
      this.o.onPreview?.(clamp(target, this.o.min, this.o.max));
    });
    this.root.addEventListener('keyup', (e) => {
      if (!this.keyDirty || !this.enabled || e.target === this.input) return;
      if (!['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) return;
      this.keyDirty = false;
      this.o.onPreview?.(null);
      this.commit(this.spring.target, 'keyboard');
    });
    this.root.addEventListener('focusout', (e) => {
      if (e.relatedTarget === this.input || !this.keyDirty) return;
      this.keyDirty = false;
      this.o.onPreview?.(null);
      this.commit(this.spring.target, 'keyboard');
    });
  }

  bindEditor() {
    this.readout.addEventListener('click', () => this.openEditor());
    const commit = (accept) => {
      if (this.input.hidden) return false;
      if (!accept) { this.cancelEditor(); return true; }
      if (!this.enabled) { this.cancelEditor(false); return false; }
      const raw = this.input.value.trim();
      const value = raw === '' ? NaN : Number(raw.replace(/,/g, ''));
      if (!Number.isFinite(value) || value < this.o.min || value > this.o.max || !this.input.validity.valid) {
        this.error.textContent = `Enter a value from ${this.o.min} to ${this.o.max}.`;
        this.error.hidden = false;
        this.input.setAttribute('aria-invalid', 'true');
        return false;
      }
      this.cancelEditor();
      this.spring.configure({ damping: 1, response: 0.4 });
      this.setTarget(value);
      return this.commit(value, 'editor');
    };
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      if (e.key === 'Escape') { e.preventDefault(); commit(false); }
      e.stopPropagation();
    });
    this.input.addEventListener('blur', () => commit(true));
    this.input.addEventListener('input', () => {
      this.error.hidden = true;
      this.error.textContent = '';
      this.input.removeAttribute('aria-invalid');
    });
  }

  openEditor() {
    if (!this.enabled || !this.valid || !this.input.hidden) return;
    this.touched();
    this.input.value = Math.round(this.spring.target);
    this.readout.hidden = true;
    this.input.hidden = false;
    this.input.focus();
    this.input.select();
  }

  step(dt) {
    if (!this.valid) {
      this.readout.textContent = '—';
      this.slider.removeAttribute('aria-valuenow');
      this.slider.setAttribute('aria-valuetext', 'Unavailable');
      return;
    }
    if (!this.pointer) this.spring.step(dt);
    if (this.userDriven) {
      // Hand back to the live feed a moment after your input has settled.
      const now = performance.now();
      if (this.pointer || !this.spring.settled || !this.input.hidden) this.userUntil = now + 700;
      else if (now > this.userUntil) this.userDriven = false;
    }
    const shown = this.spring.value;
    if (this.lastDrawn !== null && Math.abs(shown - this.lastDrawn) < 0.005) return;
    this.lastDrawn = shown;
    const v = clamp(shown, this.o.min, this.o.max);
    this.readout.textContent = this.o.formatReadout(v);
    if (this.needle) this.needle.style.transform = `rotate(${-90 + 180 * v / (this.o.max - this.o.min)}deg)`;
    if (this.speedArc) this.speedArc.style.strokeDasharray = `${283 * (v - this.o.min) / (this.o.max - this.o.min)} 283`;
    this.slider.setAttribute('aria-valuenow', String(Math.round(v)));
    this.slider.setAttribute('aria-valuetext', `${this.draftHeld || this.userDriven ? 'Draft' : 'Live'} ${this.o.valueText(v)}`);
    this.draw(shown);
  }

  draw(v) {
    const { ctx, colors: c, o } = this;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    if (o.axis === 'horizontal') { this.drawHorizontal(v, w, h); return; }
    const cy = h / 2;
    const y = (u) => cy - (u - v) * o.pxPerUnit;
    const span = h / 2 / o.pxPerUnit + o.labelStep;
    const tickRight = o.side === 'right'; // speed ticks on the right edge, altitude on the left
    const edge = tickRight ? w - 14 : 14;
    const out = tickRight ? -1 : 1; // direction from the edge into the tape

    o.drawBands?.(ctx, { w, h, y, v, span, c, marks: this.marks, edge, tickRight });

    ctx.font = FONT;
    ctx.textAlign = tickRight ? 'right' : 'left';
    ctx.textBaseline = 'middle';
    const first = Math.ceil((v - span) / o.tickStep) * o.tickStep;
    for (let u = first; u <= v + span; u += o.tickStep) {
      if (u < o.min - (o.boundedTicks ? 0 : o.labelStep) ||
          u > o.max + (o.boundedTicks ? 0 : o.labelStep)) continue;
      const ty = y(u);
      const major = u % o.labelStep === 0;
      const len = major ? 10 : 5;
      ctx.fillStyle = u < o.min || u > o.max ? c['ink-3'] : c['ink-2'];
      ctx.fillRect(tickRight ? edge - len : edge, ty - 0.75, len, 1.5);
      if (major && Math.abs(ty - cy) >= (o.labelClearance ?? 17) &&
          ty >= (o.edgeLabelInset ?? 0) && ty <= h - (o.edgeLabelInset ?? 0))
        ctx.fillText(o.formatLabel(u), edge + out * 16, ty);
    }

    // Current-value reference line (Airbus yellow) either side of the readout.
    ctx.fillStyle = c.reference;
    if (tickRight) {
      ctx.fillRect(0, cy - 1, 8, 2);
      ctx.fillRect(w - 26, cy - 1, 14, 2);
    } else {
      ctx.fillRect(12, cy - 1, 14, 2);
      ctx.fillRect(w - 8, cy - 1, 8, 2);
    }
  }

  drawHorizontal(v, w, h) {
    const { ctx, colors: c, o } = this;
    const cx = w / 2;
    const x = u => cx + (u - v) * o.pxPerUnit;
    const span = w / 2 / o.pxPerUnit + o.labelStep;
    const baseline = h - 17;
    ctx.fillStyle = c['ink-3'];
    ctx.fillRect(0, baseline, w, 1);
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const first = Math.ceil((v - span) / o.tickStep) * o.tickStep;
    for (let u = first; u <= v + span; u += o.tickStep) {
      if (u < o.min || u > o.max) continue;
      const tx = x(u);
      const major = u % o.labelStep === 0;
      ctx.fillStyle = c['ink-2'];
      ctx.fillRect(tx - 0.75, baseline - (major ? 12 : 7), 1.5, major ? 12 : 7);
      if (major && Math.abs(tx - cx) > 19) ctx.fillText(o.formatLabel(u), tx, baseline + 10);
    }
    ctx.fillStyle = c.reference;
    ctx.beginPath();
    ctx.moveTo(cx - 6, baseline - 18);
    ctx.lineTo(cx + 6, baseline - 18);
    ctx.lineTo(cx, baseline - 11);
    ctx.closePath();
    ctx.fill();
  }
}

// Speed bands on the right edge, like the Airbus PFD: amber down to VLS, red barber pole below Vs.
export function drawSpeedBands(ctx, { h, y, v, span, c, marks }) {
  const { vs = 0, vls = 0 } = marks;
  if (!vls) return;
  const x = ctx.canvas.clientWidth - 9;
  ctx.fillStyle = c.caution;
  ctx.fillRect(x, y(vls), 5, y(vs) - y(vls));
  const top = Math.max(y(vs), -10);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, top, 5, h + 10 - top);
  ctx.clip();
  for (let k = Math.ceil(vs / 4) * 4; k > v - span - 4; k -= 4) {
    ctx.fillStyle = Math.round(k / 4) % 2 ? c.critical : c.ink;
    ctx.fillRect(x, y(k), 5, 16);
  }
  ctx.restore();
}

// Altitude tape: the ground below 0 ft, and a bug at the altitude you set.
export function drawAltitudeMarks(ctx, { w, h, y, c, marks }) {
  const ground = y(0);
  if (ground < h) {
    ctx.fillStyle = c.ground;
    ctx.fillRect(0, Math.max(ground, 0), w, h - Math.max(ground, 0));
  }
  if (marks.set !== undefined) {
    const sy = y(marks.set);
    ctx.fillStyle = c.accent;
    ctx.beginPath();
    ctx.moveTo(3, sy - 7);
    ctx.lineTo(10, sy - 7);
    ctx.lineTo(10, sy + 7);
    ctx.lineTo(3, sy + 7);
    ctx.lineTo(3, sy + 3);
    ctx.lineTo(7, sy);
    ctx.lineTo(3, sy - 3);
    ctx.closePath();
    ctx.fill();
  }
}

// ---------------------------------------------------------------------------------------------
// Vertical speed indicator: a needle on a squeezed scale, like the Airbus VSI (marks at 1, 2, 6 x1000 ft/min).
export class VerticalSpeedIndicator {
  constructor(canvas, label) {
    this.canvas = canvas;
    this.label = label;
    this.ctx = canvas.getContext('2d');
    this.spring = new Spring(0, { response: 0.15, damping: 1 });
    this.last = null;
    this.valid = false;
    this.refreshColors();
    new ResizeObserver(() => {
      fitCanvas(canvas, this.ctx);
      this.last = null;
    }).observe(canvas);
  }

  refreshColors() {
    this.colors = cssColors(this.canvas, ['ink', 'ink-2', 'ink-3', 'caution', 'critical', 'fill-2']);
    this.last = null;
  }

  set(fpm, { immediate = false } = {}) {
    if (!Number.isFinite(fpm)) { this.invalidate(); return; }
    this.valid = true;
    if (immediate) { this.spring.jump(fpm); this.last = null; }
    else this.spring.to(fpm);
  }

  invalidate() {
    this.valid = false;
    this.label.textContent = '—';
    this.label.dataset.alert = '';
    this.ctx.clearRect(0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
    this.last = null;
  }

  // 0..2000 ft/min takes 70% of the half-height, 2000..6000 the rest.
  static scale(fpm) {
    const a = Math.min(Math.abs(fpm), 6000);
    const f = a <= 2000 ? (a / 2000) * 0.7 : 0.7 + ((a - 2000) / 4000) * 0.3;
    return Math.sign(fpm) * f;
  }

  step(dt) {
    if (!this.valid) return;
    const fpm = this.spring.step(dt);
    if (this.last !== null && Math.abs(fpm - this.last) < 1) return;
    this.last = fpm;
    const text = `${fpm > 0 ? '+' : fpm < 0 ? '−' : ''}${Math.abs(Math.round(fpm / 10) * 10).toLocaleString('en-US')}`;
    this.label.textContent = text;
    this.label.dataset.alert = fpm < -2000 ? 'caution' : '';
    this.draw(fpm);
  }

  draw(fpm) {
    const { ctx, colors: c } = this;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const cy = h / 2;
    const half = h / 2 - 12;
    const yOf = (v) => cy - VerticalSpeedIndicator.scale(v) * half;
    ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of [-6000, -2000, -1000, 0, 1000, 2000, 6000]) {
      const ty = yOf(v);
      ctx.fillStyle = c['ink-3'];
      ctx.fillRect(4, ty - 0.75, v === 0 ? 12 : 7, 1.5);
      if (v !== 0) ctx.fillText(String(Math.abs(v / 1000)), w - 3, ty);
    }
    // Needle from a pivot off to the left, like the real instrument.
    const ty = yOf(fpm);
    ctx.strokeStyle = fpm < -2000 ? c.caution : c.ink;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-w * 1.6, cy);
    ctx.lineTo(w - 14, ty);
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------------------------
// Sidestick: drag the dot anywhere in the round pad (down = pull = nose up). Let go and it
// springs back to centre on separate X and Y springs, like a spring-loaded sidestick.
export class Sidestick {
  constructor(root, { onGrab }) {
    this.root = root;
    this.pad = root.querySelector('.stick-pad');
    this.knob = root.querySelector('.stick-knob');
    this.onGrab = onGrab;
    this.x = new Spring(0, { response: 0.3, damping: 1 });
    this.y = new Spring(0, { response: 0.3, damping: 1 });
    this.trackX = new VelocityTracker();
    this.trackY = new VelocityTracker();
    this.pointer = null;
    this.keys = new Set();
    this.bindPointer();
    this.bindKeys();
  }

  get knobSize() {
    return this.knob.offsetWidth || 30;
  }

  // Full deflection puts the dot's edge on the pad's rim, the same in both axes.
  get radiusX() {
    return Math.max(1, (Math.min(this.pad.clientWidth, this.pad.clientHeight) - this.knobSize) / 2);
  }

  get radiusY() {
    return this.radiusX;
  }

  // pitch: + is pull (nose up). roll: + is right.
  get value() {
    return { pitch: clamp(this.y.value, -1, 1), roll: clamp(this.x.value, -1, 1) };
  }

  get grabbed() {
    return this.pointer !== null || this.keys.size > 0;
  }

  setExternal(pitch, roll) {
    if (this.grabbed) return;
    this.x.jump(roll);
    this.y.jump(pitch);
  }

  release() {
    this.x.to(0);
    this.y.to(0);
  }

  bindPointer() {
    const pad = this.pad;
    pad.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      pad.setPointerCapture(e.pointerId);
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const onKnob = Math.hypot(e.clientX - (cx + this.x.value * this.radiusX),
        e.clientY - (cy + this.y.value * this.radiusY)) <= this.knobSize / 2 + 8;
      // Keep the offset from where the knob was grabbed; a press beside it pulls the knob over.
      this.pointer = {
        id: e.pointerId,
        cx,
        cy,
        offX: onKnob ? e.clientX - (cx + this.x.value * this.radiusX) : 0,
        offY: onKnob ? e.clientY - (cy + this.y.value * this.radiusY) : 0,
      };
      this.trackX.reset();
      this.trackY.reset();
      this.knob.classList.add('is-pressed');
      this.onGrab?.();
      this.follow(e);
    });
    pad.addEventListener('pointermove', (e) => {
      if (this.pointer && e.pointerId === this.pointer.id) this.follow(e);
    });
    const release = (e) => {
      if (!this.pointer || e.pointerId !== this.pointer.id) return;
      this.pointer = null;
      this.knob.classList.remove('is-pressed');
      const reduced = prefersReducedMotion();
      this.x.to(0, reduced ? 0 : this.trackX.velocity);
      this.y.to(0, reduced ? 0 : this.trackY.velocity);
    };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
  }

  follow(e) {
    const p = this.pointer;
    const rx = this.radiusX;
    const ry = this.radiusY;
    let nx = (e.clientX - p.offX - p.cx) / rx;
    let ny = (e.clientY - p.offY - p.cy) / ry;
    const len = Math.hypot(nx, ny);
    if (len > 1) {
      const shown = 1 + rubberband((len - 1) * Math.min(rx, ry), Math.min(rx, ry) * 0.6) / Math.min(rx, ry); // resists past the gate
      nx *= shown / len;
      ny *= shown / len;
    }
    this.x.jump(nx);
    this.y.jump(ny);
    this.trackX.add(nx);
    this.trackY.add(ny);
  }

  bindKeys() {
    const axes = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const apply = () => {
      let tx = 0;
      let ty = 0;
      for (const k of this.keys) {
        tx += axes[k][0];
        ty += axes[k][1];
      }
      // Diagonals stay on the round pad's rim, as a drag does.
      const len = Math.hypot(tx, ty);
      const scale = len > 1 ? 1 / len : 1;
      this.x.to(clamp(tx * scale, -1, 1));
      this.y.to(clamp(ty * scale, -1, 1));
    };
    this.pad.addEventListener('keydown', (e) => {
      if (!(e.key in axes)) return;
      e.preventDefault();
      if (!this.keys.has(e.key)) this.onGrab?.();
      this.keys.add(e.key);
      apply();
    });
    this.pad.addEventListener('keyup', (e) => {
      if (!(e.key in axes)) return;
      this.keys.delete(e.key);
      apply();
    });
    this.pad.addEventListener('blur', () => {
      this.keys.clear();
      apply();
    });
  }

  step(dt) {
    if (!this.pointer) {
      this.x.step(dt);
      this.y.step(dt);
    }
    this.knob.style.transform = `translate(${(this.x.value * this.radiusX).toFixed(1)}px, ${(this.y.value * this.radiusY).toFixed(1)}px)`;
  }
}
