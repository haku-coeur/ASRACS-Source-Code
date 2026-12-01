# ASCS source assessment and integration decisions

Assessment date 12 November 2026. The module inventory and defects below describe the supplied ASCS baseline and the initial implementation decision. The **0.3 direct-copy disposition** at the end is the current delivery and supersedes older dashboard workflow decisions. Source paths are relative to the supplied `ASCS` folder unless prefixed with `ASRACS`. ASCS itself remains untouched.

## Baseline and scope

ASCS contains an Arduino Uno desk motion rig, an MPU6050 driver, a simulation of an A350-1000, protection logic, direct servo drivers, and a browser dashboard using Web Serial. Its mechanical arrangement has a tail pivot and two independently raised wing tips. Its speed is a user input. Altitude and vertical speed are simulated. Its yaw is integrated gyro output and drifts. Its attitude-derived AoA assumes horizontal relative airflow.

ASRACS specifies an ESP32 DevKit and an MQ-9 appearance model. Version B rotates a shared pitch shaft with mirrored servos. Version A adds hydraulic columns for roll and heave. The plan specifies AoA as measured pitch minus a virtual flight-path angle. These distinctions affect the model, motor mapping, simulation labels, and operating states.

ASCS has no package manifest, dependency lockfile, PlatformIO configuration, firmware tests, compiled artifacts, hardware test evidence, or explicit licence file. The supplied project authorizes local adaptation. Redistribution rights for third-party assets should follow their licences. No AGENTS.md was found in ASCS or the inspected parent directories.

## Hardware and behavior comparison

| Item | ASCS baseline | ASRACS source specification | Integration decision |
|---|---|---|---|
| Controller | Arduino Uno | 30-pin ESP32 DevKit, USB CH340 | New ESP32 hardware abstraction |
| IMU | MPU6050 over A4/A5 | MPU6050 over GPIO21/22, 3V3 | Adapt register setup and filtering with explicit health checks |
| Pitch/roll mechanics | Two wing-tip lifting servos and tail pivot | Shared pitch shaft, optional hydraulic columns | Exclude ASCS inverse kinematics from physical mapping |
| Servo signals | D9/D10 | GPIO27/13 | Use ASRACS mapping, keep live outputs inhibited pending validation |
| Pump outputs | None | Version A GPIO32/33/25/26 | Add a simulated output interface, document feedback limitations |
| Physical switch | External servo power kill only | DPST SW1A power cut, SW1B GPIO4 sense | Add fail-closed switch state management |
| Switch polarity | Unsensed | Closed LOW enables, open HIGH kills | Pull-up input, immediate inactive response, debounced enable |
| Indicators | External LEDs D4/D5/D6 and buzzer D8 | Board LED GPIO2 only | Exclude undocumented external indicators |
| AoA calculation | atan(tan(pitch)/cos(bank)) | Pitch minus virtual flight-path angle | Use ASRACS definition, label as derived virtual AoA |
| Flight model | Assumed A350 aerodynamic constants | MQ-9 shape only, no validated aerodynamic parameters | Treat numerical flight dynamics as educational simulation |
| Configuration authority | Dashboard sends configuration at reconnect | Embedded device authoritative | Snapshot device state on reconnect without unsolicited writes |
| Standalone power | Uno powered through USB | ESP32 powered through laptop USB in plans | Independent controller supply needs an approved wiring arrangement |

## Module inventory

