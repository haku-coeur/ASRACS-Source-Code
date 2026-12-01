# ASRACS serial protocol v6 (servo rig)

USB serial, 115200 baud, 8N1, ASCII CSV, LF terminator (CRLF accepted). Commands have at most 96 characters, device lines at most 512. Overflow discards the entire line through its terminator. Receivers reject nonfinite numbers, missing or extra fields, trailing junk and out-of-range values.

Protocol v6 is spoken by firmware 0.9.0 and later (0.8.2–0.8.3 spoke v5 for MG90S 360° servos): the ESP32 is a **servo rig**. It measures the model's pitch with the MPU6050 and positions the model with two SG90 180° positional servos. It has no flight model. The aircraft is flown by the browser flight engine, the same one used in Demo; in Connected mode the engine flies on the rig's measured pitch and streams its pitch command back to the rig ([architecture](ARCHITECTURE.md)).

Every servo interlock is enforced on the ESP32. No host message can override the physical switch, the arming rule, the IMU gate, the ±30° limit or a latched fault.

## Changes from v5 (firmware 0.8.3, MG90S 360)

| Area | v5 | v6 |
| --- | --- | --- |
| Identity | `I,ASRACS,5,B,boot,SERVO360` | `I,ASRACS,6,B,boot,SERVO180`; the 0.9 dashboard refuses v5 |
| Servos | MG90S 360° continuous: pulse = speed | SG90 180° positional: pulse = angle, commanded angle ramped at the speed setting |
| `G` | Cruise speed 5–30 °/s | Ramp speed 1–60 °/s (15 at boot) |
| `W` | `W,2`: stop zones, dead bands, speed gains | `W,3`: level pulse, µs per degree and direction per servo |
| Calibration steps | settle, left/right stop zone, speed up/down, return | settle, attach, measure up, measure down, return (all modes) |
| Mode 3 | Pair speed (sets the gain) | Pair check (verifies, changes nothing) |
| HOLDING | Signals removed | Signal held at the target angle |
| NVS servo record | versions 1, 2 | version 3; older records ignored |

## Changes from v4 (firmware 0.8.1)

| Area | v4 | v5 |
| --- | --- | --- |
| Identity | `I,ASRACS,4,…` | `I,ASRACS,5,B,boot,SERVO360`; the 0.8.2 dashboard refuses v4 |
| Servo calibration | `A,id[,mode]` | `BENCH_CAL_UNCOUPLED[,id[,mode]]` only; `A` is refused with `VERB`. Typed by hand without an id it is acknowledged as `K,0,A`. |
| Notices | — | `N,imu,…` and `N,cal,…` (0.8.3, below), and `N,reset,REASON` at boot and after `Q` (`POWERON`, `EXT`, `SW`, `PANIC`, `INT_WDT`, `TASK_WDT`, `WDT`, `DEEPSLEEP`, `BROWNOUT`, `SDIO`, `UNKNOWN`) |
| Faults | 0–8 | adds 9 IMU: five MPU6050 reads failed in a row |
| Flags | up to 8192 | adds 16384: IMU fault latched |
| Timing and limits | closing debounce 50 ms, trip 33° | closing debounce 30 ms, trip 40° (32° before 1 Dec 2026) |
| LED | blink patterns | on when armed and healthy, off when killed or faulted |

## Changes from v3 (firmware 0.8.0)

| Area | v3 | v4 |
| --- | --- | --- |
| Identity | `I,ASRACS,3,B,boot,SERVO360` | `I,ASRACS,4,B,boot,SERVO360`. The 0.8.1 dashboard refuses v3 devices; reflash. |
| Servo calibration | `A,id`: both servos only | `A,id[,mode]`: 0 both (default), 1 left only, 2 right only, 3 pair speed. New refusal `PAIR`. |
| `D` | 24 fields | 25 fields: adds `calMode` |
| `W` | `W,1`, both servos or nothing | `W,2`: which servos are known, single-servo rates, where the gain came from |
| NVS servo record | version 1 | version 2, which can hold one servo; version 1 records still load |

