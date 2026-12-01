// panels.js - the floating instruments and sheets: state pill, AoA gauge, readouts,
// the bottom sheet, popovers, the inline message and the event log.
import { Spring, VelocityTracker, project, rubberband, prefersReducedMotion } from './spring.js';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const stateLabel = (state, protection) => [
  'Killed', 'Calibrating', 'Sensor fault', protection ? 'Active' : 'Active · protection off',
][state] ?? 'Unknown';

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const fmt = (v, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : '–');

// ---------------------------------------------------------------------------------------------
export class StatePill {
  constructor(pill, text, detail) {
    this.pill = pill;
    this.text = text;
    this.detail = detail;
    this.state = null;
    this.scale = new Spring(1, { response: 0.3, damping: 1 });
  }

  update(state, protection, detailText, label = stateLabel(state, protection)) {
    if (state !== this.state || this.text.textContent !== label) {
      const first = this.state === null;
      this.state = state;
      this.pill.dataset.state = String(state);
      this.text.textContent = label;
      if (!first && !prefersReducedMotion()) this.scale.jump(0.9).to(1);
    }
    if (this.detail.textContent !== detailText) this.detail.textContent = detailText;
  }

  step(dt) {
    this.pill.style.scale = this.scale.step(dt).toFixed(4);
  }
}

// ---------------------------------------------------------------------------------------------
// Original ASCS semicircular gauge: the triangle now marks a virtual AoA target.
export class AoaGauge {
  constructor(svgEl, { min = -5, max = 25, warn = 12, crit = 15 } = {}) {
    this.svg = svgEl;
    this.min = min;
    this.max = max;
    this.cx = 110;
    this.cy = 114;
    this.r = 88;
    this.build(warn, crit);
  }

  angle(v) {
    return Math.PI * (1 - (clamp(v, this.min, this.max) - this.min) / (this.max - this.min));
  }

  point(v, r) {
    const a = this.angle(v);
    return [this.cx + r * Math.cos(a), this.cy - r * Math.sin(a)];
  }