| Source | Purpose and dependencies | Evaluation and planned disposition |
|---|---|---|
| `firmware/anti_stall/anti_stall.ino` | 100 Hz scheduler, startup, 50 Hz telemetry | Adapt scheduler concept. Replace blocking calibration/startup and direct motor activation with bounded work and explicit states |
| `firmware/anti_stall/config.h` | Uno pins, A350 constants, rig geometry, thresholds | Replace hardware map. Thresholds may seed a clearly identified demonstration profile. Pin and geometry values cannot transfer |
| `firmware/anti_stall/imu.h`, `imu.cpp` | Wire-based register access, accelerometer tilt, gyro integration, complementary filter | Reuse mathematical structure and mount convention after documenting it. Add identity/config checks, finite/range validation, failure reporting, sample freshness, stationary calibration and persistence |
| `firmware/anti_stall/flight.h`, `flight.cpp` | Lift demand, ISA density, vertical-motion approximation and altitude hold | Reuse applicable equations as educational simulation with explicit assumptions. Exclude A350 constants from claims about MQ-9 behavior |
| `firmware/anti_stall/protect.h`, `protect.cpp` | Warning hysteresis, stall/recovery states, safe dwell, command rate limiting | Adapt state concepts and rate limiter. Integrate sensor faults and physical switch priority. Use ASRACS AoA definition |
| `firmware/anti_stall/rig.h`, `rig.cpp` | Tail-pivot geometry and Arduino Servo actuation | Exclude physical implementation. Shared shaft and hydraulic mechanics require different mappings and independent physical validation |
| `firmware/anti_stall/comms.h`, `comms.cpp` | CSV commands and telemetry over 115200 serial | Reuse bounded-line framing concept and serial rate. Replace parser, add strict versioned schema, acknowledgments, command identity, complete snapshot and diagnostic flags |
| `firmware/anti_stall/alerts.h`, `alerts.cpp` | External status LEDs and active buzzer | Adapt state-to-indication concept to confirmed hardware only |
| `firmware/rig_test/rig_test.ino` | Direct servo centering, attitude sweep and averaged accelerometer readings | Exclude from automatic bring-up. It moves hardware immediately and assumes incompatible geometry. Use its comparison procedure in later constrained bench validation |
| `dashboard/index.html`, `css/app.css` | Fullscreen aircraft view, glass panels, responsive tapes/settings | Reference information organization. Rework labels and controls for device authority, switch state, unavailable values, and explicit simulation |
| `dashboard/js/app.js` | Main orchestration, mode selection, scenarios, reconnect, stale detection | Replace ownership/reconnect logic. Existing behavior resends local settings and can override device configuration |
| `dashboard/js/protocol.js` | CSV parser and command builders | Adapt interface concept, replace permissive parsing with schema validation |
| `dashboard/js/serial.js` | Web Serial transport using encoder/decoder streams | Adapt transport lifecycle with immediate rejection handling, bounded buffering, cleanup, backpressure and stale-session protection |
| `dashboard/js/logic.js` | JavaScript counterpart of flight/protect/rig mathematics | Reuse reviewed calculation/state concepts for simulation. Avoid drift between separately maintained firmware and browser constants |
| `dashboard/js/sim.js` | Timed simulated rig, noise, lag, protocol endpoint | Adapt simulation endpoint pattern. Use deterministic seeded faults/tests and explicit lifecycle cleanup |
| `dashboard/js/scenarios.js` | Deceleration, pull-up, banked-turn input profiles | Adapt scenario shapes to declared demonstration model. Existing numerical scenarios concern A350 assumptions |
| `dashboard/js/controls.js` | Speed/altitude tapes, VSI and sidestick with springs | Reuse display interaction concepts selectively. Controls must change virtual inputs only where appropriate |
| `dashboard/js/panels.js` | AoA gauge, state pill, popover, bottom sheet, event log | Adapt health and diagnostic presentation. Remove unsupported headings and measured AoA claims |
| `dashboard/js/trend.js` | 20-second time series and tooltips | Reuse bounded history concept. Replace hardcoded thresholds and add validity/source provenance |
| `dashboard/js/logger.js` | In-memory trial CSV download | Adapt export pattern. Add quoting, bounded recording, source/validity and consistent configuration snapshots |
| `dashboard/js/spring.js` | Spring integration, gesture velocity, reduced-motion helpers | Reusable UI helper if retained UI needs it. Has no control authority |
| `dashboard/js/audio.js` | Browser audio and speech alerts | Optional dashboard aid. Browser permission and audio availability prevent use as a safety mechanism |
| `dashboard/js/a350.js`, `livery.js`, `scene.js` | Procedural A350 mesh, textures, Three.js sky and cameras | Exclude A350 mesh, paint and performance assumptions. The later 0.3 request directly reuses `scene.js` and the livery file's ground/cloud functions with a local Three.js r160 bundle. |
| `dashboard/serve.mjs` | Dependency-free localhost static server | Adapt server pattern with malformed-URL handling and explicit startup errors |
| `dashboard/test/logic.test.mjs` | Thirteen Node tests of equations, state progression and protocol | Retain as baseline evidence. Add tests for the new controller/transport/state ownership and failure cases |
| `README.md` | Rig assembly, operation, assumed model and baseline limitations | Preserve as source evidence. New ASRACS documentation must use its own actual mappings and verified results |

