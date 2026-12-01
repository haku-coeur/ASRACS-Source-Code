import { logRead } from '../communication/protocol.js';

// Rig protocol v3 log rows (R,2): servo target pitch and pulse widths replace
// the retired onboard model's speed, altitude and vertical speed.
const columns = ['bootId','index','ms','kind','state','flags','ax','ay','az',
  'gx','gy','gz','pitch','roll','targetDeg','leftUs','rightUs'];
const pulse = value => value === 0 || (Number.isInteger(value) && value >= 500 && value <= 2500);
const cell = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
const uint32 = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const validHeader = frame => frame?.type === 'H' && frame.version === 1 &&
  uint32(frame.bootId) && uint32(frame.oldest) && uint32(frame.next) &&
  frame.capacity === 256 && frame.volatile === true &&
  frame.oldest <= frame.next && frame.next - frame.oldest <= frame.capacity;
const validRow = frame => frame?.type === 'R' && frame.version === 2 &&
  uint32(frame.index) && uint32(frame.ms) && uint32(frame.flags) &&
  Number.isInteger(frame.kind) && frame.kind >= 0 && frame.kind <= 1 &&
  Number.isInteger(frame.state) && frame.state >= 0 && frame.state <= 3 &&
  ['ax','ay','az','gx','gy','gz','pitch','roll','targetDeg'].every(key => finite(frame[key])) &&
  Math.abs(frame.pitch) <= 180 && Math.abs(frame.roll) <= 180 &&
  Math.abs(frame.targetDeg) <= 90 && pulse(frame.leftUs) && pulse(frame.rightUs);

// The ESP32 owns this volatile ring. Retrieval only sends L and never mutates it.
export class OnboardLogReader {
  constructor({ send, nextId, onChange = () => {}, onError = () => {}, timeoutMs = 2500 }) {
    this.send = send;
    this.nextId = nextId;
    this.onChange = onChange;
    this.onError = onError;
    this.timeoutMs = timeoutMs;
    this.reset();
  }
  reset() {
    clearTimeout(this.timer);
    this.rows = [];
    this.header = null;
    this.snapshotNext = null;
    this.pending = null;
    this.done = false;
    this.onChange(this);
  }
  abort(message = 'Onboard log retrieval stopped; received rows remain exportable.') {
    if (!this.pending) return;
    clearTimeout(this.timer);
    this.pending = null;
    this.done = true;
    this.onError(message);
    this.onChange(this);
  }
  start() {
    this.reset();
    this.request(0);
  }
  request(cursor, count = 16) {
    if (!uint32(cursor) || !Number.isInteger(count) || count < 1 || count > 16)
      throw new RangeError('onboard page request');
    const id = this.nextId();
    this.pending = { id, cursor, requested: count, expected: null, count: 0 };
    this.timer = setTimeout(() => this.fail('Onboard log retrieval timed out; existing rows remain exportable.'), this.timeoutMs);
    try {
      Promise.resolve(this.send(logRead(id, cursor, count))).catch(() => {
        if (this.pending?.id === id) this.fail('Onboard log request write failed.');
      });
    }
    catch { this.fail('Onboard log request could not be sent.'); }
    this.onChange(this);
  }
  fail(message) {
    clearTimeout(this.timer);
    this.pending = null;
    this.done = true;
    this.onError(message);
    this.onChange(this);
  }
  receive(frame, currentBoot) {
    const pending = this.pending;
    if (!pending) return false;
    if (frame.type === 'E' && frame.id === pending.id) {
      this.fail(`Onboard log rejected request: ${frame.code}.`);
      return true;
    }
    if (frame.type === 'K' && frame.id === pending.id) {
      if (frame.verb !== 'L') this.fail('Onboard log acknowledgement had the wrong verb.');
      return true;
    }
    if (frame.type === 'H') {
      if (pending.expected !== null) {
        this.fail('Onboard log page sent a duplicate header.'); return true;
      }
      if (!validHeader(frame)) { this.fail('Onboard log page header is invalid.'); return true; }
      if (frame.bootId !== currentBoot || (this.header && frame.bootId !== this.header.bootId)) {
        this.fail('Onboard log boot changed during retrieval.'); return true;
      }
      if (!this.header) {
        this.header = frame;
        this.snapshotNext = frame.next; // fixed retrieval boundary, even as the ring grows
      } else if (frame.next < this.snapshotNext || frame.oldest > pending.cursor) {
        this.fail('Onboard log gap detected; snapshot records were overwritten.'); return true;
      }
      const start = pending.cursor === 0 ? frame.oldest : pending.cursor;
      if (start < frame.oldest || start > frame.next || start > this.snapshotNext) {
        this.fail('Onboard log gap detected; earlier records were overwritten.'); return true;
      }
      pending.cursor = start;
      pending.expected = Math.min(pending.requested, frame.next - start, this.snapshotNext - start);
      if (pending.expected === 0 && start < this.snapshotNext) {
        this.fail('Onboard log page ended before the anchored snapshot.'); return true;
      }
      if (pending.expected === 0) this.advance();
      this.onChange(this);
      return true;
    }
    if (frame.type === 'R') {
      if (!validRow(frame) || pending.expected === null ||
          frame.index !== pending.cursor + pending.count ||
          frame.index >= this.snapshotNext || this.rows.length >= this.header.capacity) {
        this.fail('Onboard log index gap or duplicate detected.'); return true;
      }
      this.rows.push({ bootId: currentBoot, ...frame });
      pending.count++;
      if (pending.count >= pending.expected) this.advance();
      this.onChange(this);
      return true;
    }
    return false;
  }
  advance() {
    clearTimeout(this.timer);
    const next = this.pending.cursor + this.pending.count;
    const limit = this.snapshotNext;
    this.pending = null;
    if (next < limit) this.request(next, Math.min(16, limit - next));
    else { this.done = true; this.onChange(this); }
  }
  csv() {
    return [columns.join(','), ...this.rows.map(row => columns.map(key => cell(row[key])).join(','))].join('\r\n') + '\r\n';
  }
  download() {
    const url = URL.createObjectURL(new Blob([this.csv()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `asracs-onboard-boot-${this.header?.bootId ?? 'unknown'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
