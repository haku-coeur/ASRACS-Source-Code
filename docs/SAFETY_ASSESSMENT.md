# Safety and reliability assessment

Release 0.8.0, 18 November 2026, updated for 0.8.1 (per-servo calibration) and 0.9.0 (23 November 2026: SG90 180° positional servos with ramping). Supersedes the 0.7.0 assessment. This is an informal hazard analysis and FMEA for an educational tabletop rig. It borrows structure from ARP4761-style assessment but claims no compliance or certification of any kind.

**Nothing in this release has been run on hardware.** The servo controller has been tested only against a simulated rig in native C++ tests, and the dashboard only against a JavaScript stand-in for the rig.

## 0. What changed in 0.8.0 and why

Up to 0.7.x the servo outputs were inhibited, and §6 of the 0.7.0 assessment listed eight gates to close before any code could move a servo. On 18 November 2026 the project owner directed a change for the tabletop model. The rig now uses MG90S 360° continuous servos, and in Connected mode the servos set the model's pitch from the dashboard flight engine.

**That change is implemented, but the gates are still open** (§6). Instead, the firmware contains the actuation interlock that gate 7 asked for, and §6 lists what must happen before the first powered run. This rig is a small model on a dowel driven by two 9 g hobby servos. It is not an aircraft, and nothing here may be reused to actuate a real flight control.

## 0.9 SG90 positional servos: what changes for safety

- **H2 changes:** a positional SG90 without a signal goes limp. It does not keep turning, so the 0.8 hazard "servo keeps turning without a signal" no longer applies.
- **New, snap on first pulse:** a positional servo drives to its commanded angle at full speed. This is mitigated by soft start, where the first commanded angle is the measured pitch. Before calibration the nominal mapping is used, so a horn fitted far off-centre can still swing the model on the first pulse of a calibration. The ±12° travel guard then cuts the signals. **Fit the horns close to level.**
- **New, servos fighting:** both servos hold an angle. If their calibrations disagree, they push against each other through the dowel. This is mitigated by per-servo calibration, the pair check (fault AXIS) and the tracking check (STALL).
- **Holding** keeps the signals on. Stopping still removes them: opening the switch, a stale target, Stop servos or any fault.

## 1. System and authority boundary

The ESP32 reads an MPU6050 and the two-pole switch. It positions the model in pitch with two mirrored MG90S 360 servos on one dowel. The browser flight engine, the same in Demo and Connected, decides the pitch command.

| Function | Authority | Enforcement |
| --- | --- | --- |
| Servo pulses GPIO27 / GPIO13 | **Pitch of the tabletop model, ±30°, at most 30 °/s (default 15)** | One function, `servoPulse()`, generates pulses. It is called only with the outputs of `ServoDrive::tick()`, which applies every interlock first. An automated test (`tests/single-sketch.test.mjs`) checks that no other pulse API or call site exists. |
| Servo power | Hardware | SW1A interrupts the 5 V servo rail independently of software |
| Physical switch (sense on GPIO4) | Overrides everything | Open → no signal and faults cleared on the same 10 ms tick. Closed must be stable for 30 ms (no hardware debounce on D4). |
| Arming | Required for any motion | The switch must have been **open** at some time since power-up. A rig powered with the switch already closed stays off until the switch is opened once (flag 1024). |
| Dashboard flight engine | Proposes a pitch target (`S`) | Clamped to ±30° by the firmware. It is used only while fresh (≤ 500 ms) and only with the switch closed and armed, IMU ACTIVE, servos calibrated and no fault. |
| Engine "protection" control law and advisories | Shape the engine's pitch command, so in Connected mode they move the model indirectly | Same limits as any target. Envelope flags and advisory labels are never sent to the rig. |
| Dashboard Stop servos / Escape | Stop | `X` plus a host-side hold of the target stream until Resume |

**What can move a servo:** a fresh target, or a running calibration, with every interlock satisfied. **What can stop the servos:** opening the switch, the IMU leaving ACTIVE, a stale target, a fault, `X`, a pitch beyond 32°, a latched IMU fault (five failed I²C reads), or a reset.

## 2. Hazard list

Severity uses a bench scale: **Catastrophic** (injury), **Major** (equipment damage, or a misleading safety indication during a test), **Minor** (lost data or degraded indication), **Negligible**.