## Concrete defects and gaps

1. `anti_stall.ino` starts servo pulses through `rigBegin()` before sensor validation. An absent IMU enters an endless loop with previously attached servos still active. There is no physical switch input or watchdog.
2. `imu.cpp` ignores configuration write results and accepts an address acknowledgment without WHO_AM_I verification. Runtime read failure returns silently, preserving the last orientation as apparently valid telemetry. Calibration permits a single successful sample and performs no motion/stationarity check. It blocks for about two seconds and has no persistent storage.
3. `comms.cpp` parses with `atof`. Empty or nonnumeric fields can become zero, non-finite values bypass ordinary comparisons, suffix garbage is accepted, and overlong messages execute their truncated prefix. Boolean commands accept values outside a strict binary domain. There are no command identifiers, checksums, diagnostic health fields or boot identifiers.
4. Link loss only centers the sidestick after 500 ms. It leaves the arm state and prior speed/altitude configuration active. This behavior needs an explicit state contract for ASRACS standalone operation.
5. `app.js` sends all dashboard configuration in `onInfo` and periodically overwrites device protection if it differs. Disconnect also sends a park request. These actions conflict with supervisory-only reconnect and physical-switch authority in the ASRACS brief.
6. `protocol.js` converts empty fields using `Number`, which yields zero. It checks finiteness but omits enum, boolean, range, identity and version validation. Information messages are accepted with missing fields and NaN thresholds.
7. `serial.js` creates pipe promises whose rejection handlers are installed only during explicit closure. Unexpected disconnection may cause unhandled rejection. It notifies the UI without completing the same cleanup path as deliberate close. Writes hide errors, making acknowledgment/transport failure difficult to distinguish.
8. Dashboard stale detection shows a notification while instruments continue displaying the old numbers. Disconnection leaves smoothed visual orientation in the previous pose. Individual channels lack source, validity and age metadata.
9. The UI describes AoA, altitude and yaw in ways that can blur measured and simulated channels in connected mode. The README acknowledges these assumptions, but operator displays require their own persistent labels.
10. `serve.mjs` decodes an incoming URL before its try/catch. Malformed percent encoding can reject the request callback. Its startup lacks explicit port-in-use handling.
11. `sim.js` uses unseeded randomness and fixed simulation dt under a wall-clock timer. Calibration and send timers survive closing, although emitted output is guarded. Existing equation tests do not exercise serial cleanup, real firmware compilation or browser lifecycle behavior.
12. Constants are copied among firmware, JavaScript and the rig test. Existing tests do not automatically establish cross-language parity. No dependency lock or pinned Arduino core makes builds reproducible.

## Existing validation

On 12 November 2026, `node --test` ran in `ASCS/dashboard`. All 13 tests passed with zero failures or skips. They cover density, lift model, stall speed, post-stall lift, the old AoA formula, rig geometry, altitude hold, parked behavior, protection, stall, recovery, protocol examples and scenario repeatability. These establish the supplied JavaScript baseline. They do not validate ESP32 firmware, physical mechanisms, serial hardware or flight behavior.

## Implementation boundary

The integrated system should use an ESP32-owned state machine, a separately testable calculation core, explicit simulation outputs, and a local dashboard that reads snapshots. Hardware input failures must be represented in telemetry. The switch must dominate activation and calibration. Reconnection must query device state. Serial loss leaves monitoring operational while the controller remains powered. In the drawn B-E1 plan, J1 DC jack supplies the switched servo rail while laptop USB supplies the ESP32; the intended controller branch from J1 and USB backfeed isolation require a separately validated design. Live actuators remain inhibited until the mechanical interfaces, electrical ratings and control behavior are independently verified, as required by the project brief.