## Changes from v2 (firmware 0.7)

| Area | v2 | v3 |
| --- | --- | --- |
| Identity | `I,ASRACS,2,B,boot,INHIBITED` | `I,ASRACS,3,B,boot,SERVO360`. The 0.8 dashboard refuses v2 devices; reflash. |
| Telemetry | `T` with 26 fields: onboard model, AoA, envelope | `D` with 24 fields: attitude, switch, arming and servo state. No model, AoA or envelope on the device. |
| Model sidecar | `M` about once a second | Removed |
| Configuration | `V` / `U` set virtual conditions | Removed (refused with `E,0,VERB`). Speed, altitude, throttle and the starting state are set in the browser engine. |
| Servo commands | None; outputs inhibited | `A` calibrate, `S` target pitch, `X` stop, `G` speed |
| Servo calibration report | — | `W` |
| RAM log row | `R,1,…,speed,altitude,vs` | `R,2,…,targetDeg,leftUs,rightUs` |
| Diagnostic flags | 1–2048 | Adds 4096 (servos not calibrated) and 8192 (servo outputs active). 1024 now means "not armed". |

Flight Analysis still imports v1 and v2 recordings and `R,1` onboard exports.

The browser engine keeps using the v2 `I`/`T`/`M` shapes internally between `simulation/physics-device.js` and the dashboard, in both modes. They never cross the serial port. Its identity still ends in `INHIBITED` because the engine has no outputs of its own.

## Host requests

IDs are integers 1..65535. The device answers each request with `K,id,verb` (accepted) or `E,id,code` (refused). `E,0,code` reports a line that could not be parsed far enough to read an ID.