  arc(v1, v2, r) {
    const [x1, y1] = this.point(v1, r);
    const [x2, y2] = this.point(v2, r);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  build(warn, crit) {
    const s = this.svg;
    s.replaceChildren();
    s.append(
      svg('path', { d: this.arc(this.min, warn, this.r), class: 'band band-normal' }),
      svg('path', { d: this.arc(warn, crit, this.r), class: 'band band-caution' }),
      svg('path', { d: this.arc(crit, this.max, this.r), class: 'band band-critical' }),
    );
    for (let v = this.min; v <= this.max; v += 5) {
      const [x1, y1] = this.point(v, this.r - 9);
      const [x2, y2] = this.point(v, this.r - 15);
      s.append(svg('line', { x1, y1, x2, y2, class: 'tick' }));
      const [lx, ly] = this.point(v, this.r - 27);
      const label = svg('text', { x: lx, y: ly, class: 'tick-label' });
      label.textContent = String(v);
      s.append(label);
    }
    this.demand = svg('path', { class: 'demand-mark', d: 'M 0 -7 L 5 2 L -5 2 Z' });
    this.needle = svg('line', { x1: this.cx, y1: this.cy, x2: this.cx, y2: this.cy, class: 'needle' });
    s.append(this.demand, this.needle, svg('circle', { cx: this.cx, cy: this.cy, r: 5, class: 'hub' }));
  }

  update(aoa, targetAoA, valid = true) {
    this.needle.style.visibility = valid && Number.isFinite(aoa) ? 'visible' : 'hidden';
    this.demand.style.visibility = valid && Number.isFinite(targetAoA) ? 'visible' : 'hidden';
    if (!valid || !Number.isFinite(aoa)) return;
    const [nx, ny] = this.point(aoa, this.r - 20);
    this.needle.setAttribute('x2', nx.toFixed(2));
    this.needle.setAttribute('y2', ny.toFixed(2));
    if (Number.isFinite(targetAoA)) {
      const [dx, dy] = this.point(targetAoA, this.r + 10);
      const rot = 90 - (this.angle(targetAoA) * 180) / Math.PI;
      this.demand.setAttribute('transform', `translate(${dx.toFixed(2)} ${dy.toFixed(2)}) rotate(${(rot + 180).toFixed(1)})`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Bottom sheet with three resting heights. Drag the handle 1:1; a flick carries it to the next one.
export class BottomSheet {
  constructor(sheet, handle, { onChange } = {}) {
    this.sheet = sheet;
    this.handle = handle;
    this.onChange = onChange;
    this.spring = new Spring(this.detents()[0], { response: 0.3, damping: 0.8 });
    this.tracker = new VelocityTracker();
    this.pointer = null;
    this.mobileOpen = false;
    this.suppressClick = false;
    this.bind();
    window.addEventListener('resize', () => this.layout());
    this.layout();
  }

  // Closed (handle only) and open. Open fills the screen below the toolbar,
  // so the trend gets the full height rather than a third of it.
  detents() {
    const full = Math.round(Math.max(300, window.innerHeight - 72));
    return [52, full, full];
  }

  get visible() {
    return this.spring.value;
  }

  get open() {
    return this.mobile ? this.mobileOpen : this.spring.target > this.detents()[0] + 1;
  }

  get mobile() { return window.innerWidth <= 900 || window.innerHeight <= 560; }

  layout() {
    if (this.mobile) {
      this.sheet.style.height = '';
      this.sheet.style.translate = '0 0';
      this.sheet.querySelector('.sheet-body').hidden = !this.mobileOpen;
    } else {
      this.sheet.querySelector('.sheet-body').hidden = false;
      this.sheet.style.height = `${this.detents()[2] + 40}px`;
      this.apply();
    }
    this.setAccessibility();
  }

  setAccessibility() {
    const body = this.sheet.querySelector('.sheet-body');
    if (!body) return;
    const readable = this.open && (this.mobile || this.spring.value > this.detents()[0] + 80);
    body.inert = !readable;
    body.setAttribute('aria-hidden', String(!readable));
  }

  apply() {
    if (this.mobile) return;
    const full = this.detents()[2] + 40;
    this.sheet.style.translate = `0 ${(full - this.spring.value).toFixed(1)}px`;
    this.sheet.style.setProperty('--sheet-visible', `${Math.max(this.detents()[0], this.spring.value).toFixed(1)}px`);
  }

  settleTo(target, velocity = 0) {
    if (this.mobile) {
      this.mobileOpen = target > this.detents()[0] + 1;
      this.layout();
      this.handle.setAttribute('aria-expanded', String(this.mobileOpen));
      this.onChange?.(this.mobileOpen);
      return;
    }
    const reduced = prefersReducedMotion();
    this.spring.configure({ damping: Math.abs(velocity) > 300 && !reduced ? 0.8 : 1, response: 0.3 });
    if (reduced) this.spring.jump(target);
    else this.spring.to(target, velocity);
    this.handle.setAttribute('aria-expanded', String(target > this.detents()[0] + 1));
    this.setAccessibility();
    this.onChange?.(target > this.detents()[0] + 1);
  }

  toggle() {
    const [low, mid] = this.detents();
    this.settleTo(this.open ? low : mid);
  }

  bind() {
    const h = this.handle;
    h.addEventListener('pointerdown', (e) => {
      if (this.mobile) return;
      if (e.button > 0) return;
      h.setPointerCapture(e.pointerId);
      this.spring.jump(this.spring.value);
      this.pointer = { id: e.pointerId, y: e.clientY, start: this.spring.value, moved: false };
      this.tracker.reset();
      this.tracker.add(this.spring.value);
    });
    h.addEventListener('pointermove', (e) => {
      if (this.mobile) return;
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      if (!p.moved && Math.abs(e.clientY - p.y) < 6) return;
      if (!p.moved) {
        p.moved = true;
        p.y = e.clientY;
      }
      const [low, , high] = this.detents();
      const raw = p.start - (e.clientY - p.y);
      let shown = raw;
      if (raw > high) shown = high + rubberband(raw - high, 200);
      if (raw < low) shown = low - rubberband(low - raw, 200);
      this.spring.jump(shown);
      this.tracker.add(raw);
      this.apply();
    });
    const release = (e) => {
      if (this.mobile) return;
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      this.pointer = null;
      this.suppressClick = true;
      setTimeout(() => { this.suppressClick = false; }, 0);
      if (!p.moved) {
        if (e.type === 'pointerup') this.toggle();
        return;
      }
      const v = this.tracker.velocity;
      const projected = e.type === 'pointercancel' ? this.spring.value : this.spring.value + project(v, 0.99);
      const detents = this.detents();
      const target = detents.reduce((best, d) => (Math.abs(d - projected) < Math.abs(best - projected) ? d : best), detents[0]);
      this.settleTo(target, e.type === 'pointercancel' ? 0 : v);
    };
    h.addEventListener('pointerup', release);
    h.addEventListener('pointercancel', release);
    h.addEventListener('click', () => { if (!this.suppressClick) this.toggle(); });
  }

  step(dt) {
    if (this.mobile) return;
    if (!this.pointer && !this.spring.settled) {
      this.spring.step(dt);
      this.apply();
      this.setAccessibility();
    }
  }
}

// ---------------------------------------------------------------------------------------------
// A popover grows out of the button that opened it and goes back the same way.
export class Popover {
  constructor(panel, button, { onOpen } = {}) {
    this.panel = panel;
    this.button = button;
    this.onOpen = onOpen;
    this.progress = new Spring(0, { response: 0.32, damping: 1 });
    this.isOpen = false;
    button.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));
    panel.querySelector('.settings-close')?.addEventListener('click', () => this.close());
    document.addEventListener('pointerdown', (e) => {
      if (this.isOpen && !panel.contains(e.target) && !button.contains(e.target)) this.close();
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
        button.focus();
      }
    });
  }

  place() {
    const b = this.button.getBoundingClientRect();
    const width = this.panel.offsetWidth;
    const left = clamp(b.right - width, 12, window.innerWidth - width - 12);
    this.panel.style.left = `${left}px`;
    this.panel.style.top = `${b.bottom + 10}px`;
    this.panel.style.transformOrigin = `${b.left + b.width / 2 - left}px -10px`;
  }

  open() {
    this.onOpen?.();
    this.panel.hidden = false;
    this.place();
    this.isOpen = true;
    this.button.setAttribute('aria-expanded', 'true');
    if (prefersReducedMotion()) {
      this.progress.jump(1);
      this.panel.style.opacity = '1';
      this.panel.style.scale = '1';
      this.panel.style.filter = 'none';
    } else this.progress.to(1);
    this.panel.querySelector('button, input, select, summary')?.focus({ preventScroll: true });
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.button.setAttribute('aria-expanded', 'false');
    if (prefersReducedMotion()) {
      this.progress.jump(0);
      this.panel.hidden = true;
    } else this.progress.to(0);
    if (this.panel.contains(document.activeElement)) this.button.focus();
  }

  step(dt) {
    if (this.progress.settled && (this.isOpen || this.panel.hidden)) return;
    const p = clamp(this.progress.step(dt), 0, 1.2);
    const reduced = prefersReducedMotion();
    this.panel.style.opacity = clamp(p, 0, 1).toFixed(3);
    this.panel.style.scale = reduced ? '1' : (0.9 + 0.1 * p).toFixed(4);
    this.panel.style.filter = reduced || p > 0.98 ? 'none' : `blur(${((1 - clamp(p, 0, 1)) * 6).toFixed(2)}px)`;
    if (!this.isOpen && this.progress.settled) this.panel.hidden = true;
  }
}

// ---------------------------------------------------------------------------------------------
// One inline message under the toolbar: status, completion, warning or error.
export class Toast {
  constructor(el) {
    this.el = el;
    this.timer = null;
  }

  show(text, kind = 'info', { sticky = kind === 'error' } = {}) {
    this.el.dataset.kind = kind;
    this.el.textContent = text;
    this.el.hidden = false;
    this.el.classList.remove('is-leaving');
    clearTimeout(this.timer);
    if (!sticky) this.timer = setTimeout(() => this.hide(), 4000);
  }

  hide() {
    clearTimeout(this.timer);
    this.el.classList.add('is-leaving');
    this.timer = setTimeout(() => {
      this.el.hidden = true;
      this.el.classList.remove('is-leaving');
    }, 220);
  }
}

// ---------------------------------------------------------------------------------------------
export class EventLog {
  constructor(list) {
    this.list = list;
  }

  add(text, kind = 'info') {
    const li = document.createElement('li');
    li.dataset.kind = kind;
    const time = document.createElement('time');
    const now = new Date();
    time.textContent = now.toLocaleTimeString([], { hour12: false });
    time.dateTime = now.toISOString();
    li.append(time, document.createTextNode(text));
    this.list.prepend(li);
    while (this.list.children.length > 80) this.list.lastElementChild.remove();
  }
}

export function setReadouts(t, { valid = true } = {}) {
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el && el.textContent !== text) el.textContent = text;
  };
  set('aoa-value', valid ? fmt(t?.aoa) : '–');
  set('ro-pitch', valid ? `${fmt(t?.pitch)}°` : '–');
  set('ro-bank', valid ? `${fmt(t?.roll)}°` : '–');
  set('ro-pitch-rate', valid ? `${fmt(t?.pitchRate)}°/s` : '–');
  set('ro-roll-rate', valid ? `${fmt(t?.rollRate)}°/s` : '–');
  set('ro-recovery', t ? ['Normal', 'Warning', 'Recovery', 'Climb', 'Landing'][t.recovery] ?? '–' : '–');
}
