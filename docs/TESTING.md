# Validation report

## Release 0.9.0

23 November 2026. SG90 180° positional servos. **Compiled, not uploaded; no servo driven.**

| Check | Result |
| --- | --- |
| Native firmware | 16/16 suites (core 10, servo 6) against a simulated positional-servo pair. The model includes level pulses of 1520/1475 µs, 11.0/10.0 µs per degree, mirrored mounting, 600 °/s servo speed, and the shaft settling between the two horns |
| Ramp speed | Measured over 100 ms windows: ≤ the setting + 5 % + one pulse step at 15, 5 and 60 °/s. Tick-to-tick speed alternates between one and two 1 µs steps, about ±0.1° |
| `npm test` | 132/132 |
| ESP32 build | 360,775 bytes (27%), globals 39,896; sketch `a591749261eff4b3b9aa3423285a06cd80fe039f0894e3d9a6d8a0efce1a3e9f`, binary `318862fdfbc77e9d4f02a1167e8df0d5b612d08197de2ea0c395e214224ae685` |
| Browser, `?rig=sim` | Left-only → "Left done · right needed"; right-only → Calibrated, L 10.6 · R 10.4 µs per °; Check pair enabled; ramp speed 40 accepted, 70 refused; holding shows both pulses on; no console errors |

Not performed: anything on hardware. In particular, the SG90's real µs-per-degree and level pulse, whether the two servos fight when both are on the dowel, and the slowest ramp that still looks smooth.

## Release 0.8.3

22 November 2026. Logs: `builds/logs/javascript-tests-0.8.3.log`, `native-tests-0.8.3.log`, `esp32-build-0.8.3.log`.

| Check | Result |
| --- | --- |
| `npm test` | 132/132 |
| Native firmware | 17/17; new cases: a still sensor with gyro offsets of 6 / −8 / 4 °/s calibrates; 25 °/s refused as GYRO_OFFSET; SWITCH_CLOSED, GRAVITY and MOTION reasons reported |
| ESP32 build | 363,171 / 1,310,720 bytes (27%), globals 39,976 bytes; sketch `156f255a3137d3b3f99bed85fbf9c76601e39152bfee6928d0f0c2c52c4b0cf8`, binary `40759d634ecfb932d83292cdf8dcc3fc0f50de42f339073e836baf202910b25d` |
| **First real board** (read over COM3, not a bench-sheet result) | Boots; identity v5; 20 Hz `D` frames with no drops; `Q` answered; switch input read. The MPU answered at 0x68 with ID 0x75, which 0.8.2 rejected (fixed in 0.8.3). The dashboard connected and showed the IMU found. IMU calibration failed on the 0.8.2 rule (fixed in 0.8.3 for gyro offset). **Not yet confirmed on the board:** IMU calibration after the fix, pitch sign, servo behaviour |

## Release 0.8.2

Run on 20 November 2026. Logs: `builds/logs/javascript-tests-0.8.2.log`, `native-tests-0.8.2.log`, `esp32-build-0.8.2.log`. **Compiled, not uploaded.**

| Check | Result |
| --- | --- |
| `npm test` | 131/131 passed |
| Native firmware | 17/17 suites passed (core 10, servo 7) |
| ESP32 build | 362,411 / 1,310,720 bytes program (27%), 39,960 bytes globals, ESP32Servo 3.2.1; no warnings in ASRACS code (one unused-variable warning inside ESP32Servo). Sketch `d5406af985c59888c05f59fe1a6ef03b3803d643bee1889962227ef0a50856ae`, binary `d7e3c09978b9fbfb3e43ca9985a6ab12f0c5c6fbf890933500f490757c3442e4` |
| Browser | Toolbar Calibrate: disabled in Demo; "Calibrate IMU" with the switch open → calibrating; "Calibrate servos" with it closed → confirmation → `BENCH_CAL_UNCOUPLED` → six steps. Fits at 1024 px |

Not tested natively: the I²C bus recovery and `Wire` timeout, which need the real bus. The drive side of the IMU fault is tested. Bench step B8 covers the hardware side.

## Release 0.8.1

Run on 19 November 2026, same toolchain. Logs: `builds/logs/javascript-tests-0.8.1.log`, `native-tests-0.8.1.log`, `esp32-build-0.8.1.log`. **Compiled, not uploaded. No servo has been driven.**

