// Scripted Demo trials, after the three ASCS trials (Deceleration, Pull-up,
// Turn) in ASCS/dashboard/js/scenarios.js. Since 0.7.1 they run on the generic
// physics model: each starts from trim and scripts only the Demo stick,
// throttle and bank, so speed, flight path, AoA and the envelope evolve from
// the force balance instead of being prescribed. Values are generic-profile
// choices, not A350 or MQ-9 data. Browser-only: no wire command is sent.
import { PhysicsDevice } from '../../simulation/physics-device.js';

const ramp = (t, t0, t1, a, b) =>
  t <= t0 ? a : t >= t1 ? b : a + ((b - a) * (t - t0)) / (t1 - t0);

export const SCENARIOS = [
  {
    id: 'deceleration', name: 'Deceleration',
    detail: '5,000 ft · trim at 120 kt, idle from 3 s, nose raised 0.5°/s',
    start: { altitudeFt: 5000, speedKt: 120 },
    create() {
      return t => ({ pitchOffset: Math.min(20, Math.max(0, (t - 3) * 0.5)), rollDeg: 0,
        throttle: t < 3 ? null : 0, done: t >= 45 });
    },
  },
  {
    id: 'pull-up', name: 'Pull-up',
    detail: '5,000 ft · trim at 80 kt · full pull for 5 s, then release',
    start: { altitudeFt: 5000, speedKt: 80 },
    create() {
      return t => ({ pitchOffset: t < 3.5 ? ramp(t, 3, 3.5, 0, 20) : ramp(t, 8, 8.3, 20, 0),
        rollDeg: 0, throttle: null, done: t >= 20 });
    },
  },
  {
    id: 'turn', name: 'Turn',
    detail: '5,000 ft · trim at 68 kt · 30° bank for 30 s at trim thrust',
    start: { altitudeFt: 5000, speedKt: 68 },
    create() {
      return t => {
        const bank = Math.min(ramp(t, 1, 3, 0, 1), ramp(t, 31, 33, 1, 0));
        return { pitchOffset: 1.5 * bank, rollDeg: 30 * bank,
          throttle: null, done: t >= 40 };
      };
    },
  },
];

// The same runner drives Demo and Connected: both fly the browser engine. In
// Connected mode the rig follows the engine's pitch command, so a scenario
// moves the model; `arm` must then be false, because only the physical switch
// arms the rig. `settle` steps the engine 50 ms for the Demo switch debounce
// when nothing else is running it (headless tests); the live app's engine runs
// on its own timer.
export class ScenarioRunner {
  constructor(device, { arm = true, settle = true } = {}) {
    if (!(device instanceof PhysicsDevice)) throw new TypeError('Scenarios require the browser PhysicsDevice');
    this.device = device;
    this.arm = arm;
    this.settle = settle;
    this.active = null;
    this.elapsed = 0;
    this.lastApplied = -Infinity;
  }

  start(id) {
    const definition = SCENARIOS.find(item => item.id === id);
    if (!definition) throw new RangeError('Unknown scenario');
    this.stop();
    this.device.setInitialConditions({ speed: definition.start.speedKt,
      altitude: definition.start.altitudeFt, gamma: 0 });
    if (!this.device.trim()) throw new RangeError(`No trim for ${id}`);
    if (this.arm) {
      this.device.setSwitch(false);              // arms the Demo rig only
      if (this.settle) this.device.step(50);     // complete the simulated LOW debounce
    }
    this.active = { definition, profile: definition.create() };
    this.elapsed = 0;
    this.lastApplied = -Infinity;
    this.step(0);
    return definition;
  }

  step(dt) {
    if (!this.active) return null;
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('scenario dt');
    this.elapsed += dt;
    const { definition, profile } = this.active;
    if (this.elapsed - this.lastApplied >= 0.1 || this.elapsed === 0) {
      const input = profile(this.elapsed);
      if (input.throttle !== null && input.throttle !== this.device.config.throttle)
        this.device.setPhysicsInputs({ throttle: input.throttle });
      this.device.setDemoCommand({ pitchOffset: input.pitchOffset, rollTarget: input.rollDeg });
      this.lastApplied = this.elapsed;
      this.active.input = input;
      if (input.done) {
        this.stop();
        return { id: definition.id, elapsed: this.elapsed, done: true, input };
      }
    }
    return { id: definition.id, elapsed: this.elapsed, done: false, input: this.active.input };
  }

  stop() {
    if (!this.active) return null;
    const definition = this.active.definition;
    this.active = null;
    this.device.setDemoCommand({ pitchOffset: 0, rollTarget: 0 }); // stick released
    return definition;
  }
}
