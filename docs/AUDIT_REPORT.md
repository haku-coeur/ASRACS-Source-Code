# ASRACS project audit report

Audit of release 0.6.2, carried out 12 November 2026 before the 0.7.0 changes. Each finding records whether 0.7.0 fixed it or left it open. A source snapshot of the audited baseline is in `baseline/ASRACS-0.6.2-baseline.tar.gz`.

> **0.8.0 note.** Findings about the firmware flight model, envelope and `T`/`M` frames refer to code removed in 0.8.0: the model now runs only in the browser, and the rig speaks protocol v3. Findings about the IMU, switch, power, pins and dashboard still apply. The servo controller added in 0.8.0 has not been through this audit; its hazards are in the [safety assessment](SAFETY_ASSESSMENT.md).

## Scope and method

Inspected:

- **Firmware**: `firmware/asracs/`, 1,252 lines across 18 C++ files, plus the generated single-file sketch.
- **Simulator and dashboard**: about 5,600 lines of JavaScript (excluding the generated MQ-9 mesh), plus HTML and CSS.
- **Tooling**: protocol and tests, build/test scripts, and `plan/` schematic sources (`sheets_schematic.py` net lists for B-E1).
- **Documentation**: the existing docs set.

The ASCS reference folder (`../ASCS`) was assessed component by component in earlier releases ([ASCS_INTEGRATION.md](integration/ASCS_INTEGRATION.md)). This audit relied on that assessment and did not re-audit ASCS.

Method:

1. Read every firmware module, the simulator and the dashboard state logic.
2. Ran the full baseline test set.
3. Traced sensor data end to end.
4. Re-derived each physics equation (see [PHYSICS_VALIDATION.md](PHYSICS_VALIDATION.md)).
5. Compared the pin and net usage with the B-E1 schematic source.
6. Exercised the running dashboard in a browser at desktop and phone widths.

Baseline results before any change:

| Check | Result |
| --- | --- |
| JS tests (`npm test`) | 94 passed, 0 failed |
| Native C++ tests | 5 suites passed |
| Native/JS force-model parity | passed |
| Single-file sketch freshness | current |
| ESP32 toolchain | `arduino-cli` present (core 3.3.12) |

## Stack and dependencies

| Layer | Technology | Dependencies |
| --- | --- | --- |
| Firmware | C++17, Arduino-ESP32 core 3.3.12, target `esp32:esp32:esp32` | Wire, Preferences (NVS), `esp_task_wdt`, `esp_random`, `esp_system`; no third-party libraries |
| Native tests | Same C++ sources compiled for Windows | Zig 0.14.1 `c++` in `.tools/` |
| Dashboard | Buildless HTML/CSS/ES modules, Web Serial (Chrome/Edge) | Vendored Three.js r160 (MIT), no npm packages |
| Simulator | ES modules shared by browser and Node | none |
| Server | Node `http`, bound to 127.0.0.1 | none |
| Plan and build | Python 3 (sketch generator, plan PDFs), PowerShell | PyMuPDF and Chrome for plan PDFs only |

The dependency surface is very small. There is no package manager lock file because there are no packages.

## Architecture and data flow (as found)

```text
MPU6050 (I²C D21/D22) ─► imu.cpp: checked 14-byte read, identity, saturation
Switch sense (D4)     ─► hal.cpp: active-low read
            │
            ▼
core.cpp Monitor::tick (100 Hz)
  switch debounce (open immediate, closed 50 ms)
  sample gate (finite, |a| 0.3–2.5 g, |ω| < 250 °/s, ≤ 100 ms old)
  calibration (200 still samples) ─► NVS (versioned, CRC32)
  complementary filter ─► pitch, roll, rates
  state: KILLED > CALIBRATING > SENSOR_FAULT > ACTIVE
  ACTIVE: flight_physics.cpp point-mass step ─► speed/alt/γ/forces
          advisory: NORMAL/WARNING/RECOVERY/CLIMB/LANDING   ◄── used pitch − configured γ (F1)
            │
            ├─► T telemetry 20 Hz, M model 1 Hz, R/H log pages (asracs.ino)
            ├─► 256-entry RAM log
            └─► D27/D13 held LOW every tick (actuators inhibited)
Host (USB) ─► protocol.cpp bounded parser ─► Q/P/C/V/U/L commands
            ─► V/U could set protection=0, demoting stall RECOVERY to WARNING (F3)
Dashboard ─► device-client.js (ack/reconcile/stale) ─► app.js render
Demo      ─► physics-device.js (browser model with its own attitude dynamics)
```

