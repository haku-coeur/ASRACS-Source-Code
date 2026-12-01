# ASRACS

ESP32 servo-rig firmware, a local cockpit dashboard based directly on the supplied ASCS interface, and a browser flight engine for the servo-only ASRACS tabletop rig. The interactive MQ-9 model comes from the final ASRACS plan. Two SG90 180° positional servos set the model's pitch, and the MPU6050 measures it. The ESP32 owns the switch, the arming rule, both calibrations and every servo interlock.

> **0.8.0: the servos move.** At the owner's direction the servo outputs are live under firmware interlocks. Nothing has been run on hardware yet. Read [the safety assessment](docs/SAFETY_ASSESSMENT.md) and do the [bench sheet](docs/bench/PHASE_B_BENCH_SHEET.pdf) before powering the servos.

The project follows the final servo-only ASRACS plan and the ASCS cockpit interface.

## Start the dashboard

Install Node.js, open a terminal in this folder and run `npm start`. Open the printed local address in Chrome or Edge. The dashboard uses local assets and needs no cloud account. **Demo** runs the software rig; **Connected** selects an ESP32 through Web Serial. The physical switch is read from firmware and cannot be set from the browser.

**Demo and Connected run the same flight engine**, with the same sidestick, throttle, tapes, physics, envelope and advisories. In Demo, **Arm** starts it and **Park** or Escape parks it. In Connected, the model on its dowel acts out the flight. The engine's pitch command goes to the ESP32, which ramps the two servos toward it at 15 °/s (adjustable 1–60). The MPU6050's measured pitch, shown as "Pitch · IMU", is the only measured value, and it drives the engine's AoA, flight path and envelope. Bank, speed, altitude and everything else are virtual. The flight runs only while the rig is ready: switch closed and armed, IMU and servos calibrated, no fault. Escape or **Stop servos** holds the rig still until **Resume servos**. Heading, GPS, slip and supply voltage are unavailable.

Drag the aircraft view to orbit, use Side/¾/Front/Chase for camera presets, and double-click to reset the view. The ASCS toolbar, tapes, AoA sidebar and bottom trend/events sheet form the cockpit. ASCS sky, terrain, clouds and lighting surround the plan-derived MQ-9. Three.js is bundled locally; telemetry instruments remain available if WebGL fails.

The airspeed panel combines a gauge and a horizontal graduated tape. Altitude and throttle use the same tape controls vertically. Drag a tape, use the arrow keys, or select the readout for exact entry. The stick sits below throttle in both modes: drag the dot in the round pad (down for nose up) or hold the arrow keys. It springs back when released, and the line under it says what it is asking for. The toolbar's **Calibrate** button does the calibration the rig needs next: the IMU with the switch open, the servos with it closed. **Settings** provides the starting conditions, IMU calibration, servo calibration (both servos, or one at a time when one cannot turn the other), servo speed, Stop/Resume servos, refresh and Demo fault controls. **Record** captures a browser session for CSV export. **Trend** shows recent telemetry and events. **Sound** controls browser alerts in either mode. See [ASCS dashboard reuse](dashboard/ASCS_REUSE.md).

The flight model is part of the core logic in both modes. Its envelope monitor (stall warning, stall, low speed, overspeed, load factor, FAA upset attitudes) drives every warning and cannot be switched off; **Protection** only switches the simulated AoA-limiting control law. The sidebar's **System** panel shows the operating mode, including Setup required, Servos stopped and Servo fault on the rig. The state pill shows the advisory, and the **Flight envelope** chips the active hazards. Settings includes starting conditions and **Trim steady flight**. In Connected, **Retrieve onboard log** reads up to 256 retained records from the powered ESP32. **Flight Analysis** (Settings → Open Flight Analysis) replays browser and onboard exports offline, and can import the bundled [NTSB recorder excerpt](builds/validation/atlas-3591-replay.csv). See [the model equations](docs/FLIGHT_PHYSICS.md) and [historical data analysis](docs/FLIGHT_DATA_ANALYSIS.md).

## Build and test

The complete single-file sketch is **[firmware/ASRACS_ESP32/ASRACS_ESP32.ino](firmware/ASRACS_ESP32/ASRACS_ESP32.ino)**. Open it in Arduino IDE with its containing folder named `ASRACS_ESP32`. All ASRACS code is included; only standard Arduino ESP32 core libraries are required. The compiled application and merged binary are in `builds/esp32-single/bin/`.