| Check | Result |
| --- | --- |
| `npm test` | **129/129 passed.** New tests: <ul><li>v4 parsing: `D.calMode`, `W,2` with contradictions rejected, `A,id,mode` builder</li><li>the one-servo flow against the rig stand-in: combined run → NO_ROTATION, left only → "left done" and no following, right only → valid with the single-servo gain, pair speed → pair gain</li><li>`PAIR` refusal</li><li>stick readout rules</li><li>the named pause reasons</li></ul> |
| Native firmware | **16/16 suites passed.** Protocol: `A,id,mode` 0..3; 4, −1, 1.0, 01 and a fourth field refused. New per-servo suite, on a shaft where an unpowered servo locks the other: <ul><li>the combined run fails with NO_ROTATION and saves nothing</li><li>the left-only run finds the left stop point within 4 µs, never pulses the right servo, and leaves the drive OFF</li><li>with half a calibration no target produces a pulse</li><li>the right-only run completes with gain from each servo alone</li><li>with both horns on, the rig reaches 12° and returns to 0° within 1.8°, although neither servo can turn the shaft alone</li><li>pair speed gives the pair gain within 1.5 µs per °/s of the single estimate</li><li>recalibrating the left servo after its stop point moved to 1530 µs keeps the right one</li><li>a 0.8.0-style record loads; an empty one is refused</li></ul> |
| ESP32 build | Program 354,955 / 1,310,720 bytes (27%), globals 39,672 / 327,680 bytes (12%), no warnings. Sketch SHA-256 `e5d9bc5bf1fb3692040c27b2f02ae1e3102190e446e09ec689a2ea26d4bd25b2`; `ASRACS_ESP32.ino.bin` SHA-256 `fcbcd8fa590fedd05c821fa28dbe0b57f07542839ea0c5315845d0bc0ed90cfd` |
| Browser, in-app | <ul><li>Toolbar without the logo at 1280 px and 375 px.</li><li>Stick: parked → "Parked · press Arm to fly" with a grey dot. Armed: two arrow keys → "Nose up 7° · Bank right 18°" with the dot on the rim. A real mouse drag down-left read "Nose up 10° · Bank left 14°" at its peak and sprang back to "Centred".</li><li>Connected via `?rig=sim` with back-drive off: Calibrate both → Servo fault (no rotation, with the one-servo hint). Left only → "Left done · right needed", System "Left servo done: calibrate the right servo". Right only → Calibrated, gain "each servo alone", Active. Pair speed (enabled only then) → gain "both servos together".</li><li>Escape → "Flight paused: servos stopped from the dashboard."</li><li>No console errors; no horizontal overflow at 375 px.</li></ul> |

Found and fixed during this run:

- **Parser underflow.** `uintField` accepted `4` for the 0..3 mode field (unsigned underflow).
- **Stick diagonals.** Keyboard diagonals put the dot outside the round pad.
- **Event wording.** The calibration start message was logged twice. Pausing for a calibration said "the rig is not armed".

The synthetic pointer events used in the first stick check were ignored, because pointer capture refuses a made-up pointer ID. A real drag through the browser tool was used instead.

Not performed: anything on hardware. In particular, whether a single MG90S 360 can turn the model with the other horn removed (bench B15).

## Release 0.8.0

Run on 18–19 November 2026 with the same toolchain as 0.7.x (Windows 11, Node 24.20.0, Zig 0.14.1, Arduino ESP32 core 3.3.12). Logs: `builds/logs/javascript-tests-0.8.0.log`, `native-tests-0.8.0.log`, `esp32-build-0.8.0.log`. **The firmware was compiled, not uploaded. No servo has been driven.** Every result below comes from native tests against a simulated rig, or from the JavaScript rig stand-in.