| ID | Hazard | Causes | Severity | Mitigations in 0.8.0 | Residual |
| --- | --- | --- | --- | --- | --- |
| H1 | Unintended servo motion (pinch, model strike) | Software fault; pin glitch at boot; rail powered while believed off; operator unaware the rig is live | Minor–Major (9 g servos, light model) | Interlocks (§1); arming edge; LED steady when ready; ±30° limit and 32° trip; 500 ms target timeout; SW1A rail cut | **Medium.** Pin state before `setup()` (A2), SW1A under load (A3) and real servo behaviour all unverified |
| H2 | Servo does not stop when its signal is removed | The design assumes an MG90S 360 with no pulse stops. Some continuous servos hold their last command instead. | Major | Bench step B13 must confirm it before anything else | **High until measured.** If a servo holds its last command, the stop and hold logic is wrong for that servo. |
| H3 | Runaway in the wrong direction | Calibration sign wrong; IMU axis flipped after calibration; mechanical slip on the dowel | Minor–Major | Calibration checks direction (AXIS) and travel (±10°); runaway ends at the 32° trip (LIMIT, latched) | Medium: motion up to about 32° is possible before the trip. Fit end stops at about ±35°. |
| H4 | Servos fighting through the shaft | Stop points or directions differ | Minor (heat, gear wear) | Per-servo stop point, dead band and sign; both signals removed at the target; STALL after 1.5 s saturated without motion | Low–Medium; gear back-drive is unverified (A6), but one-servo calibration (0.8.1) no longer depends on it |
| H5 | Missed or misleading annunciation | IMU in-range fault; simulated data mistaken for measured | Major in a training context | Only pitch is labelled measured; everything else is labelled virtual; stale after 1 s | Medium: single IMU (A4) |
| H6 | Operator misreads state | Live rig thought to be safe | Minor–Major | System panel modes (Setup required, Servos stopped, Servo fault, Active); LED on only when armed and healthy; Active text names the speed | Low, pending an LED check on the real board |
| H7 | Controller power loss | Laptop USB unplugged or asleep | Minor | Servos stop without pulses (if H2 holds); RAM log loss documented | Medium (A1) |
| H8 | Electrical: 5 V 2 A adapter, 1000 µF capacitor, servo stall current | Polarity, short, inrush, stalled servos | Minor | Hardware reference checks; STALL fault removes signals after 1.5 s | Outside software scope |
| H9 | Wrong attitude from IMU mounting | Mis-mounted breakout | Major (rig moves to the wrong angle) | Calibration refuses > 15° offset and motion | **Medium** until a known-angle check (A5) |

## 3. FMEA

Detection columns name the mechanism and how it was verified: **N** = native C++ test, **J** = JS test, **B** = browser run against the rig stand-in, **I** = inspection only, **—** = none.

