# Architecture improvement plan

Release 0.7.0. The plan keeps the existing architecture, because it already separates concerns well:

- a portable firmware core behind a thin ESP32 hardware layer
- a strict versioned serial protocol
- a supervisory dashboard with no authority over the device

The changes fix correctness and authority defects inside that structure. Findings are numbered as in the [audit](AUDIT_REPORT.md) and risks as in the [safety assessment](SAFETY_ASSESSMENT.md).

## 1. Priorities and order applied in 0.7.0

Order follows the brief's priority: safety, then physical correctness, functional reliability, integration, code quality and UI.

| Step | Change | Why first | Files |
| --- | --- | --- | --- |
| 0 | Baseline snapshot and baseline test run | Recoverability before change | `baseline/` |
| 1 | Refuse `protection=0` on the device and remove the Connected toggle | A host could switch off hazard advisories (F3) | `protocol.cpp`, `app.js`, `index.html` |
| 2 | Zero-sideslip AoA in both models | Stall warnings late in turns (F2) | `flight_physics.*`, `flight-physics.js` |
| 3 | Envelope monitor drives the advisory state | Physics was not in the hazard path (F1, F4) | new `envelope.*`, `envelope.js`; `core.cpp`, `physics-device.js` |
| 4 | Euler kinematics in the attitude filter | Banked pitch drift (F5) | `core.cpp` |
| 5 | D2 status LED, reset-cause and boot-switch diagnostics | Local observability without a host (F6, F7) | `hal.*`, `config.h`, `asracs.ino`, `core.cpp` |
| 6 | Protocol v2 with legacy import | Carry envelope and load factor at 20 Hz without breaking old recordings | `protocol.js`, `analysis/log.js`, `logger.js`, `device.js` |
| 7 | System panel, envelope annunciator, Standby state | Mode clarity (F8, F9) | `app.js`, `index.html`, `asracs.css` |
| 8 | Validation, parity and static authority tests | Evidence for every change | `tests/`, `firmware/tests/`, `scripts/native-parity.mjs` |
| 9 | Documentation | Deliverables | `docs/` |

## 2. Component architecture after 0.7.0

```mermaid
flowchart TB
  subgraph ESP32["ESP32 (runs with or without a host)"]
    HAL["hal / imu: pins, switch, MPU6050"] --> MON["core: debounce, gates, calibration, Euler filter"]
    MON --> FP["flight_physics: ISA, forces, zero-sideslip AoA"]
    FP --> ENV["envelope: 8 hazard bits + hysteresis"]
    ENV --> ADV["advisory: NORMAL/WARNING/RECOVERY/CLIMB/LANDING"]
    ADV --> LED["D2 LED pattern"]
    MON --> LOG["RAM log, 256 entries"]
    ENV --> LOG
    ADV --> TX["T 20 Hz / M 1 Hz / R pages"]
    RX["bounded parser: Q P C V U L"] --> MON
    HAL -. "LOW every tick" .-> PINS["D27 / D13 inhibited"]
  end
  TX -- "USB serial v2" --> CLIENT
  CLIENT -- "requests, never authority" --> RX
  subgraph Browser
    CLIENT["device-client: ack, reconcile, stale"] --> UI["System panel / advisory pill / envelope chips"]
    DEMO["PhysicsDevice: same physics + envelope, Demo-only control law"] --> CLIENT
    UI --> REC["Recorder CSV"] --> ANA["Flight Analysis (v1 + v2 import)"]
  end
```

### Communication flows

| Flow | Direction | Rate | Failure behaviour |
| --- | --- | --- | --- |
| `T` telemetry: attitude, model AoA, load factor, envelope bits, advisory | device → host | 20 Hz | Skipped and counted if TX is full; host stale after 1 s |
| `M` model sidecar: forces, path, flags | device → host | 1 Hz | Host hides model values after 2.5 s |
| `P` heartbeat | host → device | 2 Hz | Device link flag after 1.5 s; no behaviour change |
| `V`/`U` virtual conditions | host → device | on demand | Acked by ID; Q reconcile on timeout; `protection=0` refused |
| `C` calibration | host → device | on demand | Only while switch is open |
| `L` log pages | host → device | on demand | Read-only; busy/gap codes |

## 3. Proposed next changes

P4 and P7–P10 were implemented in 0.7.1 (see the [changelog](../CHANGELOG.md)); the rest are proposals. Each lists its interface to the existing code so it can be integrated without restructuring.

| ID | Proposal | Interface / integration | Addresses |
| --- | --- | --- | --- |
| P1 | Controller supply from J1 through a regulator, with the ESP32 USB 5 V isolated (Schottky or the board's own diode, verified on its schematic) | Hardware only. Firmware unchanged | A1, F13 |
| P2 | Switched-rail sense: divider from +5V_SW to an ADC1 pin (for example GPIO34/35, input-only) | `hal::railVolts()`, new diagnostic bit, envelope unchanged. Switch state becomes "commanded open" vs "rail actually off" | A3, F14 |
| P3 | 10 kΩ pull-downs on D27/D13 signal lines | Hardware only | A2 |
| P4 ✔ | IMU retry back-off: after a failed read, retry `initImu()` at most every 100 ms | `imu.cpp` only. Keeps the 10 ms tick budget | F16 |
| P5 | Power-up plausibility check: at boot with the switch open, compare gravity tilt with the stored level offset; flag if they differ by more than a set tolerance | `core.cpp` calibration path. New diagnostic bit | A4 (partial), A5 |
| P6 | Second IMU on the same bus (address 0x69, AD0 high) with cross-comparison | `imu.cpp` returns two samples; `core` votes or flags disagreement | A4 |
| P7 ✔ | Single source for profile and envelope constants | 0.7.1: `simulation/profile.js` → `profile.h`. 0.8.0: the firmware model and header were removed, leaving one copy | Audit "mirrored by hand" |
| P8 ✔ | Split `app.js`: move `systemMode`, `flightPresentation` and `renderEnvelope` into a pure, unit-tested `presentation.js` | No behaviour change | F20 |
| P9 ✔ | Retire the legacy kinematic `SimulationDevice` model after porting the ASCS trial tests to `PhysicsDevice` | `simulation/device.js` keeps framing and faults only | F19 |
| P10 ✔ | Content-Security-Policy header in `serve.mjs` (`default-src 'self'`) | One header; verify Three.js workers still load | F18 |
| P11 ✔ | Actuation interlock module | Implemented in 0.8.0 as `servo_drive.*` at the owner's direction, before the gates closed. Only `servoPulse()` touches the servo pins, fed only by the drive outputs; off by default | Safety §6 |

## 4. Integration strategy

- One change set per proposal, each with its tests in the same change. Run `npm test`, `scripts/test-firmware.ps1` and `scripts/build-firmware.ps1` after every change (`test:parity` was retired with the firmware model in 0.8.0).
- Firmware and dashboard ship as a pair. Any wire change bumps the protocol version, and Flight Analysis keeps importing all earlier versions.
- Hardware changes (P1–P3, P6) are drawn in `plan/source` first so that the plan's net checks cover them, then bench-verified. Firmware support follows the bench results, never the other way round.
- P11 was implemented in 0.8.0 ahead of the gates, at the owner's direction; the gates still have to be closed on hardware ([safety assessment](SAFETY_ASSESSMENT.md) §6).