| Check | Result |
| --- | --- |
| `npm test` | **125/125 passed.** New `tests/connected-mode.test.mjs` (9 tests): v3 parsing and malformed frames; RigLink readiness, refusals, IMU calibration, stale link, reboot, arming at power-up with the switch open or closed; Stop holds until Resume; recorder rig columns; and the hardware-in-the-loop flight (below). Presentation tests rewritten for the rig's System modes (8). Removed: profile-header freshness (the header no longer exists). |
| Native firmware | **15/15 suites passed** (`-Wall -Wextra -Werror`). Core (10): protocol v3 including retired verbs, switch and IMU calibration, arming and link, RAM log v2, IMU confidence, Euler kinematics, LED, standalone monitor, IMU noise, retry gate. Servo drive (5), against a simulated pair with stop points 1512/1489 µs, dead bands 18/22 µs, mirrored directions and 0.7 °/s per µs: calibration recovers each stop point within 4 µs and the mirrored signs, with travel under 10°. Positioning reaches ±1.5°, with the peak rate below 1.5× the 15 °/s setting, and removes the signals at the target. Interlocks and faults: switch open, not armed, IMU loss, stale target, calibration interrupted, 33° trip (X cannot clear it while beyond 30°), blocked shaft → STALL, no pulse without calibration, calibration refused when not armed or beyond 20°. Fail-safe calibration: a stop point outside the search window ends in a fault with nothing saved and travel bounded, and same-handed mounting is measured, not assumed mirrored. No host: no motion at all. Not covered natively: the AXIS fault paths. |
| Hardware-in-the-loop (JS) | Engine against the rig stand-in. Parked with the switch open: no targets sent, and the shown pitch is the measured pitch. Armed: trim commanded; the rig settles within 2°. A 6° stick pull: the rig rises more than 3° at no more than 15 °/s, and the engine's pitch equals the measured pitch to 0.01°. AoA = pitch − path wings level. Commands never exceed ±30° with protection off. Switch open, IMU fault, stale link and Stop each park the engine and stop the target stream. |
| Authority boundary (static) | `tests/single-sketch.test.mjs`: LEDC appears only in `servoPulse()`. `servoPulse()` is called exactly twice, with `o.left/o.leftUs` and `o.right/o.rightUs` from `servos.tick(driveInputs(ms))`. No Servo library, analogWrite, MCPWM, RMT, DAC or tone. Plain writes to servo pins only drive LOW. |
| Generated sources | Single-file sketch current; every embedded digest matches |
| ESP32 build | `esp32:esp32:esp32`: program 353,759 / 1,310,720 bytes (26%), globals 39,640 / 327,680 bytes (12%), no warnings. Sketch SHA-256 `95c7a25fe038c69f4b87b74204f53c6d6cd4ac1d73b6201365e3e61de11e2508`; `ASRACS_ESP32.ino.bin` SHA-256 `5dfe1afb091bd75fe86ed1622df6921771f5fac19c4efb43880f0a3fcb27bcf4` |
| Browser, in-app, `?rig=sim` | Demo unchanged: parks, arms, Normal. Connected: Standby → close switch → Setup required → **Calibrate servos** → six steps → Active "Rig follows the flight at up to 15°/s". Stick pull: the rig follows the rising command (measured 3.6° → 10.0° in 2 s), climb and AoA respond. Escape: Servos stopped, outputs off, flight paused; Resume restores Active. Opening the switch: Standby, outputs off. Flight Analysis loads. No console errors. At 375×812 no horizontal overflow. |

Found and fixed during this run:

- **Stop did not stick.** X stopped the rig, but the next 25 Hz target restarted it within 40 ms. Fixed with a host-side hold until Resume, plus a test.
- **Stand-in arming.** The rig stand-in required an explicit open–close cycle, while the firmware arms when it sees the switch open at power-up. The stand-in now matches, with a test for both power-up cases.
- **Wording.** The "High angle of attack" toast fired when the control law was merely limiting the stick demand. Several texts still said the stick "never commands hardware".

Not performed: anything on hardware. The bench sheet steps B13–B18 for the servos are new and unexecuted.

### Hardware

No hardware results yet. Run the [Phase B bench sheet](bench/PHASE_B_BENCH_SHEET.pdf) and copy each step's recorded value and result here, with board identity and the flashed image hash. **Do B13 (servo stops without a signal) before any powered servo test.**

## Release 0.7.1

Run on 12 November 2026 with the same toolchain as 0.7.0. Logs are in `builds/logs/*-0.7.1.log`. The firmware was compiled, not uploaded.

| Check | Result |
| --- | --- |
| `npm test` | **117/117 passed** (107 in 0.7.0). New: presentation rules (7), physics trials (7, replacing the legacy-model trial tests), profile freshness (2), CSP (1). The protocol suite now runs on the physics simulator |
| Native firmware | **13/13 suites passed**. New: IMU retry back-off (11 re-init attempts per second rather than 101), advisory sequence (including a dwell starting at uptime 0) |
| C++ vs JS parity | Force model unchanged from 0.7.0. Envelope: 600 samples, 0 differences, bits 1–128 except 8 exercised. **Advisory: 0 differences** through NORMAL, WARNING, RECOVERY and CLIMB |
| Generated sources | `profile.h` and the single-file sketch both current |
| ESP32 build | Program 349,312 bytes (26%), globals 40,420 bytes (12%). `ASRACS_ESP32.ino.bin` SHA-256 `8295c414766beef01d7a9547db93ad67d9b5c9ce0cc345902435e7b81aa78eff`. The build now also fails on a stale `profile.h` |
| Backward compatibility | Both existing v1 recordings in the project root import with 0 issues (62 and 309 records), marked `protocol: 1` |
| Browser, in-app | Under the new CSP: 3D scene, import map, fonts and Flight Analysis load with no console errors; Demo arms, System shows Standby → Active, banking updates the readouts |

Not performed: screen-reader check of the envelope announcements (logic is unit-tested), any hardware test. The physics trials run on the unvalidated generic model.

### Hardware

No hardware results yet. Run the [Phase B bench sheet](bench/PHASE_B_BENCH_SHEET.pdf) and copy each step's recorded value and result here, with board identity and the flashed image hash.

