import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape } from '../js/controls.js';

globalThis.window = { devicePixelRatio: 1, matchMedia: () => ({ matches: true }) };
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#fff' });
globalThis.ResizeObserver = class { observe() {} };

function element() {
  const handlers = new Map();
  const attrs = new Map();
  const classes = new Set();
  return {
    hidden: true, disabled: false, value: '', textContent: '', validity: { valid: true },
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    addEventListener(name, handler) { const list = handlers.get(name) ?? []; list.push(handler); handlers.set(name, list); },
    emit(name, data = {}) { const event = { target: this, preventDefault() {}, stopPropagation() {}, ...data }; for (const handler of handlers.get(name) ?? []) handler(event); },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    removeAttribute(name) { attrs.delete(name); },
    getAttribute(name) { return attrs.get(name); },
    setPointerCapture() {}, focus() {}, select() {},
  };
}

function makeTape(overrides = {}) {
  const commits = [];
  const previews = [];
  const root = element();
  const slider = element();
  const readout = element();
  const input = element();
  const error = element();
  const canvas = { clientWidth: 0, clientHeight: 0, getContext: () => ({ setTransform() {}, clearRect() {} }) };
  const parts = { canvas, '.tape-gesture': slider, '.tape-readout': readout, '.tape-input': input, '.tape-error': error };
  root.querySelector = name => parts[name];
  const tape = new Tape(root, {
    value: 80, min: 0, max: 300, pxPerUnit: 2, tickStep: 5, labelStep: 10,
    snap: 1, rubber: 15, flickSpeed: 100000, keySteps: { small: 1, large: 10 },
    formatReadout: value => String(Math.round(value)), formatLabel: String,
    valueText: value => `${Math.round(value)} knots`,
    onCommit: (value, source) => commits.push([value, source]),
    onPreview: value => previews.push(value),
    ...overrides,
  });
  tape.feed(80, { immediate: true });
  tape.setEnabled(true);
  return { tape, root, slider, readout, input, error, commits, previews };
}

test('tape pointer preview and cancellation do not send a virtual command', () => {
  const { root, tape, commits, previews } = makeTape();
  root.emit('pointerdown', { pointerId: 1, clientY: 100, button: 0 });
  root.emit('pointermove', { pointerId: 1, clientY: 130 });
  root.emit('pointermove', { pointerId: 1, clientY: 150 });
  assert.ok(previews.some(value => Number.isFinite(value)));
  assert.equal(commits.length, 0);
  root.emit('pointercancel', { pointerId: 1 });
  assert.equal(commits.length, 0);
  assert.equal(tape.value, 80);
});

test('horizontal speed tape follows x movement and commits on release', () => {
  const { root, slider, tape, commits, previews } = makeTape({ axis: 'horizontal' });
  root.emit('pointerdown', { pointerId: 2, clientX: 100, clientY: 100, button: 0 });
  root.emit('pointermove', { pointerId: 2, clientX: 110, clientY: 100 });
  root.emit('pointermove', { pointerId: 2, clientX: 130, clientY: 100 });
  assert.equal(tape.value, 90);
  assert.equal(commits.length, 0);
  assert.ok(previews.includes(90));
  tape.tracker.reset(); // release without a flick so the snapped target is deterministic
  root.emit('pointerup', { pointerId: 2 });
  assert.deepEqual(commits, [[90, 'pointer']]);
  root.emit('keydown', { target: slider, key: 'ArrowRight' });
  root.emit('keyup', { target: slider, key: 'ArrowRight' });
  assert.deepEqual(commits.at(-1), [91, 'keyboard']);
});

test('keyboard changes commit on key release and stale telemetry blocks edits', () => {
  const { root, slider, tape, commits } = makeTape();
  root.emit('keydown', { target: slider, key: 'ArrowUp', shiftKey: true });
  assert.equal(commits.length, 0);
  root.emit('keyup', { target: slider, key: 'ArrowUp' });
  assert.deepEqual(commits, [[90, 'keyboard']]);
  tape.invalidate();
  assert.equal(slider.getAttribute('aria-disabled'), 'true');
  root.emit('keydown', { target: slider, key: 'ArrowUp' });
  root.emit('keyup', { target: slider, key: 'ArrowUp' });
  assert.equal(commits.length, 1);
});

test('exact editor rejects blank and out-of-range values, Escape cancels, Enter commits', () => {
  const { tape, input, error, commits } = makeTape();
  tape.openEditor();
  input.value = '';
  input.emit('keydown', { key: 'Enter' });
  assert.equal(commits.length, 0);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(error.hidden, false);
  input.value = '301';
  input.emit('keydown', { key: 'Enter' });
  assert.equal(commits.length, 0);
  input.emit('keydown', { key: 'Escape' });
  assert.equal(input.hidden, true);
  tape.openEditor();
  input.value = '123';
  input.emit('keydown', { key: 'Enter' });
  assert.deepEqual(commits, [[123, 'editor']]);
});

test('acknowledgement clears pending styling without interrupting ASCS release spring', () => {
  const { tape, root } = makeTape();
  tape.setTarget(123);
  tape.commit(123, 'pointer');
  assert.equal(root.classList.contains('is-pending'), true);
  const valueBefore = tape.spring.value;
  tape.clearDraft();
  assert.equal(root.classList.contains('is-pending'), false);
  assert.equal(tape.spring.value, valueBefore);
  assert.equal(tape.spring.target, 123);
  assert.equal(tape.userDriven, true);
});

test('compact bounded throttle tape labels the selected endpoints without clipping edge labels', () => {
  const labels = [];
  const ctx = {
    clearRect() {}, fillRect() {},
    fillText(label, x, y) { labels.push({ label, x, y }); },
  };
  const tape = {
    ctx, canvas: { clientWidth: 230, clientHeight: 124 }, marks: {},
    colors: { 'ink-2': '#aaa', 'ink-3': '#666', reference: '#ff0' },
    o: {
      min: 0, max: 100, pxPerUnit: 3, tickStep: 10, labelStep: 20,
      side: 'right', boundedTicks: true, labelClearance: 0, edgeLabelInset: 9,
      formatLabel: value => `${value}%`,
    },
  };
  Tape.prototype.draw.call(tape, 0);
  assert.deepEqual(labels.map(({ label }) => label), ['0%']);
  assert.equal(labels[0].y, 62);
  labels.length = 0;
  Tape.prototype.draw.call(tape, 100);
  assert.deepEqual(labels.map(({ label }) => label), ['100%']);
  assert.equal(labels[0].y, 62);
});
