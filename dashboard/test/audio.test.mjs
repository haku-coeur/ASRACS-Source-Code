import test from 'node:test';
import assert from 'node:assert/strict';
import { AlertSounds } from '../js/audio.js';

test('browser-only alerts require unlock and valid state transitions', async () => {
  const starts = [];
  const speech = [];
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createOscillator() { return { type: '', frequency: { value: 0 }, connect() { return this; },
      start(at) { starts.push(at); }, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {} }, connect() { return this; } }; }
    close() { this.state = 'closed'; return Promise.resolve(); }
  }
  const prior = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext,
    speechSynthesis: { cancel() {}, speak(value) { speech.push(value.text); } },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } } };
  try {
    const sound = new AlertSounds();
    sound.stateChanged(0, 1, true, true);
    assert.equal(starts.length, 0);
    sound.unlock();
    sound.stateChanged(0, 1, true, true);
    assert.equal(starts.length, 2);
    sound.stateChanged(1, 2, true, false);
    assert.equal(starts.length, 2);
    sound.stateChanged(1, 2, true, true);
    assert.equal(starts.length, 6);
    assert.deepEqual(speech, ['High angle of attack']);
    sound.enabled = false;
    sound.stateChanged(2, 4, true, true);
    assert.equal(starts.length, 6);
    sound.dispose();
  } finally { globalThis.window = prior; }
});
