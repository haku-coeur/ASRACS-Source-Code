# Installation and operation

## Dashboard setup

1. Extract the complete project into a writable folder. Keep `dashboard` and `simulation` in the same parent folder.
2. Install a current Node.js runtime supporting ES modules and the built-in test runner. This project has no dashboard package dependencies to download.
3. Open PowerShell in the project root and run `npm start`.
4. Open the printed loopback URL in Chrome or Edge. A localhost origin permits Web Serial. Other browsers can use simulation if they support the app's standard browser APIs.
5. Use **Demo** for the browser flight engine alone. Select **Connected** and **Connect ESP32** to open a Web Serial port: the same engine then flies with the rig's measured pitch, and the model on its dowel follows the engine's pitch. The physical switch indicator is read-only.

### Reading the sidebar

| Element | Meaning |
| --- | --- |
| **System** | Source and operating mode: Disconnected, Initializing, Telemetry stale, Standby (Demo parked or switch open), Calibrating (IMU or servo step), Setup required, Servos stopped, Fault / Servo fault, Degraded (with the reason) or Active |
| State pill | Flight advisory from the engine: Standby, Normal, Warning, Stall, Recovery, Climb, Landing. The same rules apply in both modes |
| **Flight envelope** | One chip per hazard: STALL, OVERSPEED, LOAD +, LOAD −, HIGH AOA, LOW SPEED, PITCH, BANK. Red chips are limits, amber chips are cautions. "Not evaluated" while the flight is paused |

**Protection** switches the engine's simulated AoA-limiting control law in both modes. Turning it off lets the aircraft stall; envelope warnings stay on. In Connected mode the control law shapes the pitch command, so the model follows it.

The aircraft view uses the plan's MQ-9 geometry with ASCS camera interaction. Drag to orbit, choose Side/¾/Front/Chase, or double-click the scene to reset the view. Scenery and propeller motion are decorative. Invalid or stale attitude ghosts the model. WebGL is required for the 3D view; telemetry remains usable without it.

The airspeed panel combines its gauge and horizontal tape. The throttle and altitude tapes are vertical. All three accept pointer drag, keyboard steps and exact number entry. The stick works in both modes. Drag the dot in the round pad, or hold the arrow keys: down for nose up, up for nose down, left and right to bank. It springs back to centre when released. The line under it says what it is asking for, or why it does nothing. **Settings** holds the starting state, IMU and servo calibration, servo speed, the onboard log and CSV export. **Trend** shows recent telemetry and events. **Record** starts or stops a bounded browser session; Connected recordings add the rig columns.

Use **Retrieve onboard log** in Settings to read the ESP32's 256-record RAM log, and **Export onboard CSV** to save it. Retrieve it before resetting or removing power. **Flight Analysis** (Settings → Open Flight Analysis) replays exported files locally and read-only.

## Firmware prerequisites and build

Install Arduino CLI or Arduino IDE containing Arduino CLI. Install the Espressif board package at version 3.3.12, using Espressif's official package index. Select the generic classic ESP32 target `esp32:esp32:esp32`. This is a build assumption based on the documented WROOM-32 module, and the physical board must be identified before upload. [Espressif Arduino installation](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html)

Open `firmware/ASRACS_ESP32/ASRACS_ESP32.ino` in Arduino IDE. Keep it in the folder named `ASRACS_ESP32`; it is the only project code file needed. No extra library is needed: the servo pulses use the core's own LEDC PWM (an ESP32Servo library left installed from earlier builds is harmless and unused). Select **ESP32 Dev Module** with the pinned Espressif core, then **Verify** and **Upload**. `Wire`, `Preferences` and watchdog support come with the core.

Alternatively run `scripts/build-firmware.ps1`, supplying its tool/data-directory parameters when automatic discovery does not match your installation. It regenerates the complete sketch from `firmware/asracs`, compiles it and retains binaries under `builds/esp32-single/bin` with the log at `builds/esp32-single/logs/build.log`. This command needs Python for generation; opening the already generated sketch in Arduino IDE does not. `python scripts/generate-single-sketch.py --check` verifies freshness without changing files. Use `scripts/build-firmware.ps1 -Modular` for the original modules, with output under `builds/esp32`.

The application `.bin` alone does not include the bootloader or partition table. The build also supplies those files and a merged image. For the normal Arduino IDE workflow, let the IDE compile and handle the upload layout after the actual board has been identified.

This project was compiled without uploading to a physical board. Before a later upload, verify board identity, flash layout and power/interlock wiring, constrain the mechanism (end stops, hands clear) and follow the hardware reference. From 0.8 the firmware drives the servos. A firmware binary's successful build does not establish physical compatibility of an unidentified board.

## Running the servo rig

Firmware 0.8.1 speaks rig protocol v4. The dashboard refuses 0.8.0 (protocol v3) and 0.7 (protocol v2) firmware; upload the current sketch first.

