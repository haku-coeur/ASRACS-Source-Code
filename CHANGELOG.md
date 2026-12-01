# Changelog

## Connected Pull-up scenario & IMU/tracking resilience — 1 December 2026

- **Brief IMU dropouts while following:** single failed I²C reads or horn-jolt spikes during large servo moves (such as Pull-up) dropped `Monitor::state` to `SENSOR_FAULT` for one tick, which made `ServoDrive::tick` release the servos (`DRIVE_OFF`), made `RigLink.followReady` flicker false, and stopped the Connected scenario early. `imu.cpp` now keeps the sensor ready across transient read errors below the 5-read fault limit, `core.cpp` keeps the complementary-filter attitude across gaps up to 250 ms, `ServoDrive::tick` holds the current angle across IMU dropouts up to 0.5 s while actively following (matching calibration), and `RigLink` / `runScenario` bridge transient IMU dropouts without aborting the run.
- **High-angle tracking & 40° limit cleanup:** `TRACK_TOL_DEG` moves from 6° to 12° so high-angle linkage gain and overshoot inside the ±30°→±40° margin during sustained Pull-up holds do not latch a false `FAULT_STALL`, while a blocked shaft (> 12° off for 1.5 s) still trips. `ServoDrive::stop()` and `RigSimulator` now clear `FAULT_LIMIT` once inside ±40° (was ±30°), re-arming clamps `target_` to ±30° so `D` frames stay valid between 30° and 40°, and `runScenario` reports the exact `rigPauseReason` when a scenario stops.

## Firmware · pitch trip at 40° — 1 December 2026

The pitch-limit trip (fault LIMIT) moves from 32° to **40°** (`PITCH_TRIP_DEG`). The model bounced past 32° while the flight held it at the ±30° command limit, and the rig cut the servos. Targets stay clamped to ±30°, so the 10° margin covers bounce and overshoot. The dashboard's fault text, the rig simulator, the docs and bench step 18.3 say 40°. A new native check confirms 35° no longer trips; 40.5° still does. Note that the end stops sit near ±35°: a model held against them stays inside the trip, so the tracking check (STALL, more than 6° off for 1.5 s) and the switch remain the protection there. Reflash required; calibrations are kept.

## Paper datasets — 1 December 2026

`scripts/paper-datasets.mjs` regenerates the time histories behind the final paper's results (Tables 3–6, Figures 2–3) from the flight engine and the rig stand-in, which is where the paper says its data came from. Tables 3–6 are reproduced: every value, or within 0.01 of it. In the Figure 3 text, everything is reproduced except the time for AoA to fall below 15° (0.42 s against the paper's 0.89 s); the conditions-met time is 3.42 s against 3.44 s. The output is simulation data, not ESP32 data; see `logs/paper-results-recordings/README.md`.

## Dashboard · flight scenarios — 1 December 2026

The three scripted trials from ASCS are back on the dashboard, now in **both Demo and Connected** modes. No firmware change.

- **Toolbar → ▶ Scenario**, between Calibrate and Record, opens a menu with Deceleration, Pull-up and Turn (as in ASCS). Each trims the engine at its start (5,000 ft; 120, 80 and 68 kt) and then scripts the stick, bank and throttle, so every run starts identically. The scripted stick shows on the sidestick.
- A run records itself and saves `asracs-<mode>-<scenario>-prot-<on|off>-<time>.csv` when it ends, ready for Flight Analysis. Protection stays as set in the toolbar, so run each twice to compare.
- While it runs, the same button reads `Stop · <seconds>` and stops the run; Record is hidden because the scenario records itself. In Connected mode the menu says why scenarios are unavailable until the rig is Active.
- **Connected:** the scenario flies the same engine and the rig acts it out at the ramp speed (±30° limit and all interlocks unchanged). It needs the rig Active, and the dashboard never arms the rig: only the physical switch does. If the rig stops following (switch opened, IMU or servo fault, Stop), the scenario stops at once.
- Touching the stick or a tape, Escape, or a mode or connection change stops a run without saving.
- Layout: the camera presets (Side, ¾, Front, Chase) are centred on the page from 1280 px wide (below that they stay centred over the 3D view, clear of the altitude panel). Opening Trend now extends it to the full height below the toolbar; it used to open to 300 px, with 560 px at most. The trend lines now span the whole 20 s window: the history kept at most 512 samples, about 10 s at the engine's 50 Hz, so the lines filled only the right half of the plot (cap now 1,200).
- Browser checks: Pull-up completed in Demo (1,002 rows) and in Connected with the rig simulator (1,001 rows, rig target and measured pitch about 21°). Opening the simulated switch mid-Turn stopped it. New unit test: in Connected the runner never touches the switch and drives the rig target within ±30°.

## 0.9.0 — 23 November 2026

SG90 180° positional servos replace the MG90S 360° continuous servos, with ramped rotation speed. Same schematic and wiring (D27 left, D13 right, D4 kill sense, D21/D22 IMU).

**First bench results (23 Nov 2026, over USB, dashboard not used):** a replacement GY-521 answers as a genuine MPU6050 (WHO_AM_I 0x68 at 0x68). IMU calibration passed; one attempt failed with MOTION while the limp model could rock. Servo calibration in mode "both" passed: left level pulse 1502.5 µs and right 1497.5 µs, 13.8 µs per degree, directions opposite to the nominal assumption (measured and stored). A 60 s switch test followed every ON/OFF change with no flicker, dropouts or resets. Flying in Connected mode has not been tested.