The controller never waits on the host. Telemetry is skipped and counted when the TX buffer is full. Parsing is capped at 32 bytes per loop, and a 3 s task watchdog bounds stalls. That separation is sound: unplugging the dashboard cannot stall acquisition, and link loss is diagnostic only.

## Findings

Severity: **High** affects hazard detection or control authority; **Medium** affects correctness, observability or maintainability with safety relevance; **Low** is quality or robustness.

| ID | Severity | Finding | Evidence | 0.7.0 status |
| --- | --- | --- | --- | --- |
| F1 | High | Physics not integrated into hazard logic. Firmware WARNING/RECOVERY used *IMU pitch − configured γ*, a dashboard-typed constant, while the onboard model integrated its own flight path. | `core.cpp` `aoa()` and recovery block | **Fixed.** Advisory now driven by the model's envelope flags |
| F2 | High | AoA ignored bank (α = θ − γ at all bank angles), understating AoA by ~1/cos φ in turns. Stall warnings came late in exactly the accelerated-stall case. | `flight_physics.cpp`, `flight-physics.js` | **Fixed.** Zero-sideslip relation, verified by independent DCM test |
| F3 | High | A host could disable onboard protection advisories (`V…,0` / `U` mask 32) from the dashboard toolbar. | `protocol.cpp`, `app.js` prot-off handler | **Fixed.** Firmware refuses `protection=0`; toggle is Demo-only |
| F4 | Medium | Envelope coverage was AoA only: no speed, load-factor or unusual-attitude monitoring. | `core.cpp` | **Fixed.** Eight-bit envelope monitor (C++ and JS) |
| F5 | Medium | Gyro body rates integrated as Euler-angle rates; banked yaw rate produced pitch drift (2.45° steady error in a 30°/10 °/s turn). | `core.cpp` filter | **Fixed.** Euler kinematics |
| F6 | Medium | B-E1 assigns D2 as an on-board "ARMED LED", but firmware never drove it. With the dashboard closed there was no local state indication. | `sheets_schematic.py` pin table vs `hal.cpp` | **Fixed** (pattern per state). LED presence and polarity on the purchased board unverified |
| F7 | Medium | No restart diagnostics. A watchdog/brownout reset or a switch already closed at power-up was invisible. | `asracs.ino` | **Fixed.** Diagnostic bits 2048 and 1024 |
| F8 | Medium | Dashboard showed a green **NORMAL** pill while parked/killed, when nothing was being monitored. | `app.js` `flightPresentation` | **Fixed.** Neutral **Standby** |
| F9 | Medium | No single system-mode indicator. Disconnected, initializing, stale, standby, degraded and fault were spread across several labels. | `index.html`, `app.js` | **Fixed.** System panel with explicit modes and reasons |
| F10 | Medium | Demo `T.aoa` disagreed with Demo diagnostics after F2. Caught by regression tests during the fix. | `physics-device.js` | **Fixed** |
| F11 | Low | Recorder would have dropped load factor for connected rows once it moved into `T`. Caught by tests. | `logger.js` | **Fixed** |
| F12 | Low | Calibration accepted ±45° mounting offsets although the correction is small-angle subtraction. | `core.cpp` `loadCalibration` | **Fixed.** ±15° |
| F13 | High | **Standalone power absent in the drawn hardware.** B-E1 powers the ESP32 only from laptop USB (VIN open); J1 feeds only the switched servo rail. Unplugging the computer removes controller power, so the "independent of the computer" requirement cannot be met as drawn. | [HARDWARE_REFERENCE.md](hardware/HARDWARE_REFERENCE.md) | **Open.** Needs a reviewed controller supply from J1 with USB back-feed isolation |
| F14 | Medium | Kill sense is a single contact to ground. A short on D4 reads as "enabled". There is no measurement of the switched 5 V rail, so software cannot confirm that power interruption actually happened. | B-E1, `hal.cpp` | **Open.** Recommend rail-voltage divider to an ADC pin |
| F15 | Medium | Single IMU. A plausible in-range fault (bias step, stuck axis inside limits) cannot be detected. | design | **Open.** Documented limitation |
| F16 | Low | On I²C failure `readImu()` retries `initImu()` every 10 ms tick. With 3 ms timeouts this can spend ~6 ms of each 10 ms period. | `imu.cpp` | **Fixed in 0.7.1.** At most one re-init per 100 ms |
| F17 | Medium | Serial protocol has no CRC or authentication. Acceptable for a local USB bench link, not for any remote link. | `PROTOCOL.md` | **Open** (documented) |
| F18 | Low | Dashboard server sends `nosniff` and binds loopback, with path-traversal checks, but no Content-Security-Policy. | `serve.mjs` | **Fixed in 0.7.1.** Hash-based CSP, no unsafe-inline/eval |
| F19 | Low | Two simulator models coexist: the legacy kinematic `SimulationDevice` (kept for ASCS historical trial tests) and `PhysicsDevice`. | `simulation/` | **Fixed in 0.7.1.** Legacy model retired; trials run on physics |
| F20 | Low | `app.js` (900 lines) mixes transport orchestration, state presentation and DOM wiring. | `dashboard/js/app.js` | **Partly fixed in 0.7.1.** System/advisory/envelope rules in tested `presentation.js` |
| F21 | Low | Post-stall aerodynamics are illustrative. AoA grows without bound after a stall because attitude is prescribed. | browser run, 67° within ~10 s | **Open.** Documented (L4 in validation report) |