## Release 0.7.0

Run on 12 November 2026, Windows 11, Node 24.20.0, Zig 0.14.1, Arduino ESP32 core 3.3.12. Logs are in `builds/logs/*-0.7.0.log`. The firmware was compiled, not uploaded.

### Executed and passed

| Category | Check | Result | Evidence |
| --- | --- | --- | --- |
| Unit, integration, regression | `npm test` | **107/107 passed** (94 at the 0.6.2 baseline) | `javascript-tests-0.7.0.log` |
| Native firmware | `scripts/test-firmware.ps1` (`-Wall -Wextra -Werror`) | **11/11 suites passed** (5 at baseline): protocol, switch/state, physics references, envelope, physics-driven advisories, Euler kinematics, LED patterns, 10-minute no-host run, IMU noise, IMU confidence, RAM log | `native-tests-0.7.0.log` |
| C++ vs JS force model | `npm run test:parity` | 10 fields within tolerance after 1 s at 8° pitch, 15° bank (C++: 90.486 kt, 1,006.0 ft, 3.463° path) | `parity-0.7.0.log` |
| C++ vs JS envelope | same | 600 samples of a scripted manoeuvre, **0 differences**; bits 1, 2, 4, 32, 64, 128 exercised | `parity-0.7.0.log` |
| Equation level | `tests/physics-validation.test.mjs` | ISA density within 0.2% of table at 0–3 km; q, L, D, drag polar exact; trim L = W and T = D within 1 N over 30 s; Vs = 53.67 kt at sea level and √2 ratio at 60° bank | test log |
| Reference comparison | same | Phugoid period within 2% of Lanchester at 90/120/150 kt (90 kt: 20.92 s vs 20.98 s); damping within 15% (0.061 vs 0.065) | test log |
| Numerical stability | same | 10 ms semi-implicit Euler vs independent RK4 at 1 ms over 30 s: within 0.3 kt, 0.3°, 10 ft | test log |
| Kinematics | JS and native | Zero-sideslip AoA recovers α from an independent direction-cosine construction over full grids (1e-9° JS, 0.01° float32) | test logs |
| Abnormal condition | same | Idle, altitude-holding deceleration: first caution precedes STALL by ≥ 2 s | test log |
| Sensor noise | native | ±0.02 g / ±0.5 °/s uniform noise at rest for 30 s: attitude error < 0.5°, no upset flags | native log |
| Boundary and edge | JS and native | AoA solver reports unsolvable bank/path cases; NaN state gives `NOT_EVALUATED`; mounting offsets > 15° refused; T/AoA/load clamps parse at limits | test logs |
| Authority boundary (static) | `tests/single-sketch.test.mjs` | No PWM/LEDC/Servo/DAC/tone/RMT/MCPWM API in the sketch; every servo-pin write is `LOW` | test log |
| Protocol and security | JS and native | `protection=0` refused by device and simulator (`E,id,RANGE`) and by the host builder; v1 identity refused on the live link; v1 recordings still import with `{ legacy: true }`; fuzzed numeric fields never parse | test logs |
| Controller without dashboard | native | 60,000 ticks with no host: ACTIVE, model and envelope running, link reported down, switch kill still immediate | native log |
| Switch | native | Open immediate, closed after 50 ms, calibration only when open, KILLED stops envelope evaluation | native log |
| Communication loss and reconnect | JS | Stale after 1 s clears edits; boot change clears session; lost acknowledgement triggers Q before retry | test log |
| Corrupted telemetry | JS | Malformed, overlong, non-ASCII, out-of-range and wrong-length frames rejected whole; `envelope` > 511 rejected | test log |
| Firmware build | `scripts/build-firmware.ps1` | `esp32:esp32:esp32`: program 349,164 / 1,310,720 bytes (26%), globals 40,396 / 327,680 bytes (12%). Application `ASRACS_ESP32.ino.bin` SHA-256 `14a67f91f1ff9978d810612d4e04102f73c35547eb73ee9257231cfd5035ebfc` | `builds/esp32-single/logs/build.log` |
| Dashboard in browser | Manual, Demo mode | At 1440×900: System showed Standby when parked and Active when armed; chips read "Not evaluated" while parked. Pulling and banking with Demo protection on held AoA near 12° ("limiting"). With Demo protection off: HIGH AOA at 62 kt, LOW SPEED, STALL at 54 kt about 5 s later, logged in that order. At 375×812: no horizontal overflow and no clipped chip labels. No console errors | Event log text captured in the session |

### Executed and failed during development (all fixed before release)

