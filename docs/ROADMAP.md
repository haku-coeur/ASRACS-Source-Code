# Remaining development roadmap

Status as of release 0.8.0, 18 November 2026. Each phase has exit criteria; do not start a later phase on the strength of software tests alone.

> **0.8.0 changed the order.** At the owner's direction, Phase E's servo positioning was implemented before Phases B–D, using MG90S 360 continuous servos with the browser engine driving the rig. The code exists and is tested natively and in simulation. **The hardware phases below still have to be done**, and B13–B18 must pass before the servos are relied on.

## Phase A: close software gaps (no hardware needed) — done in 0.7.1

| Item | Exit criterion | Result |
| --- | --- | --- |
| IMU retry back-off (plan P4) | ≤ 1 init attempt per 100 ms during a disconnected-IMU run | **Met.** 11 attempts per simulated second (native test) |
| Presentation module split (P8) | System-mode and advisory rules out of `app.js`; tests cover every System mode | **Met** for System mode, advisory pill and envelope view. Energy/power display derivations remain in `app.js` |
| Single-source profile constants (P7) | Changing one value in `simulation/profile.js` changes both models; parity still passes | **Met** in 0.7.1. Superseded in 0.8.0: the firmware model was removed, so there is only one copy |
| Port ASCS trials to `PhysicsDevice`, retire the legacy kinematic model (P9) | `simulation/device.js` has no flight model | **Met.** Trials rewritten as physics scenarios; protocol tests run on the physics simulator |
| CSP header (P10) | Dashboard and Flight Analysis load with no CSP violations | **Met** in the in-app browser: scene, import map and Flight Analysis load with no console errors |
| Envelope live region | Newly raised envelope chips announced once | **Met in logic** (unit-tested); not yet checked with a screen reader |

Added during Phase A: the advisory sequence is shared between firmware and JS, and the Demo now follows the device's RECOVERY → CLIMB / LANDING sequence.

## Phase B: bench verification of the existing build

Use the printable [Phase B bench sheet](bench/PHASE_B_BENCH_SHEET.pdf) (source: [HTML](bench/PHASE_B_BENCH_SHEET.html)). Steps B1–B12 cover the items below with servo power disconnected. Steps B13–B18 cover the 0.8 servo rig: stop without signal, arming, calibration, positioning, interlock stops and the end-stop trip. Follow [hardware/HARDWARE_REFERENCE.md](hardware/HARDWARE_REFERENCE.md). Record results in `docs/TESTING.md` under "Hardware".

| Item | Exit criterion |
| --- | --- |
| Board identity and upload settings | Purchased board confirmed against `esp32:esp32:esp32`; flash settings recorded |
| IMU axes and signs (A5) | Known-angle jig at ±5/±10/±20° pitch and roll: error < 1° after calibration |
| Switch | Debounce margin measured; open-to-KILLED latency < 20 ms; D4 short-to-ground behaviour recorded |
| D2 LED | Presence, polarity and every pattern observed |
| Watchdog and brownout | Forced stall resets within 3–4 s; flag 2048 reported; monitoring resumes |
| Servo pins at power-up (A2) | Scope trace of D27/D13 through reset and boot |
| Serial | 20 Hz telemetry for 1 h with no unexplained drops; unplug/replug recovery |
| MG90S 360 servos (0.8) | B13: each stops within 0.5 s of losing its signal. B15: calibration succeeds 3 times in a row, stop points within 8 µs. B16: settles within 1.5° of ±10/±20° targets, peak rate ≤ the speed setting. B17: every stop path removes the signals |

## Phase C: hardware revisions

| Item | Exit criterion |
| --- | --- |
| Controller supply from J1 (P1, A1) | Plan sheet updated and net check passing; runs from J1 alone for 1 h; no USB back-feed measured |
| Rail-voltage sense (P2, A3) | Firmware reports rail on/off within 20 ms of SW1A; welded-contact case detectable |
| Signal pull-downs (P3) | No pulse on D27/D13 during power-up or reset |
| Second IMU (P6, optional) | Disagreement > 2° flagged within 100 ms in fault-injection tests |

## Phase D: hardware-in-the-loop evidence

- Run the full FMEA in the [safety assessment](SAFETY_ASSESSMENT.md) §3 on the real board, including multiple simultaneous faults. Record the results line by line.
- Repeat each envelope scenario of the [scenario matrix](SCENARIO_MATRIX.md) with the rig moved by hand on the jig. Confirm the flags match the Demo prediction for the same attitude history.
- Measure timing: loop jitter, I²C transfer time, and TX budget at 20 Hz.

## Phase E: actuation

The original plan was to close every gate in safety assessment §6 first. 0.8.0 implemented the following early, at the owner's direction:

1. **Interlock design (P11):** implemented in `servo_drive.*` and documented in [PROTOCOL.md](PROTOCOL.md#drive-states-and-interlocks). Independent review is still open.
2. **Servo outputs:** limited to ±30° (trip at 33°), 5–30 °/s (default 15) and a 500 ms command timeout. End stops on the fixture are still to be fitted.
3. **Command source:** the pitch command comes from the browser engine's attitude dynamics, which the operator flies with the sidestick. The engine's protection control law can shape that command. Envelope flags never command the rig directly.
4. **Remaining:** HIL on the real fixture (Phase D) before relying on any of it.

Closed-loop automatic recovery remains out of scope for an educational rig unless a separate safety case is written for it.

## Out of scope (by design)

Air-data sensors, GNSS, heading, a real-aircraft performance model, and any claim of airworthiness or certification. The MQ-9 shape is an appearance model only.