ASRACS Version A has no confirmed position, limit or pressure sensors in its source schematic. Timed hydraulic motion and assumed friction cannot establish safe homing, heave position or loss-of-power behavior. Version B also needs measured servo trims, direction, shaft loads and safe travel. Both versions need the USB power arrangement resolved to support computer-disconnected operation.

## 0.3 direct-copy disposition

| ASCS source | Delivered adaptation |
|---|---|
| IMU acquisition and filter | `firmware/asracs/imu.cpp` and `core.cpp` retain the register-acquisition and complementary-filter mathematics, with ESP32 I2C, checked identity/transfers, saturation detection, finite/range checks and stationary calibration. |
| Protection and command rate limiting | `core.cpp` and `simulation/device.js` adapt warning hysteresis, recovery dwell and bounded pitch-command changes. The AoA formula follows ASRACS. Virtual speed recovery, climb and landing are new educational assumptions. |
| Serial framing and protocol facade | `firmware/asracs/protocol.cpp` and `dashboard/communication/protocol.js` replace the permissive schema while preserving newline-delimited local serial operation. |
| Web Serial lifecycle | `dashboard/js/serial.js` adapts reader/writer lifecycle patterns with bounded framing and unified cleanup. |
| Simulator endpoint | `simulation/device.js` adopts a separate device-like telemetry transport and uses deterministic stepping and explicit fault injection. |
| Tape interaction, Demo sidestick and VSI | `dashboard/js/controls.js` uses the ASCS tape/sidestick/VSI behavior as its base, with ASRACS virtual limits and a deliberate tape commit. The sidestick is Demo-only; live values remain labeled separately from unresolved edits. |
| Spring helper and settings popover | `dashboard/js/spring.js` carries the ASCS helper; `panels.js` retains ASCS popover and bottom-sheet patterns with ASRACS fields and device status. |
| Recent telemetry trend | `dashboard/js/trend.js` adapts the ASCS 20-second three-strip renderer, fitted altitude range and hover inspection, with source/boot isolation and invalid-data gaps. |
| Full-window scene, cameras and scenery | `dashboard/js/scene.js` directly copies the ASCS scene base and replaces its aircraft interface. `dashboard/js/scene-textures.js` carries the exact ASCS farmland/cloud function bodies. Orbit controls, day/dusk sky, spring camera views, wind streaks and scene insets remain. Three.js r160 is bundled locally. |
| Aircraft mesh | ASCS's aircraft-module interface is retained. `dashboard/js/mq9.js` renders geometry exported from ASRACS `plan/source/mq9.py` by `scripts/export-mq9.py`; it replaces the A350 mesh and uses the planned shaft origin and proportions. |
| Instrument organization and recording | `dashboard/index.html` and `css/app.css` use the ASCS cockpit shell directly; `css/asracs.css` adds system-specific labels, health and responsive behavior. `js/app.js` adapts Demo/Connected orchestration and `js/logger.js` keeps bounded source-aware recording. Settings and trend retain their ASCS placement. See `dashboard/ASCS_REUSE.md` for function-level provenance. |
| Loopback server | `dashboard/serve.mjs` adapts the dependency-free server with request validation, a source whitelist and tested root asset paths. |
| Direct servo, old geometry and rig test | Excluded from the physical path. New simulation-only requests use the mirrored Version B shaft relationship. |
| A350 aerodynamics, mesh, livery, audio and scripted A350 scenarios | Excluded. The MQ-9 appearance mesh comes from the ASRACS plan; the educational recovery model is not an A350 model. ASCS scenery textures transfer, while A350 paint, titles, performance data and audio/siren do not. The simulator provides virtual conditions and fault controls. |

The supplied ASCS folder remains the baseline reference. Origin comments identify copied and adapted implementation in the delivered source. The dashboard uses local assets and requires no ASCS directory at runtime. No ASCS aircraft performance constants are presented as validated MQ-9 parameters.