The Arduino target is generic classic ESP32 `esp32:esp32:esp32`, using Espressif Arduino core 3.3.12. Exact purchased-board identity and flash configuration require bench confirmation. Maintainable modules remain in `firmware/asracs/`; `python scripts/generate-single-sketch.py --check` verifies the single file matches them.

Run `npm test` for protocol, simulation and dashboard checks; development tests also need Python 3 on PATH to verify the generated sketch. Run `scripts/test-firmware.ps1` for native C++ tests and `scripts/build-firmware.ps1` to generate and compile the single-file ESP32 sketch. Add `-Modular` to build the original modular target instead. Each build script accepts local tool paths. The installation guide explains the required tools and the test report records the actual commands and results used for this release.

## Project guide

| Path | Contents |
|---|---|
| `firmware/asracs/` | Portable state/protocol core, servo controller (`servo_drive`), ESP32 HAL, sensor driver, calibration storage and sketch |
| `firmware/ASRACS_ESP32/ASRACS_ESP32.ino` | Complete generated Arduino sketch, ready to Verify in Arduino IDE |
| `dashboard/` | Local cockpit application, serial transport and server |
| `simulation/` | Browser flight engine (both modes) and the rig stand-in used by tests and `?rig=sim` |
| `tests/`, `dashboard/test/`, `firmware/tests/` | Reproducible software checks |
| `plan/` | Original supplied engineering drawings, PDFs and generation sources |
| `hardware/pin-mappings/pins.csv` | Hardware and software allocation with verification status |
| `docs/TECHNICAL_ASSESSMENT.md` | Pre-implementation audit, comparative analysis and plan |
| `docs/ADVANCED_ASSESSMENT.md` | Integrated model assessment and acceptance criteria |
| `docs/AVIATION_INCIDENT_RESEARCH.md` | Official case findings and requirements traceability |
| `docs/SCENARIO_MATRIX.md` | Reproducible software and pending bench tests |
| `docs/integration/ASCS_INTEGRATION.md` | Module-by-module reuse decisions and source defects |
| `docs/PROTOCOL.md` | Rig serial protocol v6: telemetry, servo commands, interlocks, calibration modes |
| `docs/AUDIT_REPORT.md` | 0.7 audit: architecture, data flow, findings and severity |
| `docs/PHYSICS_VALIDATION.md` | Physics research, validation matrix, envelope limits and model limitations |
| `docs/SAFETY_ASSESSMENT.md` | Hazards, FMEA, authority boundary, gate status and first-run conditions |
| `docs/IMPROVEMENT_PLAN.md` | Architecture changes applied in 0.7 and proposed next changes |
| `docs/ROADMAP.md` | Remaining phases with exit criteria |
| `docs/bench/PHASE_B_BENCH_SHEET.pdf` | Printable hardware bench sheet: B1–B12 unpowered servos, B13–B18 servo checks |
| `docs/hardware/HARDWARE_REFERENCE.md` | Schematic evidence, unresolved electrical/mechanical requirements |
| `docs/INSTALLATION.md` | Setup and operating procedures |
| `docs/TESTING.md` | Tests performed, results and limits |
| `builds/` | Compiled artifacts and validation logs |

## Physical deployment boundary

The rig has a J1 DC jack for its 5 V 2 A adapter. In the supplied B-E1 wiring, it supplies the switched servo rail, while the ESP32 receives power from USB. The intended DC-powered standalone operation needs a reviewed controller branch from that existing jack, including USB power isolation and supply-load checks. Firmware already runs independently of dashboard traffic while powered. See the hardware reference for the exact drawn and proposed paths.

Firmware 0.9.0 uses rig protocol v6 and needs no extra Arduino library; reflash boards that carry an earlier build. No software test establishes the physical switch contact operation, sensor mounting, power reliability, SG90 behaviour, servo travel, shaft loads or hardware watchdog/reset behavior. Follow `docs/hardware/HARDWARE_REFERENCE.md` and the bench sheet before powering the servos. Fit end stops at about ±35°, keep hands clear and start with the switch open. The firmware interlocks are tested only in simulation; the 0.7.0 actuation gates (independent power, pin pull-downs, rail sense, known-angle jig, independent review) are still open.