| Item / function | Failure mode | System effect | Detection | Mitigation | Verified | Action |
| --- | --- | --- | --- | --- | --- | --- |
| MPU6050 link | I²C disconnect / NACK / stuck bus | SENSOR_FAULT → servos OFF at once; after five failed reads in a row: IMU fault latched, `servoOff()`, 16-clock bus recovery, re-init at 100 kHz; LED off | Transfer check (50 ms timeout), WHO_AM_I | Re-init at most every 100 ms; latch held until the switch opens | N (drive latch), I (bus recovery) | Bench B8 |
| MPU6050 data | In-range bias, drift or stuck axis | Rig settles at a wrong angle | **—** | Calibration-time checks only | — | A4 |
| Accelerometer | Sustained acceleration | Attitude error | Norm check | Gyro-only ≤ 250 ms, then invalid → OFF | N | — |
| Switch sense GPIO4 | Wire break | Reads open → OFF (fail-safe) | Pull-up | — | N | — |
| Switch sense GPIO4 | Short to GND | Software sees "closed" | **—** | SW1A still cuts the servo rail | I | A3 |
| SW1A | Welded contact | Rail powered while "off" | **—** | Software still needs a sensed open edge to arm | I | A3 |
| Servo pins | Undriven before `setup()` | Possible twitch or spin at power-up | **—** | Driven LOW at the start of `setup()`; switch open at power-up keeps the rail off | I | A2: 10 kΩ pull-downs |
| Servo | Keeps turning without a signal | Stop and hold do not stop it | **—** | — | — | **H2: bench step B13** |
| Servo | Stop point drifts after calibration | Creep while HOLDING | Re-correction at 4° error; STALL | Recalibrate | N | Bench drift check |
| Servo | Blocked shaft | No motion with saturated pulse | STALL after 1.5 s | Signals off, fault latched | N | — |
| Servos | Fighting through the shaft | Heat, gear wear | — | Left servo is the only closed-loop (PI) master; the right one runs on feed-forward alone (0.8.2) | N | Bench B16 |
| Servo calibration | Model moves > 10° | — | TRAVEL | Signals off, fault latched | N | — |
| Servo calibration | No still pulse within ±120 µs / no edge | — | NO_STOP / NO_ROTATION | Fault, nothing saved | N | — |
| Servo calibration | One servo cannot back-drive the other | Combined run impossible | NO_ROTATION | Left-only / right-only runs with the other horn off (0.8.1); the rig stays OFF until both are known | N, J, B | Bench B15 |
| Servo calibration | Horn left off after a one-servo run | One servo drives the model alone, at half the torque | STALL on a heavy model; otherwise unnoticed | The dashboard says to refit both horns after the second run; pair speed (both horns on) checks it | — | Bench B15 |
| Servo calibration | Wrong axis or direction | — | AXIS | Fault, nothing saved | N | — |
| Servo calibration | Switch opened or IMU lost mid-run | — | INTERRUPTED | Nothing saved | N | — |
| Drive | Pitch beyond 40° (32° before 1 Dec 2026) | — | LIMIT | Latched until X with \|pitch\| ≤ 30°, or the switch opens | N | End stops |
| Drive | Target older than 500 ms | Dashboard gone | READY, signals off | — | N, J | — |
| NVS | Corrupt servo or IMU calibration | Not loaded | Version + CRC32 + plausibility | OFF until recalibrated | N | — |
| Firmware | Hang | Task watchdog resets after 3 s; pins LOW from `setup()` | WDT, flag 2048 | Re-arm needed if the switch was closed through the reset | Compiled only | Bench-verify |
| Supply | Brownout (servo inrush) | Reset | Reset reason | As above | Compiled only | Bench test with both servos stalled |
| Serial RX | Malformed, overlong, retired verb | Rejected | `E,…` | Strict parser, 9-field bound | N, J | — |
| Host | Tab crash, unplug, sleep | Targets stop → READY within 500 ms | Target freshness | — | N, J | — |
| Host | Stop pressed, then the engine keeps flying | Without a hold, the next target would restart motion | — | Host-side hold until Resume | J, B | — |
| Dashboard | 0.7 firmware connected | Identity refused | Version check | Reflash | J | — |
| Dashboard | Rig rebooted | Boot ID change clears state; engine parks | Boot ID | — | J | — |
| Dashboard | Rig stand-in (`?rig=sim`) mistaken for hardware | — | Warning toast; only via the URL flag | — | B | — |

## 4. Reliability mechanisms

| Mechanism | Status |
| --- | --- |
| Watchdog | ESP-IDF task watchdog, 3 s, panic reset. Reset cause reported (flag 2048). Not bench-measured. |
| Startup | Pins LOW first; IMU identity; NVS version/CRC/range for IMU and servo calibration; watchdog registration. Not armed until the switch is seen open. |
| Sensor validity | Transfer, saturation, finite, norm, rate and age checks; calibration motion, variance and offset checks |
| Redundancy | **None.** Single IMU, no rail sense, no shaft encoder |
| Safe state | No servo signal. Entered on: switch open, IMU not ACTIVE, not armed, not calibrated, stale target, fault, X, reset |
| Timeouts | Rig: target 500 ms; move 20 s; stall 1.5 s; calibration 90 s; host link 1.5 s (diagnostic). Dashboard: rig stale 1 s; acknowledgement 1.8 s. |
| Fault logging | 256-entry RAM log; event rows on every IMU state, drive state, fault, calibration step and health change |
| Restart | Fresh boot ID; servos off; re-arm needed if the switch is closed |