| Failure | Cause | Fix |
| --- | --- | --- |
| Demo `T.aoa` differed from Demo diagnostics once AoA was bank-corrected | `physics-device.js` still sent pitch − γ | Send the model AoA (audit F10) |
| Connected CSV rows flagged "physics-invalid" | Recorder stopped copying load factor when it moved to `T` | Recorder falls back to the model value (F11) |
| 26 JS tests and 1 native assertion | Fixtures encoded v1 frames or asserted that a host may set `protection=0` | Fixtures moved to v2; the old assertion now expects refusal |
| Steady-turn and phugoid tests on first run | Test set-up errors: full throttle in a "steady" turn; observation window shorter than 4 periods at 150 kt | Thrust set to drag; 240 s window |

### Simulations with unvalidated models

The envelope, recovery and deceleration scenarios run on the generic profile. They show that the logic responds correctly to that model, not that the thresholds suit any real aircraft or the rig. Post-stall numbers are not meaningful: a browser run reached 67° AoA within about 10 s after the stall, because attitude is prescribed. See [PHYSICS_VALIDATION.md](PHYSICS_VALIDATION.md).

### Blocked by missing hardware

Not performed: no board was connected and nothing was uploaded.

- IMU axes/signs on the assembled rig
- I²C error rates
- switch contact bounce and D4 short behaviour
- D2 LED presence and polarity
- watchdog and brownout reset timing and the 2048 flag
- servo pin state through reset
- USB CDC throughput and real unplug/replug
- J1-only operation, which is also blocked by the drawn power design
- all hardware-in-the-loop FMEA lines

### Not yet performed

- Connected-mode browser session against real firmware
- Accessibility audit with a screen reader
- Long-duration (> 1 h) soak of the Demo
- CSP and dependency audit beyond the vendored Three.js licence check

## Release 0.6.2

All 94 JavaScript tests passed. The throttle regression covers readable endpoint labels on the compact scale. Browser checks at 1280×720 and 375×812 verified the throttle readout centered on its reference marks and the joystick below throttle. Keyboard endpoint changes reached 0% and 100%. Pointer and keyboard input moved the Demo aircraft, and the joystick returned to center on release. See `builds/validation/cockpit-controls.png`.

## Release 0.6.1

| Check | Result |
| --- | --- |
| JavaScript | 93 tests passed. Covers horizontal tape commits, rotational moments, finite response, source-aware imports and optional diagnostic fields. `builds/logs/javascript-tests-0.6.1.log`. |
| Native | Five suites passed. Includes initial gravity rejection, brief gyro continuation, the 250 ms cutoff, gravity reacquisition, and the original switch, calibration, and recorder tests. |
| C++/JS parity | All ten fields passed. In the 1 s force case, C++ specific energy was 4,090.889 J/kg and net specific power was 35.131 W/kg. |
| Demo control authority | From zero rate at 1,000 ft with the same 10° pitch and 20° bank demand, first-step pitch moment was 0, 53.126 and 478.135 N·m at 0, 30 and 90 kt. Roll moments were 0, 93.502 and 841.518 N·m. Rate damping, neutral trim and bounded integration passed automated checks. |
| Cockpit | Desktop and 375 px layouts verified. The desktop stack shows the complete joystick under throttle. The airspeed tape responded to Right and exact entry. Holding Down on the armed Demo sidestick produced a positive pitch rate and changing model energy. No cockpit runtime warnings or errors appeared at final capture. |
| Replay | Browser imported the actual 156-row Atlas excerpt and reported 39 observations per channel, 117 blank slots, and 1 s median/max per-channel intervals. Browser imported a sparse synthetic SimConnect-format CSV under a separate simulator source. No live SimConnect session was used. |
| ESP32 single sketch | Compiled for `esp32:esp32:esp32` with Arduino ESP32 core 3.3.12. Program storage 345,980 bytes and static RAM 40,380 bytes. Application SHA-256 `c459e80adc63ca4d054fe12ad4ab6c51a5e4dba3ffd49ce5c64bf496c51f09c2`. |
| ESP32 modular sketch | Compiled for the same target. Program storage 346,032 bytes and static RAM 40,380 bytes. Application SHA-256 `e1e5871fbf845d6f60c05fed4e2ae19384375796895905df0f327c480a9246c3`. |

These are deterministic generic-model and bench-software results. No flight measurements establish aircraft-specific accuracy. Real accelerometer dynamics, the single-IMU confidence gate, J1 supply wiring and switch timing still require bench validation. The compiled firmware was not uploaded.

## Release 0.6.0

