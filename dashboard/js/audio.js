// Adapted from ASCS/dashboard/js/audio.js (supplied project).
// ASCS source SHA-256: ab2f41bf1714f6cadb1bcf5f045362fc2e05a38412b73fdc5dd166df98c99ca1
// Browser-only alert aid: no buzzer, servo or physical safety authority.
// ASRACS recovery enums: 0 normal, 1 warning, 2 recovery, 3 climb, 4 landing.
const NORMAL = 0;
const WARNING = 1;
const RECOVERY = 2;
const LANDING = 4;
export const DEMO_STALL = 5;

export class AlertSounds {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.voice = true;
    this.lastCricket = 0;
  }

  unlock() {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  tone(freq, start, length, gain, type = 'sine') {
    if (!this.ready()) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    amp.gain.setValueAtTime(0, start);
    amp.gain.linearRampToValueAtTime(gain, start + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + length);
    osc.connect(amp).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + length + 0.02);
  }

  cricket() {
    const t0 = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) this.tone(3100, t0 + i * 0.07, 0.04, 0.06, 'square');
    this.lastCricket = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  chime() {
    const t0 = this.ctx.currentTime;
    this.tone(880, t0, 0.35, 0.08);
    this.tone(1320, t0 + 0.12, 0.45, 0.06);
  }

  say(text) {
    if (!this.voice || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const Utterance = window.SpeechSynthesisUtterance;
    if (!Utterance) return;
    const utterance = new Utterance(text);
    utterance.rate = 1.1;
    utterance.pitch = 0.85;
    window.speechSynthesis.speak(utterance);
  }

  ready() { return this.enabled && this.ctx?.state === 'running'; }

  stateChanged(previous, next, protection, valid = true) {
    if (!valid || !this.ready()) return;
    if (next === DEMO_STALL && previous !== DEMO_STALL) {
      this.cricket();
      this.say('Stall, stall');
    } else if (next === RECOVERY && previous !== RECOVERY) {
      this.cricket();
      this.say('High angle of attack');
    } else if (next === WARNING && previous === NORMAL && protection) {
      this.chime();
    } else if (next === LANDING && previous !== LANDING) {
      this.chime();
      this.say('Landing demonstration');
    }
  }

  tick(state) {
    if (state === DEMO_STALL && this.ready() && performance.now() - this.lastCricket >= 1500)
      this.cricket();
  }

  dispose() {
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
  }
}