**Dashboard fixes after the bench:** a failed IMU calibration now shows the rig's reason instead of the generic message, which used to replace it on screen. The servo calibration level limit is ±18° to match the firmware (it said ±20°), and the confirm box gives the real travel (about 6°, never more than 12°).

**Firmware fix after the bench (servos twitching while ramping):** ESP32Servo drives the servo PWM at 10 bits, which at 50 Hz is 19.5 µs per step, about 1.4° of SG90 travel at the measured 13.8 µs/°. A slow ramp therefore moved in visible jerks. A first fix raised the width with ESP32Servo's `setTimerWidth()` after each attach. On an attached servo that call frees the LEDC channel and re-attaches with an invalid one, so that build sent **no pulses at all** (servos did not move). The servo output now uses the core's LEDC API directly: `ledcAttachChannel()` at 50 Hz and 16 bits (0.31 µs per step) on channels 2 and 3, `ledcWrite()`, and `ledcDetach()` plus OUTPUT LOW to release. **The ESP32Servo library is no longer needed.**

**Firmware fix after the bench (first calibration snapped the model the wrong way):** to avoid a jump, a calibration run attaches the servos at the model's current angle. For a servo never measured, that used the nominal direction. Both bench servos turn the other way, so starting at −10° commanded the horns to +10°: the model snapped about 20° and the run stopped (INTERRUPTED), leaving it at −19°. An unmeasured servo is now attached at its level pulse, the one pulse whose meaning does not depend on direction. Its first run is refused (`E,id,NEAR_LEVEL`) unless the model is within ±3° of level. Once measured, runs start anywhere within ±18° and attach at the current angle as before. The dashboard disables the button with the same rule, and the simulator matches. New native suite replays the bench case (7 servo suites).

**Firmware fix (second bench run, TRAVEL):** at the level pulse the bench horns sat 6.6–8° nose-down (an SG90 horn only fits in ~17° spline steps), so the ±6° measurement about that point went more than 12° from the start and tripped TRAVEL. The travel guard now counts from where the attach step left the model. Bench result with this build: calibration passed, level pulses 1594.1 µs (left) and 1405.9 µs (right), 13.13 µs/°, model returned to +0.3°.

**Firmware fix (servos thrashed on the first move after calibration):** in core 3.3.x, detaching the last LEDC channel on a timer pauses and deconfigures the timer, and the next attach does not resume it, so the first re-attach drove the servos with a frozen, invalid signal (236 °/s shaking, IMU invalid, LIMIT trip). A servo channel is now attached once and never detached: releasing a servo writes duty 0 (steady LOW, no pulses, limp).

**Bench motion test with the final build (23 Nov 2026, over USB, no dashboard):** targets 0, +8, −8, 0; limp for 2 s; 0, +6, 0; Stop; 0, −6, 0. No faults, no IMU dropouts, no errors, and every re-attach after a release or Stop was clean. The commanded angle ramped at 15.8 °/s (15 set). The model settled at +10.6° for +8, −7.2° for −8, +8.98° for +6, −5.1° for −6 and +0.9 to +1.9° for 0: a 1–2.6° nose-up bias inside the 6° tracking tolerance, from gear slack, model balance and the shared gain of a "both" calibration. Brief wobble on the horns at the start and end of each move shows as IMU rate spikes up to about 100 °/s.

**Firmware fix (dashboard calibrations stopped with INTERRUPTED):** any IMU sample that failed or was implausible during a calibration run stopped it at once. On the bench, single I2C read failures happen while the servos move (servo current near the I2C wires) and during the first-attach jolt. A calibration now holds the commanded angle through an IMU dropout of up to 0.5 s and resumes, restarting the measurement window. It also waits up to 8 s (was 3 s) for the model to be still before attaching. When a run is still interrupted, the rig says why: `N,servo,NOT_STILL`, `IMU_LOST` or `NOT_ARMED`. The dashboard shows that reason instead of the generic text. New native suite (8 servo suites).

**Bench test of the final build, flashed by the assistant (23 Nov 2026):** (1) calibration from rest; (2) calibration started while following a moving ±5° target (the dashboard case), during which the IMU dropped one reading at 7.7 s and the run continued and completed; (3) motion 0, +8, −8, 0, limp, 0, +6, 0, Stop, 0, −6, 0. No faults in any phase. After the new calibration (1591.3 / 1408.7 µs, 11.43 µs/°) the model settled at +8.0° for +8, −6.6° for −8, +6.6° for +6, −6.1° for −6 and −0.45° for 0. The IMU error count rose by 2 over the run (single failed reads while servos moved): keep the IMU wires away from the servo leads.

Reflash required, then calibrate the servos once more: the stored values were measured through the coarse pulses and can be up to about 1.4° off.

**Breaking:** rig protocol v6 (`I,ASRACS,6,B,…,SERVO180`). Reflash the ESP32 and reload the dashboard. Servo calibrations from 0.8.x are ignored; calibrate the servos again.

### Firmware: new servo drive (`servo_drive.h/.cpp`, rewritten)

- **Positional control.** Each pulse sets an angle: `pulse = level pulse + direction × µs-per-degree × pitch`, per servo. Both servos are commanded to the same pitch, so correctly calibrated servos agree and do not fight.
- **Ramping (rotation speed).** The SG90 always moves at full speed (~0.1 s per 60°), so the drive ramps the commanded angle toward the target at the ramp speed, `G` 1–60 °/s, 15 at boot. This is what makes the servos turn slowly.
- **Soft start.** When the signals come on, the first commanded angle is the IMU's measured pitch, so a servo is told to stay where it is and does not snap.
- **Signals:** held at the target while HOLDING (a positional servo needs the pulse to hold); removed (limp) when READY with no fresh target, when killed, or on any fault.
- **Tracking check:** if the model does not follow the commanded angle (more than 6° off for 1.5 s once settled), the outputs are removed and STALL latches.
- **Calibration** (`BENCH_CAL_UNCOUPLED[,id,mode]`, unchanged gate):
  - settle, attach at the current angle, measure at +6° and −6°, return
  - gives each servo's level pulse, µs per degree and direction
  - modes: both, left only, right only, and pair check (mode 3, which now verifies rather than measures)
  - faults: NO_ROTATION, AXIS, NO_STOP (level pulse outside 1000–2000 µs), TRAVEL (±12°), STALL, TIMEOUT