### Schematic conformance (B-E1)

| Net | Schematic | Firmware | Result |
| --- | --- | --- | --- |
| SDA / SCL | D21 / D22 → GY-521 | `PIN_IMU_SDA=21`, `PIN_IMU_SCL=22`, 100 kHz | Match |
| KILL_SENSE | D4 → SW1B → GND, open = killed | `INPUT_PULLUP`, HIGH = killed, immediate | Match |
| SERVO_L / SERVO_R | D27 / D13 → J2/J3 signal | Driven LOW every tick; no PWM | Match (inhibited by design) |
| ARMED LED | D2 on-board | Not driven (0.6.2); status pattern (0.7.0) | Fixed |
| VIN | Unconnected | n/a | Matches drawing; see F13 |
| SW1A | J1+ → switched 5 V servo rail | No sense input | See F14 |

### Can the software run reliably on the intended hardware?

As software, yes, for monitoring:

- The 0.7.0 sketch compiles for the generic ESP32 target: 349,164 bytes of flash (26%) and 40,396 bytes of globals (12%).
- The 100 Hz loop holds no blocking calls apart from bounded I²C transfers.
- No heap allocation happens in the loop.

What is unverified because no hardware was available:

- I²C timing and error rates on the real breakout
- switch contact behaviour and debounce margin
- LED presence and polarity on the purchased board
- watchdog reset timing
- the real USB CDC buffer behaviour
- IMU axis signs on the assembled rig

Standalone operation without the computer is blocked by F13 regardless of software.

### Missing components for a complete system

1. Controller power path independent of the laptop: a regulated supply from J1, with USB back-feed protection reviewed against the board's schematic.
2. Switched-rail voltage sensing, so software can confirm SW1A state (F14).
3. A known-angle calibration jig to verify IMU axes, signs and the ±15° mounting tolerance.
4. A servo output driver and its interlock design, deliberately absent. It must not be added before the steps in the [roadmap](ROADMAP.md).
5. Air-data sensors, which do not exist by design. Speed, altitude and therefore most envelope flags remain virtual.

## Code-quality review summary

Strengths to keep:

- Portable firmware core with no Arduino dependencies, which makes host testing possible.
- Fixed-size buffers, a bounded parser with strict decimal parsing, and explicit validity gating on every derived value.
- Boot IDs and sequence numbers for session integrity.
- Acknowledged, reconciled configuration writes; the host never pushes defaults.
- Generated single-file sketch with source hashes.
- No third-party runtime dependencies.

Weaknesses remaining: F15, F17 and F21 above, and the remainder of F20. Since 0.7.1 the profile and envelope constants come from one source (`simulation/profile.js`), with `profile.h` generated from it.

## UI/UX review summary

The cockpit is a deliberate direct adaptation of the supplied ASCS dashboard, at the user's request recorded in [DESIGN.md](../DESIGN.md). This audit therefore did not replace the visual design for aesthetic reasons.

Problems found and fixed:

- the green NORMAL pill shown in standby (F8)
- no system-mode indicator (F9)
- no envelope annunciation (F4)
- a Connected-mode "Protection Off" control that disabled onboard advisories (F3)

New elements use the existing colour tokens. Every state colour comes with a text label, motion is reduced when the user prefers it, and at 375 px wide the chips fit with no horizontal scroll.

Remaining UI observations:

- At 800 × 600 the sidebar becomes dense and scrolls.
- Envelope chip changes reach screen readers through the event log and toast; the chip list itself is not a live region.

## Recommended next steps

See the [architecture improvement plan](IMPROVEMENT_PLAN.md) and [roadmap](ROADMAP.md). In priority order:

1. Resolve F13 (controller power).
2. Bench-verify the items listed as unverified above.
3. Add rail-voltage sensing (F14).
4. Add IMU retry back-off (F16).
5. Start the hazard log and FMEA actions in the [safety assessment](SAFETY_ASSESSMENT.md).