## 5. Requirements traceability

| Requirement | Implementation | Verification | Status |
| --- | --- | --- | --- |
| R1 Flight physics integral, not user-toggleable | The browser engine runs the same physics in Demo and Connected. In Connected it flies on the measured pitch, and the envelope monitor cannot be switched off. Since 0.8 the firmware has no flight model. | J: hardware-in-the-loop tests, envelope tests | Verified in software |
| R2 Device independent of the computer | Interlocks and the stop path need no host; losing the host stops the servos | N: no-host run (no motion) | Software verified; power depends on the laptop (A1) |
| R3 Physical switch governs activation | Open → off immediately; arming needs an open edge; servo calibration needs it closed, IMU calibration needs it open | N: interlock suites | Verified in software; contact untested |
| R4 Dashboard not a single point of failure | Stale targets stop the rig; the dashboard can only propose a bounded target | N, J | Verified in software |
| R5 Advisory distinct from control authority | Envelope flags and advisory labels never reach the rig. The engine's pitch command does, bounded by the firmware limits. | J: static single-source test, HIL tests. I | **Changed in 0.8: the engine has bounded authority over the model's pitch.** |

## 6. Gates (from 0.7.0) and their status

| # | Gate | Status |
| --- | --- | --- |
| 1 | A1 independent controller power | **Open** |
| 2 | A2 servo lines measured through power-up and reset; pull-downs fitted | **Open** |
| 3 | A3 rail-voltage sense; SW1A confirmed under load | **Open** |
| 4 | A5 IMU axes and signs on a known-angle jig | **Open** |
| 5 | Constrained fixture with end stops, no hands in the path | **Open** |
| 6 | FMEA exercised on the real board | **Open** |
| 7 | Written interlock design: open-to-closed edge after boot, valid IMU, current host command, rate and travel limits, inhibit on switch open | **Implemented in firmware** (§1, [PROTOCOL.md](PROTOCOL.md#drive-states-and-interlocks)) and tested natively. Independent review **open**. |
| 8 | Independent safety review | **Open** |

Actuation code exists because the owner directed it for this tabletop model. Gates 1–6 and 8 have not been closed. Treat every powered run as a first bench test until they are.

### Minimum conditions for the first powered run

1. Do Phase B steps B1–B12 with servo power disconnected, then B13–B18 ([bench sheet](bench/PHASE_B_BENCH_SHEET.pdf)).
2. **B13 first:** with a single servo and no horn, confirm it stops when the signal is removed (H2). Do not continue if it does not.
3. Fit mechanical stops at about ±35° and keep hands outside the swept volume.
4. Keep the switch within reach, and start every session with it open.
5. Start at 5–10 °/s (`G`) before using the 15 °/s default.

## 7. Applicability of aviation assurance standards

| Standard | Applicability | Practices adopted (no compliance claimed) |
| --- | --- | --- |
| RTCA DO-178C | Not applicable: no airborne installation or certification basis | Requirements-based tests; traceability (§5); reproducible builds with source hashes; regression suite |
| SAE ARP4754A / 4754B | Not applicable | Explicit authority boundary; documented assumptions |
| SAE ARP4761 / 4761A | Not applicable | Informal hazard list (§2) and FMEA (§3) |

Gaps that would matter under any of these standards:

- no independent verification
- no structural coverage measurement
- no configuration management
- no qualified tools
- **no hardware-in-the-loop evidence on real hardware**

## 8. Outstanding risks

1. **H2 (High until measured):** servo behaviour without a signal.
2. **A1 (Medium):** controller power depends on the laptop.
3. **A2 (Medium):** pin state before `setup()`.
4. **A3 (Medium):** no rail sense; switch faults are invisible.
5. **A4 (Medium):** single IMU.
6. **A5 (Medium):** IMU axes unverified on the rig.
7. **A6 (Low):** whether one MG90S can back-drive the other through the dowel. If it cannot, the combined calibration fails safe with NO_ROTATION. Since 0.8.1 the left-only and right-only modes calibrate each servo with the other horn off. The remaining risk is forgetting to refit a horn: pair speed and bench B15 check it.
8. **Generic limits (Low–Medium):** speed, altitude and load-factor cautions come from a virtual model.