| Check | Result | Evidence |
| --- | --- | --- |
| JS regression suite | 84/84 passed | `npm test`, `builds/logs/javascript-tests-0.6.0.log`. Includes sidecar parsing, selective updates, bounded log retrieval, replay, and sketch freshness. |
| Native C++ | Four suites passed | `scripts/test-firmware.ps1`. Covers switch, calibration, sample faults, model progression with no host, throttle continuity, and recorder capacity. |
| Native/JS force parity | Passed | `npm run test:parity`. Eight values meet declared tolerances. C++ at 1 s gives 90.541809 kt, 1,005.699158 ft, 3.310535° path and 529.489563 ft/min. |
| Numerical scenarios | Passed | Nominal trim drift was 0 kt and 0 ft after 10 s in JS. A 60° bank halved instantaneous projected lift. Idle thrust reduced specific mechanical energy by 364.34 J/kg in 10 s. A 250 ms attitude disturbance changed path by 1.388°. Simultaneous telemetry and IMU failure froze the model until the sensor returned. |
| Log bounds | Passed in native and JS | Native inserts 300 entries, retains 256, and reports 44 overwritten. Host tests exercise a fixed retrieval boundary under concurrent appends, malformed pages, partial read/export, gaps and reboot identity. |
| Cockpit | Passed in browser | At 1280×720 the airspeed gauge, horizontal speed range and vertical throttle tape fit in order. Speed changed 90→91 kt via keyboard, and throttle accepted arrow keys and exact entry of 65%. Settings has no throttle input. At 375×812 the same order is scrollable without horizontal overflow. Demo fault injection invalidated attitude and AoA. `builds/validation/advanced-cockpit.png`. |
| Historical replay | Passed in browser and parser | Atlas 3591 projection imported 156 rows, one session, zero integrity findings. Original timestamps, sparse channels and computed airspeed/pressure altitude appeared. Generic prediction remained unavailable. `builds/validation/atlas-3591-analysis.png`. |
| ESP32 single sketch | Compiled | Espressif Arduino core 3.3.12, `esp32:esp32:esp32`. Program storage 345,628 of 1,310,720 bytes and static RAM 40,356 of 327,680 bytes. Application SHA-256 `3c8830ee75821442f2177b88452be45c338f9afe368f1cf9f99ebaf216b91a0a`. |
| ESP32 modular | Compiled | Same target/core, program storage 345,672 bytes and static RAM 40,356 bytes. Application SHA-256 `63b3ae24ad27a6fcab1520e065bf26448aea0fb41f832471915ef931ecb010bc`. |

Native tests exercise immediate kill within one software tick, a 50 ms enable debounce, 1,500 ms heartbeat expiry, and continued computation during host absence. Browser `T` freshness expires at 1,000 ms and `M` at 2,500 ms. Hardware loop time and jitter, actual serial latency, uptime, attitude accuracy, availability and operational false alarm rates remain unmeasured. Electrical brownout, watchdog timing, independent J1 power, measured switch latency and physical mounting/servo travel require the actual rig. No firmware was uploaded during this validation.

See the [scenario matrix](SCENARIO_MATRIX.md) for test mappings and the [flight data report](FLIGHT_DATA_ANALYSIS.md) for channel coverage and missingness.

## Flight physics 0.5.0

All 64 JavaScript tests passed. The new model and adapter tests check atmospheric density, squared-speed dynamic pressure, steady trim, responses to power and bank, post-stall forces, deterministic stepping, bounded telemetry, frozen state on faults, and ground contact. Four native firmware suites and the native/simulator comparison passed. The complete single-file sketch matched its source modules.

The browser held 90 kt and 1,000 ft at reference trim. Reducing throttle to idle produced 79 kt, 986 ft, and −230 ft/min during the observed run. **Trim steady flight** restored a level path and a 1.00 g load factor at the new state. CSV export produced 1,081 rows labeled `simulation` and `generic-fixed-wing`, with flight-path and force columns. Verified both the original Classic Demo and the new profile, including controls at a 375 px viewport. Browser logs showed no warnings or errors. Screenshots and sample output are under `builds/validation/flight-physics-*`. Physical ESP32 validation is pending.

## Dashboard 0.4.0

Compared the original ASCS dashboard and the revised ASRACS dashboard on localhost. Checked the desktop panel positions, Demo defaults at 220 kt and 5,000 ft, Shift-arrow speed input, the scenario menu, Arm/Park and Escape, the camera presets, the trend legend, and settings focus at a 375 px viewport. The final browser console showed no errors or warnings. The comparison screenshot is `builds/validation/ascs-parity-dashboard.jpg`.

The protected Pull-up trial demonstrated the 12° cap. The unprotected trial logged virtual stall at 15.4° and saved 802 telemetry rows. A nose nudge at normal Demo pitch triggered recovery at 16.9°. Manual Record and Stop saved 349 rows. All 49 JavaScript tests, four native suites, and the native/simulator comparison passed. The ASCS baseline passed its 13 tests. Connected USB hardware validation is pending.

## Release 0.3.0 evidence