| Request | Meaning | Accepted when | Refusal codes |
| --- | --- | --- | --- |
| `Q,id` | Identity, a `D` snapshot, then the `W` report | Always | — |
| `P,id` | Heartbeat. The dashboard sends one every 500 ms. | Always | — |
| `C,id` | IMU calibration (stationary, level) | Switch **open**: the servos have no power | `KILLED` (switch closed), `BUSY` |
| `BENCH_CAL_UNCOUPLED[,id[,mode]]` | Servo calibration. Mode 0 both servos (default), 1 left only, 2 right only, 3 pair check ([below](#servo-calibration-a)). Never started at boot; no single-letter form | Switch **closed**, armed, IMU ACTIVE, \|pitch\| ≤ 18°. Mode 3 also needs both servos calibrated. | `SWITCH`, `ARM`, `IMU`, `LEVEL`, `PAIR`, `BUSY`, `RANGE` (mode not 0..3) |
| `S,id,deg` | Target pitch. −90..90 is parsed; the rig clamps to ±30°. | Always acknowledged. It is used only if every interlock holds. | `RANGE` |
| `X,id` | Stop: drop the target, cancel calibration, outputs off, clear a fault | Always. A limit fault stays while \|pitch\| > 40°. | — |
| `G,id,dps` | Ramp speed: how fast the commanded servo angle moves, 1..60 °/s. Default 15 at every boot. | Always | `RANGE` |
| `L,id,cursor,count` | Read the RAM log (below) | No read in progress | `BUSY`, `GAP` |

Framing errors are `FRAME`, `ID`, `VERB` and `RANGE`. Every valid request refreshes host liveness (`link`).

`S` is fire-and-forget. While the rig follows, the dashboard sends the engine's pitch command at most every 40 ms. **A target older than 500 ms is stale: the rig removes the servo signals and waits** (`READY`). A crashed tab, a closed port or a frozen browser therefore stops the servos within half a second. The rig does not depend on the heartbeat for this.

Acknowledgement of `C` or `A` means the calibration started. Progress and the result are in `D` (`calibrating`, `calibrated`, `drive`, `calStep`, `fault`) and, for the servos, in the next `W`.

## Device identity

`I,ASRACS,4,B,bootId,SERVO360`. `B` is the final servo-only rig (plan Version B). `bootId` is a random unsigned 32-bit value, new at every boot. The identity is sent at boot and on every `Q`. The dashboard accepts the device only after this line. A changed boot ID clears all host state, and the operator must re-arm the switch if it was closed through the restart.

## Rig telemetry (D, 20 Hz)

`D,seq,ms,state,killed,sensorValid,calibrated,calibrating,pitch,roll,pitchRate,rollRate,link,drops,errors,flags,armed,drive,servoCalibrated,calStep,fault,target,leftUs,rightUs,speed,calMode`

25 fields after `D`:

| Field | Values |
| --- | --- |
| `seq`, `ms` | uint32 sequence and uptime, wrapping |
| `state` | IMU monitor: 0 KILLED (switch open), 1 CALIBRATING, 2 SENSOR_FAULT, 3 ACTIVE |
| `killed`, `sensorValid`, `calibrated`, `calibrating` | 0 or 1 |
| `pitch`, `roll` | Filtered MPU6050 attitude, degrees. **Pitch is the only measured flight quantity.** Roll is reported for diagnostics; the dashboard flies a virtual bank. |
| `pitchRate`, `rollRate` | Body rates q, p, °/s |
| `link` | 1 while a valid host request arrived within 1500 ms |
| `drops`, `errors` | Skipped `D` frames; malformed commands plus sensor, calibration and storage errors |
| `flags` | Diagnostic bits, below |
| `armed` | 1 once the switch has been seen **open** since power-up |
| `drive` | 0 OFF, 1 READY (limp), 2 MOVING (ramping), 3 HOLDING (signal held), 4 CALIBRATING, 5 FAULT |
| `servoCalibrated` | 1 when a plausible servo calibration is loaded |
| `calStep` | 0 idle, 1 settle, 2 attach, 3 measure nose-up, 4 measure nose-down, 5 return |
| `fault` | 0 none, 1 TRAVEL, 2 STALL, 3 NO_ROTATION, 4 AXIS, 5 NO_STOP, 6 INTERRUPTED, 7 LIMIT, 8 TIMEOUT, 9 IMU |
| `target` | Current target pitch, ±30° |
| `leftUs`, `rightUs` | Pulse width being output, µs, or 0 when that servo has no signal |
| `speed` | Ramp speed setting, 1..60 °/s |
| `calMode` | Mode of the current or last servo calibration: 0 both, 1 left, 2 right, 3 pair speed |

The dashboard treats the rig as stale after 1000 ms without a valid `D`.

### Drive states and interlocks

The servo controller (`firmware/asracs/servo_drive.cpp`) drives two **SG90 180° positional servos**: the pulse width sets an angle. It runs every 10 ms after the IMU and switch are sampled. Its checks run in this order, and the first one that applies wins:

1. **Switch open** → OFF, no signal (servos limp), fault and calibration cleared. On re-arming the target resets to the measured pitch. Opening the switch also removes servo power in hardware.
2. **IMU fault latched** (five failed reads in a row) → fault IMU, until the switch opens.
3. **Not armed** → OFF (or fault INTERRUPTED during calibration). **IMU not ACTIVE** or **pitch not finite** → holds the current commanded angle for up to 0.5 s while actively following a fresh target or calibrating, then OFF (or fault INTERRUPTED during calibration).
4. **|pitch| > 40°** → fault LIMIT, latched. Targets stay clamped to ±30°; the 10° margin covers bounce and overshoot. Note the end stops at about ±35°: a model held against them does not reach the trip.
5. **Fault latched** → no signal until `X` or the switch opens.
6. **Calibrating** → the calibration sequence.
7. **Not calibrated** → OFF.
8. **No target within 500 ms** → READY: no signal, servos limp.
9. Otherwise the commanded angle **ramps** toward the target (MOVING) and is **held** there with the signal on (HOLDING).

**Ramping sets the rotation speed.** An SG90 always moves to its commanded angle at full speed (about 0.1 s per 60°). The rig therefore moves the commanded angle toward the target at the ramp speed (`G`, 1–60 °/s, 15 at boot), one small step per 10 ms tick, and the servos follow that slow path. Pulses are whole microseconds (about 0.1° each), so very slow ramps move in tiny steps.

**Soft start.** Whenever the signals come on (first target after READY, re-arming, or the start of a calibration), the first commanded angle is the measured pitch, so each servo is told to hold where it already is instead of snapping to an old angle.

**Both servos, one angle.** Each servo has its own calibration: the pulse that holds the model level, its microseconds per degree and its direction. Both are commanded to the same pitch, so with correct calibrations they agree and do not fight through the dowel. If they disagree (for example a horn slipped on its spline), the pair check fails.

**Tracking check.** Once the ramp has arrived and 0.8 s has passed, the measured pitch must stay within 12° of the commanded angle. If it does not for 1.5 s (blocked shaft, slipping horn), the outputs are removed and fault STALL latches.

### Servo calibration (A)

Calibration needs servo power, so it runs with the switch **closed**. It is the reverse of the IMU calibration. The model must start within ±18° of level and stay within ±12° of its start; leaving that band is fault TRAVEL. The run must finish within 60 s. Every mode runs the same five steps.

| Mode | Mechanical set-up | Result |
| --- | --- | --- |
| 0 both | Both horns on the dowel | Both servos calibrated together. Exact only for a matched pair; modes 1 and 2 are more accurate |
| 1 left only | **Right horn off the dowel** | Left servo; the right servo never gets a pulse |
| 2 right only | **Left horn off the dowel** | Right servo |
| 3 pair check | Both horns on, after 1 and 2 | Checks both servos put the model where commanded (within 2.5°). Changes nothing; fails AXIS if they disagree |

A one-servo run keeps the other servo's values. The rig follows targets only when both servos are calibrated. After mode 1 alone it stays OFF and reports "left done".

| Step | What the rig does |
| --- | --- |
| 1 settle | Signals off; waits until the model is still (< 3 °/s). Fails INTERRUPTED if it is still moving after 3 s. |
| 2 attach | Soft start: the servo(s) are commanded to the measured pitch with the current (or nominal 1500 µs, 10.5 µs/°) mapping and held for 0.5 s. A horn fitted far off-centre swings the model here, and the travel guard stops it. |
| 3 up | The commanded angle ramps 6° nose-up at 8 °/s; after 0.7 s to settle, the IMU pitch is averaged for 0.3 s. |
| 4 down | The same at 6° nose-down from the start. From the two points: microseconds per degree, direction, and the pulse that gives 0° (level). NO_ROTATION: the model moved less than 0.3° per commanded degree. AXIS: more than 3°, or µs per degree outside 5–20. NO_STOP: level pulse outside 1000–2000 µs. |
| 5 return | Ramps back to the starting pitch with the new mapping and checks it arrived within 2.5° (STALL otherwise). The result is saved to NVS (key `srv`, record version 3, CRC-checked), the signals are removed, and a `W` report follows. |

Calibration records from the MG90S 360 firmware (versions 1 and 2) are ignored, so the rig asks for a new calibration after the update.

### Servo calibration report (W)

`W,3,valid,haveL,haveR,centerL,usPerDegL,signL,centerR,usPerDegR,signR,limitDeg`

Sent after `Q`, at boot, and after every calibration attempt. `valid` = both servos calibrated: the rig may move. `haveL`/`haveR` = that servo has been measured; its values are the nominal defaults otherwise. `center` is the pulse (µs) that holds the model level, `usPerDeg` the pulse change per degree of pitch, `sign` +1 when a higher pulse raises the nose (mirrored servos normally have opposite signs). `limitDeg` is the firmware pitch limit, 30.

## Notices (N)

`N,key,VALUE`, key in lower case, value in capitals, digits and underscores. For the event log only; they never change state.

| Notice | Sent | Meaning |
| --- | --- | --- |
| `N,reset,REASON` | Boot and `Q` | `esp_reset_reason()`: POWERON, EXT, SW, PANIC, INT_WDT, TASK_WDT, WDT, DEEPSLEEP, BROWNOUT, SDIO, UNKNOWN |
| `N,imu,WHOxx_ATyy` / `N,imu,NO_ANSWER` | Boot and `Q` | The MPU6050-family chip answered at address 0xyy with ID 0xxx; or nothing answered at 0x68 or 0x69. Any ID except 0x00 and 0xFF is accepted (clone boards report 0x70, 0x71, 0x73, 0x75, 0x98 …); the data checks decide if it is usable |
| `N,cal,REASON` | When an IMU calibration fails | SWITCH_CLOSED, BAD_SAMPLE, SAMPLE_GAP (> 100 ms between samples), GYRO_OFFSET (> 20 °/s at rest), MOTION (> 3 °/s jump between samples), GRAVITY (not 1 g ± 0.12), TILT_MOVED (> 2° spread), GYRO_NOISE, MOUNT_OVER_15 (> 15° from level) |

## Diagnostic flags

| Flag | Meaning |
| ---: | --- |
| 1 | IMU unavailable or failed validation (transfers, finite values, 0.3–2.5 g, gyro below ±250 °/s, attitude bounds). |
| 2 | IMU calibration missing. It needs 200 samples within 0.12 g of gravity, no jump above 3 °/s between samples, a gyro offset within ±20 °/s (averaged out as bias), and a mounting offset within ±15°. |
| 4 | Physical switch open. Open takes effect at once; closed must be stable for 30 ms (no hardware debounce on D4). |
| 8 | No valid host request for 1500 ms. |
| 32 | Accelerometer norm more than 0.25 g from 1 g; gravity correction withheld. |
| 64 | At least one RAM log record overwritten. |
| 512 | Gyro-only attitude for up to 250 ms after gravity became implausible. |
| 1024 | Not armed: the switch was closed at power-up and has not been opened since. |
| 2048 | The previous reset was abnormal: panic, watchdog or brownout. |
| 4096 | Servo calibration missing. |
| 8192 | A servo signal is being output now. |
| 16384 | IMU fault latched: five MPU6050 reads failed in a row. The bus was reset (16 SCL clocks and a STOP) and the sensor re-initialized at 100 kHz; the servos stay off until the switch opens. |

## Status LED (GPIO2)

| Pattern | Meaning |
| --- | --- |
| On | Armed: switch closed, IMU working, no fault (also while calibrating the servos) |
| Off | Killed (switch open), IMU fault, or a latched servo fault |

## Onboard recording and retrieval

`L,id,cursor,count` requests a read-only window. `count` is 0..16; zero reads metadata only. Cursor zero selects the oldest record. A successful request returns `K,id,L`, then `H,1,bootId,oldest,next,256,1`, then up to `count` rows. The last `H` field is 1 for volatile RAM. `BUSY` means another read is in progress; `GAP` means a requested record has already been overwritten.

`R,2,index,ms,kind,state,flags,ax,ay,az,gx,gy,gz,pitch,roll,targetDeg,leftUs,rightUs`

`kind` is 0 for the periodic 1 Hz sample and 1 for an event snapshot. Events are any change of IMU state, drive state, fault, calibration step or health flags. In `flags`, the low 16 bits are the diagnostic flags above, bits 16–19 the drive state and bits 20–27 the fault. Raw IMU axes are in g and °/s. The ring holds 256 records and is cleared by power loss or reset. No command edits or erases it. Retrieval never blocks acquisition.

## Reconnect and integrity

On open the dashboard sends `Q` and waits for a compatible identity and a fresh `D` before enabling any command. On loss it stops sending targets; the rig stops on its own 500 ms later. Reconnecting is a deliberate user action through the port picker. A boot ID change clears sequence and pending state.

The dashboard's **Stop servos** button and Escape key send `X` and hold the target stream. The Connected flight pauses until the user presses **Resume servos**. Without the hold, the next 25 Hz target would restart the servos.

Strict framing and range checks detect malformed lines. There is no CRC or authentication. Intended use is a local USB bench connection.