- `W,3` report; NVS servo record version 3.
- Unchanged: switch, arming, IMU, limits (±30°, trip ±32°), 500 ms target timeout, IMU-fault latch, LED.
- ESP32 build: 354,911 bytes program (27%), 39,616 bytes globals. Sketch SHA-256 `a591749261eff4b3b9aa3423285a06cd80fe039f0894e3d9a6d8a0efce1a3e9f`; binary `318862fdfbc77e9d4f02a1167e8df0d5b612d08197de2ea0c395e214224ae685`.

### Dashboard

- Accepts v6 `SERVO180` only; parses `W,3`.
- Settings → Rig:
  - **Servos · SG90 180°**, showing each servo's level pulse and µs per degree
  - **Ramp speed** 1–60 °/s
  - calibration steps and hints for positional servos
  - **Check pair** in place of pair speed
- Rig stand-in (`?rig=sim`) updated to the same protocol and a ramped positional model.

### Tests

- Native 16/16. The new servo suite runs against a simulated pair of positional servos with different level pulses, gains and mirrored mounting, and covers:
  - single-servo calibration (level pulse within 3 µs, gain within 3%, direction found, other servo never pulsed)
  - both and pair calibration, including a slipped horn → AXIS
  - ramp speed at 15, 5 and 60 °/s
  - holding with no fighting
  - soft start after being moved by hand while limp
  - limp on stale targets
  - interlocks, IMU latch, 32° trip and blocked shaft → STALL
  - fail-safe calibration (no rotation, horn off-centre, same-handed mounting, model moving)
  - no host → no pulse
- JS 132/132.
- Browser against `?rig=sim`: the left/right calibration flow, ramp speed input (40 accepted, 70 refused) and holding with signals on.

## 0.8.3 — 22 November 2026

Fixes found when the first real board was connected. Protocol unchanged (v5); no dashboard reflash step beyond uploading the sketch.

- **Clone IMUs are accepted.** The firmware required WHO_AM_I = 0x68. A board whose chip answers at 0x68 with ID 0x75 (a common clone) was rejected, which latched an IMU fault. Any answering chip is now accepted (not 0x00 / 0xFF), at 0x68 or 0x69, and the sample sanity checks decide whether it is a usable IMU.
- **IMU calibration tolerates gyro offset.** It failed any sample with a gyro axis above 3 °/s, but a resting MPU6050 may read up to ±20 °/s (datasheet). The offset is now averaged out as the bias. Motion is a jump of more than 3 °/s between consecutive samples, or a spread over the 2 s window.
- **Calibration failures say why.** `N,cal,REASON` (SWITCH_CLOSED, BAD_SAMPLE, SAMPLE_GAP, GYRO_OFFSET, MOTION, GRAVITY, TILT_MOVED, GYRO_NOISE, MOUNT_OVER_15) shows in the event log with advice.
- **What the IMU answered:** `N,imu,WHO75_AT68` (or `NO_ANSWER`) is sent at boot and on `Q`, and shown in the event log.
- A boot-time `TWDT already initialized` error line is gone (the watchdog is reconfigured before it is initialized).
- The dashboard says which side is out of date when the identity does not match (newer firmware than dashboard: reload; older: upload the sketch).
- `scripts/build-firmware.ps1` passes the Arduino libraries folder (needs ESP32Servo) and treats stderr warnings from libraries as non-fatal.
- Tests: JS 132/132, native 17/17 (new: still sensor with gyro offset calibrates, offset above 20 °/s refused, each failure reason). Build: 363,171 bytes program (27%), 39,976 bytes globals. Sketch SHA-256 `156f255a3137d3b3f99bed85fbf9c76601e39152bfee6928d0f0c2c52c4b0cf8`; binary `40759d634ecfb932d83292cdf8dcc3fc0f50de42f339073e836baf202910b25d`.

## 0.8.2 — 20 November 2026

Firmware to the Version B hardware specification, a toolbar Calibrate button, and the sketch ready to upload.

**Breaking:** rig protocol v5 (`I,ASRACS,5,B,…`); reflash. The sketch now needs the **ESP32Servo** library (3.x). **Nothing has been run on hardware.**

### Firmware