Validation date: 12 November 2026. Release 0.3 uses the supplied ASCS dashboard as its direct base and retains final Version B firmware. GPT-6 Sol implemented the changes; the main agent reviewed, corrected and verified the integrated result.

## Release 0.3.0 software checks (historical)

| Check | Result | Evidence and scope |
|---|---|---|
| JavaScript suite | 40/40 passed | `npm test`; `builds/logs/javascript-tests.log`. Includes the replacement ASCS Tape and DeviceClient tests. The obsolete reconstructed-stage module/tests were removed. |
| Native firmware core | Four suites passed | Re-executed `builds/native/core_test.exe`; the firmware source and prior compiled test artifact are unchanged. Original compilation evidence remains in `builds/logs/native-tests.log`. |
| Native C++ / simulator comparison | Passed | `node scripts/native-parity.mjs`: `3,4,10.000,960.875,-234.566,0.000`. |
| Complete Arduino sketch freshness | Passed | `python scripts/generate-single-sketch.py --check`, also executed by the JavaScript suite. Raw-byte equality and every embedded source digest are verified. |
| Direct ASCS source provenance | Passed | `dashboard/css/app.css` and `dashboard/js/spring.js` remain byte-identical to the supplied ASCS files. See `dashboard/ASCS_REUSE.md`. |
| Browser runtime | Passed observed workflows | Local app, actual WebGL MQ-9 rendering and input/fault workflows below. No browser error/warning entries at final capture. |
| Release integrity | Passed | Every entry matched `MANIFEST.sha256`; a fresh extraction passed 40 JavaScript checks, four native suites and the native/simulator comparison. Evidence: `builds/logs/package-check-0.3.0.log`. |

The unchanged complete ESP32 sketch was already compiled successfully with Espressif Arduino core 3.3.12, generic classic ESP32 `esp32:esp32:esp32`, under `builds/esp32-single/`. This dashboard-only revision did not require a new firmware binary. The build uses 317,428 bytes of program storage (24% of the selected 1,310,720-byte partition) and 23,812 bytes of global dynamic memory (7% of 327,680 bytes). The application binary SHA-256 is `17f2d0ce6bd26e03485e74988413c39e8aa923dcfa54388efadb3dd5c09b033d`. Its original successful compile log, bootloader, partitions, merged image, ELF and map are included. Earlier modular binaries remain separately identified under `builds/esp32`.

## Browser verification

The final layout was inspected at 375x812, 768x1024, 844x390, 1024x768, 1280x800 and 1440x900. Phones, tablets and short landscape windows use a scrolling instrument layout. On desktop, the copied ASCS floating instruments and toolbar remain. The 1024 px toolbar fits inside the viewport after restoring the ASCS responsive brand rule. Phone/tablet content widths were 360/753 px respectively, reflecting scrollbars rather than horizontal overflow. Compact scene controls scroll with the scene, and camera fitting uses the actual panel bounds.

Observed functional checks:

- Exact speed entry applied 123 kt directly, then Shift-arrow applied 133 kt. No extra cockpit Apply bar was required.
- Altitude target entry applied 1500 ft while live virtual altitude remained 1000 ft, then evolved separately when the demo switch enabled computation.
- A 301 kt entry was rejected and remained editable; Escape cancelled it. An empty flight-path field remained empty across telemetry updates and blocked form submission with a focused error.
- Pointer dragging changed speed from approximately 90 to 109 kt. The copied sidestick produced simulated pitch/bank changes and recovery status, then returned toward center.
- Sensor-fault injection blanked attitude/AoA and ghosted the model. Pausing telemetry blanked the tapes/VSI and disabled changes after the freshness limit. Restoring telemetry recovered the device snapshot.
- Demo restart changed boot identity and cleared old session state. Killed-state calibration completed and restored valid attitude; calibration was unavailable while the demo switch was enabled.
- The ASCS trend sheet opened and displayed source-aware traces and events. Its collapsed body is removed from keyboard navigation; the visible drawer body scrolls within its detent.
- Phone settings Close returned focus to Settings. Numeric altitude editing remained usable after scrolling to its tape.
- Recording/export produced 221 simulation rows in `builds/validation/direct-ASCS-simulation-export.csv`. Parsed values included pitch 0..20.7 degrees, bank 0..28 degrees and speed 90..109 kt. Every row was labeled simulation.

Current evidence is `builds/validation/direct-ASCS-desktop.jpg`, `direct-ASCS-mobile.jpg`, `direct-ASCS-tablet.jpg` and `direct-ASCS-trends.jpg`. Older `cockpit-inputs-*`, `cockpit-*` and `simulation-export.csv` artifacts belong to the superseded 0.1/0.2 UI and are historical. `ascs-reference.jpg` and the rendered plan reference remain comparison evidence.

## Regression and review scope

