import { parseLine, query, ping, calibrate, virtual, partialVirtual } from '../communication/protocol.js';

const CONFIG_FIELDS = ['gamma','targetPitch','targetAlt','speed','throttle','protection'];
const configOf = telemetry => Object.fromEntries(CONFIG_FIELDS.map(key => [key, telemetry[key]]));
const elapsedSeq = (next, previous) => (next - previous) >>> 0;

export class DeviceClient {
  constructor({ onChange = () => {}, onEvent = () => {}, onIncompatible = () => {},
    clock = () => performance.now(), timeoutMs = 1800 } = {}) {
    this.onChange = onChange;
    this.onEvent = onEvent;
    this.onIncompatible = onIncompatible;
    this.clock = clock;
    this.timeoutMs = timeoutMs;
    this.nextId = 1;
    this.detach();
  }

  attach(source, send) {
    if (source !== 'simulation' && source !== 'serial') throw new RangeError('source');
    if (typeof send !== 'function') throw new TypeError('send');
    this.detach();
    this.source = source;
    this.send = send;
    this.emit();
  }

  detach() {
    if (this.pending?.timer) clearTimeout(this.pending.timer);
    if (this.calibration?.timer) clearTimeout(this.calibration.timer);
    this.source = null;
    this.send = null;
    this.identity = null;
    this.telemetry = null;
    this.lastAt = 0;
    this.lastSeq = null;
    this.stale = true;
    this.confirmed = null;
    this.desired = null;
    this.revision = 0;
    this.fieldVersions = {};
    this.reconcileRevision = 0;
    this.uncertain = false;
    this.pending = null;
    this.calibration = null;
    this.awaitingSnapshot = false;
    this.partial = false;
    this.emit();
  }

  enablePartial() {
    if (!this.identity || this.source !== 'serial') return;
    this.partial = true;
    this.emit();
  }

  emit() { this.onChange(this); }
  id() { const id = this.nextId; this.nextId = id === 65535 ? 1 : id + 1; return id; }
  get fresh() { return !!this.telemetry && !this.stale && this.clock() - this.lastAt < 1000; }
  get compatible() { return !!this.identity && !!this.send; }
  get config() { return this.desired ?? this.confirmed; }
  get busy() { return !!this.pending; }

  transmit(line) {
    if (!this.send) return false;
    try {
      Promise.resolve(this.send(line)).catch(error => this.onEvent(`Write failed: ${error.message}`, 'error'));
      return true;
    } catch (error) { this.onEvent(`Write failed: ${error.message}`, 'error'); return false; }
  }

  sendQuery() {
    if (!this.send) return false;
    const id = this.id();
    // Q is the only initialization request. It never pushes browser defaults.
    return this.transmit(query(id));
  }

  heartbeat() {
    if (this.compatible) this.transmit(ping(this.id()));
  }

  requestCalibration() {
    if (!this.fresh || !this.compatible || !this.telemetry.killed ||
        this.telemetry.calibrating || this.calibration) return false;
    const id = this.id();
    this.calibration = { id, timer: setTimeout(() => {
      this.calibration = null;
      this.onEvent('Calibration acknowledgement timed out. Refresh device state before retrying.', 'error');
      this.emit();
    }, this.timeoutMs) };
    if (!this.transmit(calibrate(id))) {
      clearTimeout(this.calibration.timer); this.calibration = null; return false;
    }
    this.emit();
    return true;
  }

  requestVirtual(patch) {
    if (!this.fresh || !this.compatible || !this.confirmed ||
        (this.source === 'serial' && !this.partial) || !patch || typeof patch !== 'object') return false;
    if (Object.keys(patch).some(key => !CONFIG_FIELDS.includes(key))) return false;
    const candidate = { ...(this.desired ?? this.confirmed), ...patch };
    try { virtual(1, candidate); } catch { return false; }
    this.revision++;
    for (const key of Object.keys(patch)) this.fieldVersions[key] = this.revision;
    this.desired = candidate;
    this.emit();
    this.pump();
    return true;
  }

  pump() {
    if (!this.desired || this.pending || !this.fresh || !this.compatible) return;
    const id = this.id();
    const sent = { ...this.desired };
    const kind = this.partial ? 'U' : 'V';
    const mask = CONFIG_FIELDS.reduce((value, field, index) =>
      value | (this.fieldVersions[field] ? 1 << index : 0), 0);
    this.pending = { kind, id, sent, revision: this.revision,
      timer: setTimeout(() => this.timeout(kind, id), this.timeoutMs) };
    if (!this.transmit(this.partial ? partialVirtual(id, mask, sent) : virtual(id, sent))) {
      clearTimeout(this.pending.timer); this.pending = null;
      this.onEvent('Virtual configuration write failed.', 'error');
    }
    this.emit();
  }