- **Calibration only by `BENCH_CAL_UNCOUPLED`.** Servo calibration is never started at boot, and the single-letter `A` is gone. It still uses the IMU with the servo on the shaft, as you chose, so "uncoupled" names the gate, not the set-up.
- **Servo output through ESP32Servo** on PWM timers 0 and 1, allocated in `setup()`. Stopping calls `detach()`, then `pinMode(OUTPUT)` and `digitalWrite(LOW)`, and `servoOff()` does that for both servos.
- **Anti-fighting:** each servo has its own stop point, dead band, direction and µs-per-°/s gain. Only the left (master) servo runs the PI speed correction; the right (slave) runs on feed-forward alone.
- **I²C:** 100 kHz, 50 ms timeout, every transfer ends with a STOP. Five failed reads in a row cut the servos, latch an IMU fault (fault 9, flag 16384, held until the switch opens), clock SCL 16 times to free the bus, and re-initialize the MPU6050.
- **Limits:** trip at ±32° (was 33°), with targets still clamped to ±30°.
- **Switch:** closing must be stable for 30 ms (was 50). Opening still kills at once rather than after 30 ms: SW1A cuts servo power instantly anyway, and an immediate software kill is the safer of the two.
- **Re-arming** starts from the measured pitch with no target, so nothing snaps; the dashboard engine also re-syncs its command.
- **LED** (D2): on when armed and healthy, off when killed or faulted. This replaces the blink patterns.
- **IMU mounting** is now configurable in `config.h`: `IMU_NOSE_AXIS`, `IMU_PITCH_SIGN`, `IMU_ROLL_SIGN`.
- `setup()` sets D27, D13 and D2 OUTPUT LOW before anything else, and logs `esp_reset_reason()` as `N,reset,…`.
- ESP32 build: 362,411 bytes program (27%), 39,960 bytes globals; the only warning is inside the ESP32Servo library. Sketch SHA-256 `d5406af985c59888c05f59fe1a6ef03b3803d643bee1889962227ef0a50856ae`; binary `d7e3c09978b9fbfb3e43ca9985a6ab12f0c5c6fbf890933500f490757c3442e4`.

### Dashboard

- **Toolbar Calibrate button** in place of Flight Analysis, which is still in Settings → Open Flight Analysis.
  - Switch open: **Calibrate IMU**.
  - Switch closed and armed: **Calibrate servos** (or left, right, pair speed, following the Settings picker), after a confirmation that names the horn set-up.
  - Greyed out with the reason as a tooltip when it can't run.
- Shows the ESP32 reset reason in the event log, and warns on watchdog, panic or brownout.

### Tests