The new DeviceClient suite covers query-only connection/reconnection, field-revision coalescing through delayed telemetry, stale/boot invalidation, strict identity/sequence checks, evolving and rounded speed after acknowledgement, lost-acknowledgement query/review, and the real synchronous simulator command path. It prevents the former review defect where comparing dynamic speed with a requested snapshot could repeatedly send V and reset recovery. New Tape tests cover pointer cancellation, key-release commits, stale input guards, blank/out-of-range exact entries, Escape and Enter.

Existing tests retain strict protocol parsing, atomic configuration, calibration and switch priority, deterministic recovery/landing, framing/stream cleanup, bounded source-aware history, local server routes, vendored dependency hashes, plan-derived MQ-9 geometry and generated-sketch provenance. The portable C++ suite covers parser overflow/NUL/numeric boundaries, immediate kill/debounced enable, rollover, sensor failure, stationary calibration, link expiry and virtual recovery behavior. The native comparison establishes agreement only for its stated deterministic scenario.

Review also corrected serial-picker/source-switch races, immediate promise rejection handling, stale-transition form/history cleanup, live-altitude versus target presentation, stale metadata text, theme/reduced-motion listeners and panel-aware scene fitting. Serial picker race handling and GPU/context restoration were reviewed in source; no physical USB device, forced GPU loss or live OS preference change was tested.

Retained prior evidence includes 13/13 supplied ASCS baseline model tests, Version A/B schematic net checks (18 nets/57 pins and 9 nets/26 pins), the seven-sheet final Version B plan checks and rendered B-E1 comparison. Those sources were unchanged by this dashboard revision. Drawing consistency and software tests do not validate real hardware or aircraft performance.

## Toolchain and build conditions

The run used Node.js 24.20.0, Arduino CLI 1.5.1, Espressif Arduino core 3.3.12 and Zig 0.14.1 for native C++17 tests. Arduino builds use `esp32:esp32:esp32` with the core's default classic ESP32 flash/partition settings. Exact clone-board capacity and upload settings remain unverified. The final compile log contains the warnings/errors produced by that build.

The Windows sandbox initially prevented Xtensa execution with a DLL relocation error, and native Zig compilation also failed in the sandbox. The authorized compilers succeeded outside the sandbox. The included scripts are normal local development scripts and require working compiler execution permissions. The local browser preview also required the server to run outside the sandbox. The failed first attempts were tooling-environment failures, followed by successful reruns.

## Physical tests awaiting equipment

No physical board was uploaded, no USB serial device was connected, and no actuator was driven. Since 0.8 the firmware does drive the servos, but that code has run only in native tests. The following remain unperformed.

| Physical check | Required evidence |
|---|---|
| Board identity, flash and GPIO allocation | Purchased-board inspection and schematic/continuity confirmation |
| MPU6050 wiring, regulator and pull-ups | Rail measurements, identity read and real transfer reliability |
| Attitude axes and calibration accuracy | Known-angle fixtures, vibration tests and bias/drift observations |
| NVS calibration durability | Real power cycles, interrupted writes and invalid-record behavior |
| Switch and power interruption | Both-pole continuity, loaded interruption, sense polarity and capacitor discharge |
| Standalone cable removal | Continuous independent controller power, no backfeed and measured reset behavior |
| USB reconnect | Actual CH340 driver, port open/close and DTR/RTS auto-reset behavior |
| Firmware timing/watchdog | Logic analyzer or instrumentation under load, forced-stall reset verification |
| Servo mechanics and current | Individual/coupled neutral, direction, pulse endpoints, loads, current and clearances |
| MG90S 360 behaviour (0.8) | Stops without a signal (B13); calibration result and repeatability (B15); positioning accuracy, rate and hold (B16); interlock stops (B17); end-stop trip (B18) |
| Hardware-in-the-loop or flight | Appropriate constrained equipment and independent qualified review |

The supplied power schematic includes the J1 DC jack, but routes it only to the servo rail. Meeting the user's intended DC-powered standalone operation requires a reviewed controller branch from that existing input and validated USB power isolation. Software supports communication-independent execution while powered. From 0.8 the servo outputs are live, at the owner's direction, under the firmware interlocks ([safety assessment](SAFETY_ASSESSMENT.md)). All physical deployment claims depend on completing the relevant checks above.

## Reproduction

Run `scripts/test-firmware.ps1`, `npm test` and `scripts/build-firmware.ps1` from the project root. Up to 0.7.1 `node scripts/native-parity.mjs` also compared the C++ and JS flight models; 0.8 removed the C++ model and that script. Then run `scripts/package-release.ps1`. The release contains a `MANIFEST.sha256` covering packaged files. The native executable is a Windows test artifact. Rebuild it for another operating system before performing the native comparison there.
