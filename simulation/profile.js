// Single source for the generic aircraft profile and envelope limits used by
// the browser flight engine (the firmware has no flight model since 0.8.0).
// Values are illustrative educational assumptions, never MQ-9 data.
// Sources and derivations: docs/PHYSICS_VALIDATION.md.

export const AIRCRAFT = Object.freeze({
  massKg: 1000,
  wingAreaM2: 15,
  aspectRatio: 8,
  oswaldEfficiency: 0.8,
  cd0: 0.035,
  cl0: 0.2,
  clSlopePerDeg: 0.08,
  stallAoADeg: 15,
  maxThrustN: 3500,
  // VNE at the model's own sea-level maximum level speed (about 201 kt).
  vneKt: 200,
  // Former 14 CFR 23.337, normal category: 2.1 + 24000/(W+10000) for
  // W = 2205 lb is 4.07, capped at 3.8; negative limit 0.4 x positive.
  loadLimitPositive: 3.8,
  loadLimitNegative: -1.52,
});

export const ENVELOPE_LIMITS = Object.freeze({
  stallWarningMarginDeg: 3,
  aoaHysteresisDeg: 1,
  lowSpeedFactor: 1.1,
  speedHysteresisKt: 2,
  loadHysteresis: 0.1,
  // FAA-H-8083-3C ch. 5 upset parameters.
  pitchUpDeg: 25,
  pitchDownDeg: -10,
  bankDeg: 45,
  attitudeHysteresisDeg: 2,
});

// C++ names for the generated header, in output order.
export const CPP_AIRCRAFT = Object.freeze([
  ['MASS_KG', 'massKg'], ['WING_AREA_M2', 'wingAreaM2'], ['ASPECT_RATIO', 'aspectRatio'],
  ['OSWALD', 'oswaldEfficiency'], ['CD0', 'cd0'], ['CL0', 'cl0'],
  ['CL_ALPHA_PER_DEG', 'clSlopePerDeg'], ['STALL_AOA_DEG', 'stallAoADeg'],
  ['MAX_THRUST_N', 'maxThrustN'], ['VNE_KT', 'vneKt'],
  ['LOAD_LIMIT_POSITIVE', 'loadLimitPositive'], ['LOAD_LIMIT_NEGATIVE', 'loadLimitNegative'],
]);
export const CPP_ENVELOPE = Object.freeze([
  ['STALL_WARNING_MARGIN_DEG', 'stallWarningMarginDeg'], ['AOA_HYSTERESIS_DEG', 'aoaHysteresisDeg'],
  ['LOW_SPEED_FACTOR', 'lowSpeedFactor'], ['SPEED_HYSTERESIS_KT', 'speedHysteresisKt'],
  ['LOAD_HYSTERESIS', 'loadHysteresis'], ['PITCH_UP_DEG', 'pitchUpDeg'],
  ['PITCH_DOWN_DEG', 'pitchDownDeg'], ['BANK_DEG', 'bankDeg'],
  ['ATTITUDE_HYSTERESIS_DEG', 'attitudeHysteresisDeg'],
]);