> **Read first.** The servos move the model in this release. Nothing has been run on hardware yet. Before the first powered run, do the bench sheet ([`docs/bench/PHASE_B_BENCH_SHEET.pdf`](bench/PHASE_B_BENCH_SHEET.pdf)) and meet the conditions in [the safety assessment](SAFETY_ASSESSMENT.md#minimum-conditions-for-the-first-powered-run). Above all, fit the horns close to level, so the first pulse doesn't swing the model.

The status LED (GPIO2) shows the rig's state without a computer:

| Pattern | State |
| --- | --- |
| On | Armed: switch closed, IMU working, no fault (also while calibrating the servos) |
| Off | Killed (switch open), IMU fault, or a latched servo fault |

LED presence and polarity depend on the purchased board and are unverified.

### First connection and IMU calibration (switch open)

1. Verify the hardware reference's wiring and power with the actual board. Fit end stops at about ±35°.
2. **Start with the switch open.** Power the board, open the dashboard, select **Connected**, then **Connect ESP32**, and pick the port. Close Arduino Serial Monitor first.
3. Wait for the identity and the System panel. With the switch open it reads **Standby**.
4. Hold the model still and level. Press **Calibrate IMU** in the toolbar (or in **Settings → Rig**). It is only accepted with the switch open, so the servos have no power. Wait for "IMU calibration complete".
5. Check the pitch sign: nose up must read positive. Calibration is refused beyond 15° of mounting offset; remount the breakout rather than calibrating around it.

### Servo calibration (switch closed)

6. Keep hands clear, then **close the switch**. System reads **Setup required: Calibrate the servos in Settings**. If the switch was already closed at power-up, open it once.
7. The model must be within ±18° of level. For the most accurate result, calibrate one servo at a time. **Open the switch before touching a horn each time.**
   1. Take the **right** horn off the dowel. Close the switch, pick **Left servo only**, and press **Calibrate left**. The model moves about 6° up, then down, then back. Status reads "Left done · right needed".
   2. Refit the right horn and take the **left** horn off. Pick **Right servo only** and press **Calibrate right**. Status reads "Calibrated".
   3. Refit both horns, pick **Pair check**, and press **Check pair**. It confirms that both servos put the model at the same angle.

   **Both servos (horns on)** does it in one run, but it's only exact for a well-matched pair.
8. Settings then shows, per servo, the **level pulse** (µs that holds the model level) and **pulse per degree**. The values are kept across power cycles. On a fault, open the switch and fix the cause:
   - **NO_STOP** (level pulse outside 1000–2000 µs): refit the horn one spline tooth closer to level.
   - **TRAVEL:** the model swung more than 12°, usually because a horn is far off-centre.
   - **NO_ROTATION:** the horn is off, or there is no servo power.
   - **AXIS / pair check failed:** a horn slipped, or the IMU is not on the pitch axis.

### Flying

9. With the servos calibrated and the switch closed, System reads **Active: Rig follows the flight at up to 15°/s**. The engine flies: trim pitch is commanded, and the model moves there.
10. Fly with the sidestick and throttle exactly as in Demo. Only the pitch readout is measured ("Pitch · IMU"); bank, speed, altitude and the rest are virtual. The model lags the command by its servo speed, and the AoA uses the measured pitch.
11. **Ramp speed** (Settings) sets how fast the servos turn, 1–60 °/s, 15 at every boot. The SG90 itself always moves at full speed; the rig steps the commanded angle at this rate. Use 5–10 for the first runs.
12. To stop, use any of these:
    - **open the switch**: cuts servo power and parks the flight
    - **Escape** or **Stop servos**: signals off, flight paused until **Resume servos**
    - close the tab or unplug: the rig stops 500 ms after the last target

The rig never moves the servos by itself after a restart while the switch is closed: it must be opened once to re-arm.

## Native firmware tests

Use Zig 0.14.1 or a compatible C++17 compiler. For the project-local Zig layout used here, install the pinned Python distribution with `python -m pip install --target .tools/python ziglang==0.14.1`, then run `scripts/test-firmware.ps1`. It builds and runs the core suites and the servo controller suites (`firmware/tests/servo_test.cpp`) against a simulated rig.

The generic aircraft profile and envelope limits live only in `simulation/profile.js`; since 0.8 the firmware has no copy. Run `npm test` for the JavaScript protocol, engine, Connected-mode and dashboard tests. The generated-sketch freshness test needs `python` on PATH. Normal dashboard operation needs only Node.js.

## Configuration and persistence

The flight's starting state, throttle and protection belong to the browser engine. The rig stores two versioned, CRC-checked records in NVS: the IMU calibration and the servo calibration. An invalid record leaves that calibration unavailable, and the dashboard asks for it again. Servo speed is volatile and returns to 15 °/s at boot. Switching between Demo and Connected restarts the engine and clears pending commands. The permitted ranges are in `PROTOCOL.md`.

## Rebuilding the aircraft asset

Run `python -B scripts/export-mq9.py` to regenerate `dashboard/js/mq9-geometry.js` from the included plan sources. This is a development-only step; the generated module is bundled for normal use. Its metadata records source SHA-256 digests, axis conversion, shaft origin and model span. The rendering dependency provenance and MIT license are under `dashboard/vendor/`.
