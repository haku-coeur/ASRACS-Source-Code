// Advisory sequence for the browser flight engine (Demo and Connected; since
// 0.8.0 the firmware has no flight model). The RECOVERY state also drives the
// simulated control law, so `controlLaw: false` (protection off) keeps a
// stall as a WARNING instead of entering RECOVERY. In Connected mode the
// control law shapes the engine's pitch command, which the rig follows.
import { ENVELOPE, ENVELOPE_CAUTION_MASK, ENVELOPE_LIMITS } from './envelope.js';

export const ADVISORY = Object.freeze({ NORMAL: 0, WARNING: 1, RECOVERY: 2, CLIMB: 3, LANDING: 4 });
const UINT32 = 0x100000000;
const elapsed = (now, then) => (now - then + UINT32) % UINT32;

export function createAdvisory() {
  return { recovery: ADVISORY.NORMAL, recoverySince: 0, safeSince: 0, safeTiming: false };
}

// state is updated in place and its new recovery value returned.
// flight: { aoaDeg|AoADeg, speedKt, stallSpeedKt, altitudeFt }.
export function advanceAdvisory(state, envelope, flight, rollDeg, targetAltFt, ms,
  { controlLaw = true, limiting = false } = {}) {
  const A = ADVISORY;
  const aoa = flight.aoaDeg ?? flight.AoADeg;
  const timedOut = state.recovery === A.RECOVERY &&
    elapsed(ms, state.recoverySince) >= 8000 && flight.speedKt < flight.stallSpeedKt;
  if (state.recovery === A.RECOVERY && !controlLaw) {
    state.recovery = A.WARNING;
    state.safeTiming = false;
  }
  if (state.recovery !== A.LANDING && (flight.altitudeFt <= 100 || timedOut)) {
    state.recovery = A.LANDING;
  } else if (state.recovery === A.RECOVERY) {
    if (flight.speedKt >= ENVELOPE_LIMITS.lowSpeedFactor * flight.stallSpeedKt &&
        Math.abs(aoa) < 8 && Math.abs(rollDeg) < 10) {
      if (!state.safeTiming) { state.safeTiming = true; state.safeSince = ms; }
      if (elapsed(ms, state.safeSince) >= 500) { state.recovery = A.CLIMB; state.safeTiming = false; }
    } else state.safeTiming = false;
  } else if (state.recovery === A.LANDING) {
    // Latched until a new V, a physical kill, a fault or a Demo reset.
  } else if ((envelope & ENVELOPE.STALL) && controlLaw) {
    state.recovery = A.RECOVERY;
    state.recoverySince = ms;
    state.safeTiming = false;
  } else if ((envelope & (ENVELOPE_CAUTION_MASK | ENVELOPE.STALL)) || limiting) {
    state.recovery = A.WARNING;
  } else if (state.recovery === A.CLIMB && flight.altitudeFt < targetAltFt - 5) {
    state.recovery = A.CLIMB;
  } else {
    state.recovery = A.NORMAL;
  }
  return state.recovery;
}
