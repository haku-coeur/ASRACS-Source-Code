// spring.js - springs with Apple's two designer-friendly parameters.
//   response: how quickly the value reaches its target, in seconds (not a duration)
//   damping:  1.0 = critically damped (no overshoot); below 1 bounces
// Every animation starts from the current on-screen value and keeps its velocity when
// re-targeted, so anything can be grabbed or redirected mid-flight.

export class Spring {
  constructor(value = 0, { response = 0.4, damping = 1 } = {}) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.response = response;
    this.damping = damping;
  }

  configure({ response = this.response, damping = this.damping } = {}) {
    this.response = response;
    this.damping = damping;
    return this;
  }

  // Move toward a new target. Pass a velocity (units/s) to hand off a gesture's speed.
  to(target, velocity) {
    this.target = target;
    if (velocity !== undefined) this.velocity = velocity;
    return this;
  }

  // Follow a finger 1:1: no animation, no velocity.
  jump(value) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    return this;
  }

  step(dt) {
    const stiffness = (2 * Math.PI / this.response) ** 2;
    const friction = (4 * Math.PI * this.damping) / this.response;
    let remaining = Math.min(dt, 0.1);
    while (remaining > 0) {
      const h = Math.min(remaining, 1 / 480);
      const accel = -stiffness * (this.value - this.target) - friction * this.velocity;
      this.velocity += accel * h;
      this.value += this.velocity * h;
      remaining -= h;
    }
    if (Math.abs(this.value - this.target) < 1e-4 && Math.abs(this.velocity) < 1e-3) {
      this.value = this.target;
      this.velocity = 0;
    }
    return this.value;
  }

  get settled() {
    return this.value === this.target && this.velocity === 0;
  }
}

// Where a flick will come to rest (Apple's projection, the same curve as scroll deceleration).
export function project(velocity, decelerationRate = 0.998) {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

// Past a boundary, follow less and less: real things slow down before they stop.
export function rubberband(overshoot, dimension, constant = 0.55) {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

// Velocity from the last ~100 ms of pointer samples.
export class VelocityTracker {
  constructor(windowMs = 100) {
    this.windowMs = windowMs;
    this.samples = [];
  }

  reset() {
    this.samples = [];
  }

  add(value, time = performance.now()) {
    this.samples.push({ value, time });
    while (this.samples.length > 2 && time - this.samples[0].time > this.windowMs) this.samples.shift();
  }

  // units per second
  get velocity() {
    if (this.samples.length < 2) return 0;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const dt = last.time - first.time;
    return dt > 0 ? ((last.value - first.value) / dt) * 1000 : 0;
  }
}

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
