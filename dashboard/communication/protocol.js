// Two line formats share this module (docs/PROTOCOL.md):
//  * Engine frames (version 2): the browser Demo engine's I/T/K/E frames, used
//    in both modes, plus the legacy v1/v2 device frames that Flight Analysis
//    still imports (parseLine).
//  * Rig protocol v6: the ESP32 servo rig's I/D/W/N/K/E/H/R frames and the
//    Q/P/C/BENCH_CAL_UNCOUPLED/S/X/G/L commands (parseRigLine and the rig* builders).
export const PROTOCOL_VERSION = 2;
export const RIG_PROTOCOL_VERSION = 6;
const UINT32_MAX = 0xffffffff;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const UNSIGNED = /^(?:0|[1-9]\d*)$/;
const TOKEN = /^[A-Z][A-Z0-9_]*$/;

function finite(value, min, max) {
  if (typeof value !== 'string' || !NUMBER.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function unsigned(value, max = UINT32_MAX) {
  if (typeof value !== 'string' || !UNSIGNED.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= max ? number : null;
}

function flag(value) {
  return value === '0' ? false : value === '1' ? true : null;
}

function frame(value) {
  if (typeof value !== 'string') return null;
  const line = value.replace(/\r?\n$/, '');
  if (!line || /[\r\n\x00-\x1f\x7f-\xff]/.test(line) || line.length > 512) return null;
  return line.split(',');
}

// The live link is strict v2. Offline analysis passes { legacy: true } so that
// recordings captured with protocol v1 (24-field T, no envelope) still import;
// their T frames carry protocol: 1 and null envelope/loadFactor.
export function parseLine(value, { legacy = false } = {}) {
  const fields = frame(value);
  if (!fields) return null;
  const [type] = fields;
  if (type === 'I') {
    const version = fields[2] === String(PROTOCOL_VERSION) ? PROTOCOL_VERSION
      : legacy && fields[2] === '1' ? 1 : null;
    if (fields.length !== 6 || fields[1] !== 'ASRACS' || version === null ||
        fields[3] !== 'B' || fields[5] !== 'INHIBITED') return null;
    const bootId = unsigned(fields[4]);
    return bootId === null ? null : { type, name: fields[1], version, variant: fields[3], bootId, capability: fields[5] };
  }
  if (type === 'K' || type === 'E') {
    if (fields.length !== 3) return null;
    const id = unsigned(fields[1], 65535);
    if (id === null || (type === 'K' && id === 0) || !TOKEN.test(fields[2])) return null;
    return type === 'K' ? { type, id, verb: fields[2] } : { type, id, code: fields[2] };
  }
  if (type === 'M') {
    if (fields.length !== 19 || fields[1] !== '1') return null;
    const values = [unsigned(fields[2]), unsigned(fields[3]), flag(fields[4]),
      unsigned(fields[5], 1), unsigned(fields[6]),
      finite(fields[7], 0, 2), finite(fields[8], 0, 200000),
      ...fields.slice(9, 13).map(value => finite(value, -1e9, 1e9)),
      finite(fields[13], -90, 90), finite(fields[14], -200, 200),
      finite(fields[15], -20, 20), finite(fields[16], 0, 300),
      finite(fields[17], 0, 10000), finite(fields[18], -100000, 100000)];
    if (values.some(value => value === null)) return null;
    const [seq, ms, valid, confidence, flags, densityKgM3, dynamicPressurePa,
      liftN, dragN, thrustN, weightN, flightPathDeg, aoaDeg, loadFactor,
      speedKt, altitudeFt, verticalSpeedFpm] = values;
    return { type, version: 1, seq, ms, valid, confidence, flags,
      densityKgM3, dynamicPressurePa, liftN, dragN, thrustN, weightN,
      flightPathDeg, aoaDeg, loadFactor, speedKt, altitudeFt, verticalSpeedFpm };
  }
  if (type === 'H') {
    if (fields.length !== 7 || fields[1] !== '1') return null;
    const values = [unsigned(fields[2]), unsigned(fields[3]), unsigned(fields[4]),
      unsigned(fields[5]), flag(fields[6])];
    if (values.some(value => value === null) || values[3] !== 256 || !values[4] ||
        values[2] < values[1] || values[2] - values[1] > values[3]) return null;
    const [bootId, oldest, next, capacity, volatile] = values;
    return { type, version: 1, bootId, oldest, next, capacity, volatile };
  }
  if (type === 'R') {
    if (fields.length !== 18 || fields[1] !== '1') return null;
    const kind = unsigned(fields[4], 1);
    if (kind === null) return null;
    const values = [unsigned(fields[2]), unsigned(fields[3]), unsigned(fields[5], 3),
      unsigned(fields[6]), ...fields.slice(7, 13).map(value => finite(value, -100000, 100000)),
      finite(fields[13], -180, 180), finite(fields[14], -180, 180),
      finite(fields[15], 0, 300), finite(fields[16], 0, 10000),
      finite(fields[17], -100000, 100000)];
    if (values.some(value => value === null)) return null;
    const [index, ms, state, flags, ax, ay, az, gx, gy, gz, pitch, roll,
      speedKt, altitudeFt, verticalSpeedFpm] = values;
    return { type, version: 1, index, ms, kind, state, flags, ax, ay, az,
      gx, gy, gz, pitch, roll, speedKt, altitudeFt, verticalSpeedFpm };
  }
  const protocol = fields.length === 27 ? 2 : legacy && fields.length === 25 ? 1 : null;
  if (type !== 'T' || protocol === null) return null;
  const values = [
    unsigned(fields[1]), unsigned(fields[2]), unsigned(fields[3], 3),
    flag(fields[4]), flag(fields[5]), flag(fields[6]),
    finite(fields[7], -180, 180), finite(fields[8], -180, 180),
    finite(fields[9], -200, 200), finite(fields[10], -2000, 2000),
    finite(fields[11], -2000, 2000), flag(fields[12]), flag(fields[13]),
    finite(fields[14], -10, 25), finite(fields[15], 0, 10000),
    finite(fields[16], 0, 300), finite(fields[17], 0, 10000),
    finite(fields[18], -10000, 10000), finite(fields[19], 0, 1),
    unsigned(fields[20], 4), unsigned(fields[21]), unsigned(fields[22]),
    flag(fields[23]), finite(fields[24], -20, 20),
    ...(protocol === 2 ? [unsigned(fields[25], 511), finite(fields[26], -20, 20)] : []),
  ];
  if (values.some(value => value === null)) return null;
  const [seq, ms, state, killed, sensorValid, calibrated, pitch, roll, aoa,
    pitchRate, rollRate, link, protection, targetPitch, targetAlt, speed,
    altitude, vs, throttle, recovery, drops, errors, calibrating, gamma,
    envelope = null, loadFactor = null] = values;
  return { type, protocol, seq, ms, state, killed, sensorValid, calibrated, pitch, roll,
    aoa, pitchRate, rollRate, link, protection, targetPitch, targetAlt, speed,
    altitude, vs, throttle, recovery, drops, errors, calibrating, gamma,
    envelope, loadFactor };
}

function idField(id) {
  if (!Number.isInteger(id) || id < 1 || id > 65535) throw new RangeError('id must be an integer from 1 to 65535');
  return id;
}

export function query(id) { return `Q,${idField(id)}\n`; }
export function ping(id) { return `P,${idField(id)}\n`; }
export function calibrate(id) { return `C,${idField(id)}\n`; }
export function logRead(id, cursor = 0, count = 16) {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > UINT32_MAX) throw new RangeError('cursor');
  if (!Number.isInteger(count) || count < 0 || count > 16) throw new RangeError('count');
  return `L,${idField(id)},${cursor},${count}\n`;
}

export function virtual(id, config) {
  if (config === null || typeof config !== 'object') throw new TypeError('config is required');
  const limits = { gamma: [-20, 20], targetPitch: [-10, 25], targetAlt: [0, 10000],
    speed: [0, 300], throttle: [0, 1] };
  const values = Object.entries(limits).map(([key, [min, max]]) => {
    const value = config[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      throw new RangeError(`${key} must be finite and within ${min}..${max}`);
    return Number(value.toFixed(3));
  });
  // Onboard envelope monitoring cannot be disabled from a host in v2.
  const protection = config.protection;
  if (protection !== true && protection !== 1)
    throw new RangeError('protection must be on (true or 1) in protocol v2');
  const line = `V,${idField(id)},${values.join(',')},${Number(protection)}\n`;
  if (line.length - 1 > 96) throw new RangeError('command exceeds 96 characters');
  return line;
}

export function partialVirtual(id, mask, config) {
  if (!Number.isInteger(mask) || mask < 1 || mask > 63) throw new RangeError('mask');
  const full = virtual(id, config).trimEnd().split(',');
  const line = `U,${idField(id)},${mask},${full.slice(2).join(',')}\n`;
  if (line.length - 1 > 96) throw new RangeError('command exceeds 96 characters');
  return line;
}

export const command = { query, ping, calibrate, virtual, partialVirtual, logRead };

// ---------------------------------------------------------------------------
// Rig protocol v6 (ESP32, firmware 0.9): measured pitch and SG90 180 servo drive.
export const DRIVE_STATES = Object.freeze(['OFF', 'READY', 'MOVING', 'HOLDING', 'CALIBRATING', 'FAULT']);
export const DRIVE_FAULTS = Object.freeze([
  'none',
  'travel guard: the model moved more than 12° from its start during calibration (a horn far off-centre?)',
  'not following: the model did not reach the commanded angle (blocked shaft or slipping horn)',
  'no rotation: the shaft did not move with the servo (no power or signal, or the horn is off)',
  'servos disagree or implausible response: check both horns are on their splines and the IMU is on the pitch axis',
  'level pulse outside 1000–2000 µs: refit the horn one spline tooth closer to level',
  'interrupted: switch, IMU or stop during calibration, or the model was moving',
  'pitch limit trip: model beyond ±40°',
  'calibration timeout',
  'IMU fault: five MPU6050 reads failed in a row (I2C bus reset); open the switch to clear',
]);
export const CAL_STEPS = Object.freeze(['idle', 'settling', 'attaching at the current angle',
  'measuring 6° nose up', 'measuring 6° nose down', 'returning to the start pitch']);
// A,id,mode: what one calibration run covers.
export const CAL_MODES = Object.freeze(['both servos', 'left servo only', 'right servo only', 'pair check']);
export const RIG_LIMIT_DEG = 30;

const pulse = value => {
  const number = unsigned(value, 2500);
  return number !== null && (number === 0 || number >= 500) ? number : null;
};

export function parseRigLine(value) {
  const fields = frame(value);
  if (!fields) return null;
  const [type] = fields;
  if (type === 'I') {
    if (fields.length !== 6 || fields[1] !== 'ASRACS' || fields[2] !== String(RIG_PROTOCOL_VERSION) ||
        fields[3] !== 'B' || fields[5] !== 'SERVO180') return null;
    const bootId = unsigned(fields[4]);
    return bootId === null ? null : { type, name: fields[1], version: RIG_PROTOCOL_VERSION,
      variant: fields[3], bootId, capability: fields[5] };
  }
  if (type === 'K' || type === 'E' || type === 'H') return parseLine(value);
  // N,key,value: a notice for the event log (N,reset,POWERON at boot and on Q).
  if (type === 'N') {
    if (fields.length !== 3 || !/^[a-z]{1,16}$/.test(fields[1]) || !/^[A-Z0-9_]{1,24}$/.test(fields[2])) return null;
    return { type, key: fields[1], value: fields[2] };
  }
  if (type === 'D') {
    if (fields.length !== 26) return null;
    const values = [
      unsigned(fields[1]), unsigned(fields[2]), unsigned(fields[3], 3),
      flag(fields[4]), flag(fields[5]), flag(fields[6]), flag(fields[7]),
      finite(fields[8], -180, 180), finite(fields[9], -180, 180),
      finite(fields[10], -2000, 2000), finite(fields[11], -2000, 2000),
      flag(fields[12]), unsigned(fields[13]), unsigned(fields[14]), unsigned(fields[15], 65535),
      flag(fields[16]), unsigned(fields[17], 5), flag(fields[18]), unsigned(fields[19], 6),
      unsigned(fields[20], 9), finite(fields[21], -RIG_LIMIT_DEG, RIG_LIMIT_DEG),
      pulse(fields[22]), pulse(fields[23]), finite(fields[24], 1, 60), unsigned(fields[25], 3),
    ];
    if (values.some(item => item === null)) return null;
    const [seq, ms, state, killed, sensorValid, calibrated, calibrating, pitch, roll,
      pitchRate, rollRate, link, drops, errors, flags, armed, drive, servoCalibrated,
      calStep, fault, target, leftUs, rightUs, speed, calMode] = values;
    return { type, seq, ms, state, killed, sensorValid, calibrated, calibrating, pitch, roll,
      pitchRate, rollRate, link, drops, errors, flags, armed, drive, servoCalibrated,
      calStep, fault, target, leftUs, rightUs, speed, calMode };
  }
  if (type === 'W') {
    // W,3,valid,haveL,haveR,centerL,usPerDegL,signL,centerR,usPerDegR,signR,limit
    if (fields.length !== 12 || fields[1] !== '3') return null;
    const sign = item => item === '1' ? 1 : item === '-1' ? -1 : null;
    const values = [flag(fields[2]), flag(fields[3]), flag(fields[4]),
      finite(fields[5], 500, 2500), finite(fields[6], 1, 30), sign(fields[7]),
      finite(fields[8], 500, 2500), finite(fields[9], 1, 30), sign(fields[10]),
      finite(fields[11], 1, 90)];
    if (values.some(item => item === null)) return null;
    const [valid, haveL, haveR, centerL, usPerDegL, signL, centerR, usPerDegR, signR, limitDeg] = values;
    if (valid && !(haveL && haveR)) return null;
    return { type, version: 3, valid, haveL, haveR, centerL, usPerDegL, signL,
      centerR, usPerDegR, signR, limitDeg };
  }
  if (type === 'R') {
    if (fields.length !== 18 || fields[1] !== '2') return null;
    const kind = unsigned(fields[4], 1);
    const values = [unsigned(fields[2]), unsigned(fields[3]), kind, unsigned(fields[5], 3),
      unsigned(fields[6]), ...fields.slice(7, 13).map(item => finite(item, -100000, 100000)),
      finite(fields[13], -180, 180), finite(fields[14], -180, 180),
      finite(fields[15], -90, 90), pulse(fields[16]), pulse(fields[17])];
    if (values.some(item => item === null)) return null;
    const [index, ms, kindValue, state, flags, ax, ay, az, gx, gy, gz, pitch, roll,
      targetDeg, leftUs, rightUs] = values;
    return { type, version: 2, index, ms, kind: kindValue, state, flags, ax, ay, az,
      gx, gy, gz, pitch, roll, targetDeg, leftUs, rightUs };
  }
  return null;
}

// Servo calibration spins the servos, so the firmware only starts it on this
// explicit word. mode 0 both servos (sent without a mode), 1 left only,
// 2 right only, 3 pair check.
export const BENCH_CAL_COMMAND = 'BENCH_CAL_UNCOUPLED';
export function rigServoCalibrate(id, mode = 0) {
  if (!Number.isInteger(mode) || mode < 0 || mode > 3) throw new RangeError('calibration mode must be 0..3');
  return mode ? `${BENCH_CAL_COMMAND},${idField(id)},${mode}\n` : `${BENCH_CAL_COMMAND},${idField(id)}\n`;
}
export function rigServoStop(id) { return `X,${idField(id)}\n`; }
export function rigTarget(id, pitchDeg) {
  if (typeof pitchDeg !== 'number' || !Number.isFinite(pitchDeg)) throw new RangeError('target pitch');
  const value = Math.max(-RIG_LIMIT_DEG, Math.min(RIG_LIMIT_DEG, pitchDeg));
  return `S,${idField(id)},${Number(value.toFixed(2))}\n`;
}
export function rigSpeed(id, dps) {
  if (typeof dps !== 'number' || !Number.isFinite(dps) || dps < 1 || dps > 60) throw new RangeError('ramp speed must be 1..60 deg/s');
  return `G,${idField(id)},${Number(dps.toFixed(1))}\n`;
}
export const rigCommand = { query, ping, calibrate, servoCalibrate: rigServoCalibrate,
  target: rigTarget, stop: rigServoStop, speed: rigSpeed, logRead };