- JS 131/131: the v5 parser, the `BENCH_CAL_UNCOUPLED` builder, refusal of plain `A`, the reset notice and the toolbar button rules.
- Native 17/17: the new command word, 30 ms debounce, LED rule, axis mapping, right-servo pulse equal to pure feed-forward even with a noisy rate, IMU-fault latch (X can't clear it, opening the switch does), re-arm re-sync, 32° trip.
- A static test checks:
  - only `servoPulse()` attaches or writes a servo, with no raw LEDC
  - timers 0 and 1 are allocated
  - stopping detaches and holds the pin LOW
  - `setup()` starts with the safe pins
  - calibration never starts in `setup()`
- Browser against `?rig=sim`: the toolbar button in Demo and Connected (IMU, then servos) and at 1024 px.

## 0.8.1 — 19 November 2026

Per-servo calibration, a simpler stick, and no toolbar logo.

**Breaking:** rig protocol v4 (`I,ASRACS,4,B,…,SERVO360`). Reflash the ESP32; the 0.8.1 dashboard refuses 0.8.0 firmware. Servo calibrations saved by 0.8.0 still load. **Nothing has been run on hardware.**

### Per-servo calibration

- **Why:** the 0.8.0 calibration probes one servo while the other is unpowered but still on the dowel. If an MG90S cannot turn the other's gearbox, it fails with NO_ROTATION, and there was no way round it (safety A6).
- **`A,id,mode`:** 0 both servos (as before, and the default), 1 left only, 2 right only, 3 pair speed.
  - **Left only / right only:** take the other servo's horn off the dowel first. Only that servo gets pulses. The run finds its stop point, dead band and direction, measures its own speed, and returns the model.
  - **Pair speed:** both horns back on, after the left and right runs. Measures the gain with both servos driving together. It is refused (`PAIR`) until both servos are known.
- **The rig stays off until both servos are known.** After the left run alone it reports "left done" and will not follow any target. After the right run the gain is the average of the single-servo rates; pair speed replaces it.
- A one-servo run keeps the other servo's values, so a replaced servo can be recalibrated alone.
- `D` gains `calMode`; `W,2` reports which servos are known, single-servo rates and where the gain came from. The NVS record is now version 2 and can hold one servo; version 1 records still load.
- **Dashboard:** Settings → Rig has a **Calibration** picker with a set-up hint for each mode. The button names the action (Calibrate both / left / right, Measure pair speed). The step counter matches the mode. Status reads "Left done · right needed" and so on, and the gain shows its source. After each one-servo run the event log says what to do next. A NO_ROTATION fault now suggests one-servo calibration.

### Stick

- The 3D grip, the "Roll tilt | Pitch joystick" header and the small legend are gone. The stick is now a round pad with a crosshair and a dot that follows the drag.
- Labels around the pad: Nose down (top), Nose up (bottom), L and R.
- A line under the pad says what the stick is asking for ("Nose up 6° · Bank left 12°", "Centred"), or why it does nothing ("Parked · press Arm to fly", "Paused until the rig is ready"). The dot turns grey while inactive.
- Holding two arrow keys now keeps the dot on the rim, as a drag does: 7° and 18° on a diagonal instead of 10° and 25°.
- Same directions and travel as before: drag down for nose up, up for nose down, sideways to bank. Full travel is 10° of pitch from trim and 25° of bank. It springs back to centre when released.

### Other

- **Toolbar logo removed.** The brand is text only ("ASRACS · MQ-9 model"). It is hidden between 900 and 1240 px, where the base layout already hid the text.
- **Parser fix:** `uintField` let a single digit through when it exceeded a small maximum (unsigned wrap), for example `4` for a 0..3 field. No 0.8.0 field was affected; the new mode field would have been.
- "Flight paused" events now name the reason (switch open, servo calibration running, servos stopped, and so on), not always "the rig is not armed".
- The calibration start message names the mode and is no longer logged twice.
- ESP32 build: 354,955 bytes program (27%), 39,672 bytes globals, no warnings. Sketch SHA-256 `e5d9bc5bf1fb3692040c27b2f02ae1e3102190e446e09ec689a2ea26d4bd25b2`; application binary `fcbcd8fa590fedd05c821fa28dbe0b57f07542839ea0c5315845d0bc0ed90cfd`.

### Tests

- JS 129/129.
- Native 16/16. The new servo suite runs against a simulated shaft where an unpowered servo locks the other. On that shaft, the combined run fails safe, the left-only and right-only runs succeed, and the right servo never gets a pulse during the left run. The rig refuses to move when half-calibrated, positions with both horns on, takes the pair gain, recalibrates one servo while keeping the other, and loads a 0.8.0 record.
- Browser against `?rig=sim`, not hardware: the full per-servo flow, the stick by keyboard and real mouse drag, no logo at desktop or phone width, no console errors.

## 0.8.0 — 18 November 2026

MG90S 360° servos, and Connected mode runs the Demo engine on the rig. The pre-change source is archived as `baseline/ASRACS-0.7.1-baseline.tar.gz`.

**Breaking:** rig protocol v3 (`I,ASRACS,3,B,…,SERVO360`). Reflash the ESP32; the 0.8 dashboard refuses 0.7 firmware. Flight Analysis still reads 0.7 recordings and `R,1` onboard exports.

**Safety posture changed.** The servo outputs are no longer inhibited. At the owner's direction, the servos now set the tabletop model's pitch, under the firmware interlocks listed below. The 0.7.0 actuation gates are still open, and **none of this has run on hardware**. Read [the safety assessment](docs/SAFETY_ASSESSMENT.md) §0 and §6 before powering the servos.

### Firmware: servo rig

- **MG90S 360 positioning** (`servo_drive.h/.cpp`, new). Adapted from the `MG90S360_MPU6050_Position` bench sketch for two mirrored servos on one dowel:
  - same speed law: 2 °/s per degree of error, at least 4 °/s, capped by the speed setting
  - same stop (1.5°) and hold (4°) tolerances, feed-forward plus an integral speed trim
  - signals removed at the target, so the servos cannot fight
  - pitch from the attitude filter, not one integrated gyro axis
- **Default speed 15 °/s**, adjustable 5–30 °/s with `G`; resets to 15 at boot.
- **Servo calibration** (`A`), non-blocking. For each servo it finds the stop point, dead band and direction, with the other unpowered. It then measures nose-up and nose-down rates for the pulse-per-speed gain, and checks the shaft turns about pitch. Finally it drives the model back to its starting pitch. The model stays within ±10° of where it started. The result is saved to NVS (CRC-checked) and reported as `W`.
- **Interlocks**, checked every 10 ms before any pulse:
  - switch closed
  - armed: the switch seen open since power-up
  - IMU ACTIVE
  - servos calibrated
  - target fresher than 500 ms
  - no latched fault
  - target clamped to the plan's ±30°; latched trip at 33°
  - STALL, TRAVEL, AXIS, NO_STOP, NO_ROTATION, INTERRUPTED and TIMEOUT faults
- **One pulse source.** Pulses come only from `servoPulse()` (LEDC, 50 Hz, 14-bit). It is fed only by the drive outputs, which a test enforces. A servo without a pulse has its LEDC channel detached and its pin driven LOW.
- **Onboard flight model removed.** The physics, envelope, advisory and profile header are gone (`flight_physics.*`, `envelope.*`, `profile.h`, and the generator and parity scripts). One engine, in the browser, now serves both modes.
- Protocol v3:
  - `D` telemetry replaces `T`/`M`
  - new commands `A`, `S`, `X`, `G`; `V`/`U` retired
  - `R,2` log rows carry the target and pulse widths
  - new flags 4096 (servos not calibrated) and 8192 (outputs active)
  - LED: 2 Hz when servos are off, 5 Hz on a servo fault, 1 Hz while calibrating
- ESP32 build: 353,759 bytes program (26%), 39,640 bytes globals. Single sketch SHA-256 `95c7a25fe038c69f4b87b74204f53c6d6cd4ac1d73b6201365e3e61de11e2508`; application binary `5dfe1afb091bd75fe86ed1622df6921771f5fac19c4efb43880f0a3fcb27bcf4`.

### Dashboard: Connected = Demo engine on the rig

- **Same engine, same controls.** Connected mode starts the same flight engine as Demo, with the same sidestick, throttle, tapes, starting state, protection switch, envelope, advisories and alerts. The engine runs in hardware-in-the-loop mode:
  - its attitude dynamics produce a pitch command that the rig follows
  - the flight model (path, speed, altitude, AoA, load factor, envelope) runs on the rig's **measured** pitch
  - bank and everything else are virtual
  - the readouts say "Pitch · IMU" and "virtual"
- **The rig decides when the flight runs.** The engine flies only while the rig is ready: fresh telemetry, switch closed and armed, IMU ready, servos calibrated, no fault, no Stop held. Otherwise it parks, and the System panel says why: Standby, Setup required, Calibrating, Servo fault, Servos stopped or Telemetry stale.
- **Settings → Rig:**
  - IMU calibration
  - servo calibration with live step progress and the saved result: stop points, dead bands, direction, gain and rates
  - Stop / Resume servos
  - servo speed, default 15 °/s
  - Escape also stops the servos
- **Stop holds.** Stop sends `X` and pauses the target stream until Resume; otherwise the next target would restart the servos.
- Recorder CSVs gain rig columns: boot, fresh, measured pitch, command, target, drive, pulses, fault. Flight Analysis describes `R,2` rows and Connected recordings.
- `?rig=sim` attaches a JavaScript stand-in for the rig, for UI testing without hardware.
- Toast reads "Protection limiting the AoA demand" when WARNING comes from the control law rather than an envelope caution.

### Tests

- JS: 125 tests pass. New `tests/connected-mode.test.mjs` covers:
  - v3 parsing and malformed input
  - RigLink readiness, refusals, stale, reboot and arming
  - hardware-in-the-loop flight against the stand-in: the rig follows at ≤ 15 °/s, the command stays within ±30°, and the engine parks on switch open, IMU fault, stale link and Stop
  - recorder columns
- Native: 15 suites pass. New `servo_test.cpp` runs against a simulated rig with offset stop points, mirrored servos and a dead band: calibration, positioning, interlocks and faults, fail-safe calibration, and no host → no motion.
- Browser, against `?rig=sim` (not hardware): Demo unchanged; Connected → Setup required → servo calibration → Active; stick pull followed; Escape holds; switch open parks; no console errors; no overflow at 375 px.

| File | Change |
| --- | --- |
| `firmware/asracs/servo_drive.h/.cpp` (new) | Servo positioning, calibration, interlocks |
| `firmware/asracs/asracs.ino`, `protocol.*`, `core.*`, `storage.*`, `flight_log.*`, `hal.*`, `config.h` | Protocol v3; arming; servo NVS record; LED; pulse output |
| `firmware/asracs/flight_physics.*`, `envelope.*`, `profile.h` (removed) | Onboard flight model retired |
| `firmware/tests/servo_test.cpp` (new), `core_test.cpp` | Native tests |
| `dashboard/communication/protocol.js` | `parseRigLine`, rig command builders |
| `dashboard/js/rig-link.js` (new), `app.js`, `presentation.js`, `logger.js`, `onboard-log.js`, `index.html`, `css/asracs.css` | Connected = engine on the rig; Rig settings |
| `simulation/physics-device.js` | Hardware-in-the-loop mode |
| `simulation/rig-simulator.js` (new) | Rig stand-in for tests and `?rig=sim` |
| `dashboard/analysis/log.js`, `analysis/app.js` | `R,2` import and descriptions |
| `scripts/` | Profile generator and parity removed; sketch generator and native test list updated |
| `docs/` | Protocol v3, safety assessment, architecture, installation, testing, bench sheet B13–B18 |

## 0.7.1 — 12 November 2026

Roadmap Phase A: software-only follow-ups to the 0.7.0 review. No protocol change; 0.7.0 firmware and dashboards remain compatible.

- **IMU retry back-off.** A missing or failed MPU6050 is re-initialized at most every 100 ms instead of on every 10 ms tick. Each failed transfer can take the 3 ms Wire timeout, so this protects the scheduler budget (audit F16). New `retry.h`.
- **Single source for constants.** `simulation/profile.js` now defines the aircraft profile and envelope limits once. `scripts/generate-profile-header.mjs` writes `firmware/asracs/profile.h` from it. A test and the firmware build both refuse a stale header. Generated values are bit-identical to 0.7.0, and the parity output is unchanged.
- **Shared advisory sequence.** The firmware's RECOVERY → CLIMB / LANDING logic is now one function, `advanceAdvisory()`, mirrored by `simulation/advisory.js`. Parity: 0 differences over 600 samples through NORMAL, WARNING, RECOVERY and CLIMB. The safe dwell now uses an explicit timing flag; the old sentinel lost one tick when a dwell started at uptime 0.
- **Demo advisory matches the device.** The browser Demo now goes RECOVERY → CLIMB and latches LANDING at ≤ 100 ft, as the ESP32 does. It previously returned straight to NORMAL. Demo protection still only switches the simulated control law.
- **Legacy kinematic simulator retired** (audit F19). `SimulationDevice` is now the controller shell (identity, switch, calibration, faults, framing) with no flight model. The ASCS Deceleration, Pull-up and Turn trials are rewritten as physics scenarios that script only stick, throttle and bank from trim:
  - Pull-up shows Demo protection preventing a stall.
  - Deceleration shows cautions leading the stall by at least 2 s.
  - Turn shows the same speed is clear wings level but LOW SPEED in a 30° bank.
- **Presentation module** (audit F20). System-mode, advisory-pill and envelope rules moved from `app.js` into the pure `dashboard/js/presentation.js`, with tests for every System mode and degraded reason.
- **Envelope announcements.** Newly raised envelope cautions are read once through the assertive live region.
- **Settings protocol line** shows the version reported by the device; it was still hard-coded to "Protocol v1".
- **Phase B bench sheet**: printable `docs/bench/PHASE_B_BENCH_SHEET.pdf` (6 A4 pages, steps B1–B12, expected values from the firmware constants), generated from its HTML with headless Chrome.
- **Content-Security-Policy** (audit F18). Same-origin only, no `unsafe-inline` or `unsafe-eval`. The Three.js import map is allowed by a SHA-256 hash computed from the served page. `Referrer-Policy: no-referrer`.

| File | Change |
| --- | --- |
| `firmware/asracs/retry.h` (new), `imu.cpp` | Re-initialization back-off |
| `firmware/asracs/profile.h` (generated), `flight_physics.h`, `envelope.h` | Constants from the single source |
| `firmware/asracs/core.h/.cpp` | `AdvisoryState`, `advanceAdvisory()` |
| `simulation/profile.js` (new), `flight-physics.js`, `envelope.js` | Single source; labels built from constants |
| `simulation/advisory.js` (new), `physics-device.js`, `device.js` | Shared advisory; shell without a flight model |
| `dashboard/js/presentation.js` (new), `app.js`, `scenarios.js` | Pure presentation rules; physics trials |
| `dashboard/serve.mjs` | CSP and referrer policy |
| `scripts/generate-profile-header.mjs` (new), `native-parity.mjs`, `build-firmware.ps1`, `generate-single-sketch.py` | Generation, advisory parity, stale-header check |
| Tests | Retry, advisory sequence, presentation, profile freshness, CSP, physics scenarios; protocol tests run on the physics simulator |

## 0.7.0 — 12 November 2026

Engineering review release. The audit, validation and safety reports are in `docs/`. The pre-change source is archived as `baseline/ASRACS-0.6.2-baseline.tar.gz`.

**Breaking:** serial protocol v2. Reflash ESP32 boards; the dashboard refuses v1 firmware. Flight Analysis still imports v1 recordings.

### Safety and physics

- Onboard warnings and recovery advisories are now driven by the flight model through a new envelope monitor:
  - stall warning and stall
  - low speed for the current bank
  - overspeed
  - load factor beyond +3.8 / −1.52 g
  - FAA upset attitudes (pitch beyond +25° / −10°, bank beyond 45°)

  Previously the firmware used IMU pitch minus a dashboard-configured flight path.
- Angle of attack is solved for banked flight (zero sideslip). The old pitch − path formula understated AoA in turns by about 1/cos φ.
- Hosts can no longer disable onboard protection: the device refuses `protection=0`, and the Connected toolbar shows "Envelope monitor · onboard · always on". Demo protection now only switches the browser's simulated control law.
- The attitude filter integrates Euler-angle rates instead of raw body rates.
- Calibration refuses mounting offsets beyond ±15°.

### Firmware

- D2 on-board LED shows the state without a computer: standby heartbeat, calibration blink, fault double flash, steady active, faster blinks for warning and recovery.
- New diagnostics: 1024 (switch closed at power-up) and 2048 (previous reset was a watchdog, panic or brownout).
- `T` gains envelope bits and load factor; `T.aoa` is the model AoA. RAM log rows carry the envelope bits and are also taken on every envelope change.

### Dashboard

- System panel: Disconnected, Initializing, Stale, Standby, Calibrating, Fault, Degraded (with reasons) or Active.
- Flight-envelope annunciator with eight chips.
- Parked or switch-open shows a neutral **Standby** instead of a green NORMAL.
- Stall speed now accounts for bank.
- Envelope cautions are logged as they are raised.

### Verification

- JS tests: 107 (from 94). Native firmware suites: 11 (from 5).
- New physics validation suite: ISA table, phugoid against Lanchester, RK4 reference, FAA turn and stall figures, direction-cosine AoA check.
- Native/JS envelope parity.
- Static check that the firmware has no actuator signal path.

### Files changed

| File | Change | Why | Expected effect |
| --- | --- | --- | --- |
| `firmware/asracs/flight_physics.h/.cpp` | `profile::` constants, `angleOfAttack()`, stall speeds, zero-time evaluation | Banked AoA error; one place for limits | Correct AoA in turns; stall speed available onboard |
| `firmware/asracs/envelope.h/.cpp` (new) | Eight-bit envelope monitor with hysteresis | Physics was not in the hazard path | All advisories come from the model |
| `firmware/asracs/core.h/.cpp` | Envelope-driven advisory; Euler kinematics; LED pattern; ±15° calibration limit; protection forced on | Audit F1, F3–F6, F12 | No host can suppress advisories; no banked pitch drift |
| `firmware/asracs/protocol.cpp` | `protection` must be 1 | F3 | `E,id,RANGE` for `protection=0` |
| `firmware/asracs/config.h`, `hal.h/.cpp` | `PIN_STATUS_LED=2`, `setStatusLed()` | B-E1 assigns D2 | Local state indication |
| `firmware/asracs/asracs.ino` | Identity v2, `T` v2, flags 1024/2048, LED drive, envelope in log | F7, protocol v2 | Restart causes visible; state visible without a host |
| `firmware/ASRACS_ESP32/ASRACS_ESP32.ino` | Regenerated | Single-file delivery | Matches modules (hash-checked) |
| `firmware/tests/core_test.cpp` | Six new suites, envelope vector mode | Evidence | 11 suites |
| `simulation/flight-physics.js` | `angleOfAttack`, `stallSpeedKt`, envelope limits | Mirror firmware | Demo matches ESP32 |
| `simulation/envelope.js` (new) | JS envelope monitor and labels | Mirror firmware | Same bits in Demo and on device |
| `simulation/physics-device.js` | Envelope-driven Demo advisory; `T` v2; model AoA in `T` | Parity; found by tests (F10) | Demo and device agree |
| `simulation/device.js` | v2 framing; refuses `protection=0`; `setDemoProtection()` | Wire parity | Simulator behaves like firmware |
| `dashboard/communication/protocol.js` | v2 parser; `legacy` option for v1 | Protocol v2 with old recordings | Live link strict; analysis backward-compatible |
| `dashboard/analysis/log.js` | Imports v1 and v2 CSV/raw | Keep old recordings usable | Existing CSVs still open |
| `dashboard/js/logger.js` | Records `envelope` and `loadFactor` | Protocol v2 (F11) | CSV carries hazard bits |
| `dashboard/js/app.js` | System mode, envelope rendering, Standby, Demo-only protection | F3, F8, F9 | Clear modes; no authority leak |
| `dashboard/index.html`, `css/asracs.css` | System panel, envelope chips, toolbar badge | UI | Visible, labelled hazards |
| `scripts/generate-single-sketch.py`, `test-firmware.ps1`, `native-parity.mjs` | Include envelope module; envelope parity | Build and test | New module in every build |
| `tests/*`, `dashboard/test/*` | v2 fixtures; physics validation; authority static test | Evidence | 107 tests |
| `docs/*`, `README.md` | Protocol v2, architecture, physics; new audit, validation, safety, plan, roadmap; test report | Deliverables | Current documentation |
| `.claude/launch.json` (new) | Dashboard preview configuration | Browser verification | `npm start` equivalent for the preview pane |

## 0.6.2

- Restyled the Demo joystick around a contoured upright grip and round boot.
- Aligned the throttle readout and reference ticks and cleaned up scale spacing.

## 0.6.1

- Combined the airspeed gauge and horizontal ASCS tape in one panel.
- Placed an Airbus-style Demo sidestick on a wide rectangular base below the throttle tape.
- Removed the Demo banner and retired the previous version label in the cockpit and Flight Analysis.
- Added specific energy, net specific power, and bounded gyro-only attitude continuation with diagnostic flags.
- Added dynamic-pressure-dependent pitch and roll moments to the Demo, historical channel statistics, and offline SimConnect CSV import.

## 0.6.0

- Integrated the generic flight model into the ESP32 scheduler and made it the automatic Demo model.
- Added model provenance, health and force telemetry, a bounded onboard RAM recorder, and an offline replay and analysis workspace.
- Compact airspeed gauge, minimal horizontal speed slider, and an altitude-style vertical throttle tape in the cockpit. Selective virtual updates preserve the evolving state when adjusting throttle.
- Added official aviation incident research, a reproducible NTSB recorder excerpt and quantitative scenario validation.

## 0.5.0

- Added a Flight physics demo with standard-atmosphere density, lift, induced drag, thrust, weight, banked lift, and a generic stall model.
- Added cockpit readouts for the evolving flight path and modeled forces, with trim and starting-condition controls.

## 0.4.0 — 12 November 2026

- Matched the ASCS toolbar, parked state, AoA demand marker, trend strips, camera angles and spring responses while displaying the Version B plan's MQ-9.
- Restored the ASCS Demo Arm/Park and Escape actions, continuous tape previews, sidestick response and Deceleration, Pull-up and Turn scenarios at the original timing and starting conditions.
- Added Demo protection limiting, gust-triggered recovery, browser alert sounds and spoken alerts, and CSV saving when a trial completes or a recording stops.
- Connected mode uses the ESP32's physical switch state, telemetry and acknowledged virtual configuration commands.

## 0.3.0 — 12 November 2026

- Replaced the reconstructed cockpit shell with a direct adaptation of the supplied ASCS HTML, base CSS, scene, instrument controls, sidebar and trend sheet. ASRACS-specific presentation lives in `asracs.css`.
- Kept the ASCS sky, terrain, clouds, lighting and four camera views while replacing the Airbus with the MQ-9 mesh exported from the final ASRACS plan.
- Exposed Demo/Connected modes, a Demo-only sidestick and switch, and a read-only physical switch on the connected hardware path. Speed and altitude tapes use deliberate direct commits; live telemetry remains separately labeled while a request is unresolved.
- Preserved the complete generated single-file ESP32 sketch, inhibited actuator outputs, virtual-versus-measured labels and the J1 DC-jack/controller-power distinction.
- The 0.2 cockpit input flow below is historical and is superseded by this direct ASCS adaptation. Final 0.3 validation is recorded separately in `docs/TESTING.md`.

## 0.2.0 — 12 November 2026

- Added a complete `ASRACS_ESP32.ino` Arduino sketch, deterministic generation with source hashes and a separate successful ESP32 build under `builds/esp32-single`.
- Restored ASCS-style exact-value tape editing, Enter/Escape behavior, Shift-arrow steps and drag previews while keeping live readings distinct from browser proposals.
- Added a visible pending-edit Apply/Discard bar, clearer validation and operation feedback, and cockpit layout refinements using the requested UI UX Pro Max skill.
- Extended regression checks for editor lifecycle, gesture cancellation, read-only query behavior and generated-sketch freshness.
- Kept the Version B plan-derived MQ-9, embedded configuration authority, physical-switch priority and inhibited actuator outputs.

## 0.1.0 — 12 November 2026

- Completed source assessment, comparative integration report and hardware mapping before implementation.
- Added Version B ESP32 monitoring firmware with validated IMU acquisition, physical switch precedence, calibration storage, watchdog and inhibited actuator pins.
- Added strict serial protocol, local cockpit dashboard, explicit virtual instrumentation, session recording and fault simulation.
- Adapted ASCS tape gestures, spring helper, VSI scale, settings popover and 20-second trend renderer while retaining the cockpit display and device-owned configuration.
- Matched the ASCS full-window scene and floating cockpit interface, with a plan-derived MQ-9 replacing its Airbus, four camera presets, local Three.js dependencies and invalid-attitude ghosting.
- Added staged-edit protection, acknowledged configuration reconciliation, invalid-data trend gaps and source/boot isolation.
- Added native C++ regression tests, JavaScript tests, native/simulator comparison and reproducible build/package scripts.
- Documented the independent controller power requirement, generic board-build assumption and unperformed physical validation.
- Rechecked the existing J1 DC jack and clarified the proposed controller power branch needed for intended DC-powered standalone use.

The release is intended for software evaluation and subsequent constrained hardware validation. Physical actuation and flight readiness require independent verification.