  timeout(kind, id) {
    if (!this.pending || this.pending.id !== id || this.pending.kind !== kind) return;
    const timedOut = this.pending;
    clearTimeout(timedOut.timer);
    this.pending = null;
    if (kind === 'V' || kind === 'U') {
      this.onEvent('Virtual acknowledgement timed out. Querying device state before any retry.', 'warning');
      this.queryForReconcile(timedOut.revision, true);
    } else {
      this.awaitingSnapshot = false;
      this.desired = null;
      this.fieldVersions = {};
      this.onEvent('Device state query timed out. Refresh manually before retrying.', 'error');
    }
    this.emit();
  }

  queryForReconcile(revision, uncertain = false) {
    if (!this.send) return;
    this.reconcileRevision = revision;
    this.uncertain = uncertain;
    const id = this.id();
    this.pending = { kind: 'Q', id, timer: setTimeout(() => this.timeout('Q', id), this.timeoutMs) };
    if (!this.transmit(query(id))) {
      clearTimeout(this.pending.timer); this.pending = null;
      this.onEvent('Device state query write failed.', 'error');
    }
    this.emit();
  }

  receive(raw) {
    if (!this.send) return false;
    const message = parseLine(raw);
    if (!message) {
      if (typeof raw === 'string' && raw.startsWith('I,')) {
        this.onEvent('Incompatible device identity.', 'error');
        this.onIncompatible();
      } else this.onEvent('Rejected malformed or unknown serial frame.', 'warning');
      return false;
    }
    if (message.type === 'I') {
      if (this.identity && this.identity.bootId !== message.bootId) {
        if (this.pending?.timer) clearTimeout(this.pending.timer);
        if (this.calibration?.timer) clearTimeout(this.calibration.timer);
        this.pending = this.calibration = null;
        this.desired = this.confirmed = null;
        this.fieldVersions = {};
        this.telemetry = null;
        this.lastSeq = null;
        this.stale = true;
        this.awaitingSnapshot = false;
        this.partial = false;
        this.onEvent(`Device restarted (boot ${message.bootId}).`, 'warning');
      }
      this.identity = message;
      this.emit();
      return true;
    }
    if (message.type === 'T') {
      if (!this.identity) return false;
      if (this.lastSeq !== null) {
        const delta = elapsedSeq(message.seq, this.lastSeq);
        if (delta === 0 || delta >= 0x80000000) return false;
      }
      this.lastSeq = message.seq;
      this.telemetry = message;
      this.lastAt = this.clock();
      this.stale = false;
      this.confirmed = configOf(message);
      if (this.awaitingSnapshot) {
        this.awaitingSnapshot = false;
        if (this.pending?.kind === 'Q') {
          clearTimeout(this.pending.timer); this.pending = null;
        }
        if (this.uncertain) {
          this.desired = null;
          this.fieldVersions = {};
          this.uncertain = false;
          this.onEvent('Device state refreshed after an uncertain acknowledgement. Review before changing values again.', 'warning');
        } else {
          for (const [field, revision] of Object.entries(this.fieldVersions))
            if (revision <= this.reconcileRevision) delete this.fieldVersions[field];
          if (Object.keys(this.fieldVersions).length) {
            this.desired = { ...this.confirmed,
              ...Object.fromEntries(Object.keys(this.fieldVersions).map(field => [field, this.desired[field]])) };
            this.pump();
          } else this.desired = null;
        }
      }
      this.emit();
      return true;
    }
    if (message.type === 'K' || message.type === 'E') {
      if (this.calibration?.id === message.id) {
        clearTimeout(this.calibration.timer); this.calibration = null;
        if (message.type === 'E') this.onEvent(`Calibration rejected: ${message.code}`, 'error');
        else if (message.verb === 'C') this.onEvent('Calibration started.', 'info');
        this.emit(); return true;
      }
      if (!this.pending || this.pending.id !== message.id) return true;
      const { kind, revision } = this.pending;
      if (message.type === 'E' || (message.type === 'K' && message.verb !== kind)) {
        clearTimeout(this.pending.timer); this.pending = null;
        this.awaitingSnapshot = false;
        this.desired = null;
        this.fieldVersions = {};
        this.onEvent(`Device rejected ${kind}: ${message.code ?? message.verb}`, 'error');
        this.emit(); return true;
      }
      clearTimeout(this.pending.timer);
      if (kind === 'V' || kind === 'U') {
        this.pending = null;
        this.queryForReconcile(revision);
      } else {
        this.awaitingSnapshot = true;
        this.pending.timer = setTimeout(() => this.timeout('Q', message.id), this.timeoutMs);
      }
      this.emit(); return true;
    }
    return false;
  }

  tick() {
    if (this.telemetry && !this.stale && this.clock() - this.lastAt >= 1000) {
      this.stale = true;
      this.desired = null;
      this.fieldVersions = {};
      this.awaitingSnapshot = false;
      if (this.pending?.timer) clearTimeout(this.pending.timer);
      this.pending = null;
      this.onEvent('Telemetry stale. Virtual edits cleared.', 'warning');
      this.emit();
    }
  }
}
