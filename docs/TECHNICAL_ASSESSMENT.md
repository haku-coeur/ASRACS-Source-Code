# ASRACS technical assessment and implementation plan

Assessment completed 12 November 2026 before implementation. The user confirmed final Version B and a cockpit-style dashboard.

## Evidence and requirements

ASRACS contains 9 Python plan-generation modules, 14 SVG drawing sheets, the combined PDF/HTML plan, and final/blurred-progress Version B PDFs. It contains no existing firmware or dashboard. The final issue is dated 11 November 2026 in `plan/source/build_final.py`. The editable drawing sources and final PDF define the wiring. The progress report deliberately obscures components and is unsuitable for pin verification.

ASCS contains an Arduino Uno research rig sketch, a rig-test sketch, modular IMU/flight/protection/servo/alert/serial code, and an offline-served browser dashboard with an internet-dependent Three.js scene. Its baseline 13 Node tests pass. ASCS is an A350-1000 desk simulation. ASRACS depicts an MQ-9-shaped model, with appearance-only aircraft dimensions and no validated aerodynamic coefficients. Both are educational rigs.

Required outcomes are a reproducible ESP32 monitoring firmware, device-owned activation state and calibration, bounded bidirectional serial protocol, independently running device loop, local cockpit dashboard, explicitly marked virtual flight variables, fault simulation, compilation, traceable hardware mapping, and a packaged source release. Live actuator commands remain inhibited pending independent physical validation, as required by the brief.

## Compatibility and integration decisions

| Area | ASRACS final Version B | ASCS | Decision |
|---|---|---|---|
| Controller | ESP32 WROOM-32 30-pin CH340 | Arduino Uno | Build `esp32:esp32:esp32` with installed ESP32 core 3.3.12 |
| IMU | GY-521 at 0x68, 3V3, GPIO21/22 | MPU6050, AVR Wire API, A4/A5 | Adapt register acquisition and complementary filter, validate all transfers and identity |
| Pitch | Common shaft, mirrored MG90S on GPIO27/13 | Two wing pushrods and tail pivot on D9/10 | New mirrored simulation adapter, exclude ASCS physical geometry |
| Kill | DPST power interruption plus GPIO4 grounded when enabled | Power switch has no sense input | Immediate high/open inhibit, debounced low enable |
| Roll | Measured, physical Version B cannot command roll | Differential pushrods | Display measurement, virtual roll in simulation only |
| AoA | Pitch minus virtual flight-path angle | atan(tan(pitch)/cos(bank)) | Follow ASRACS, label derived with virtual component |
| Flight quantities | Virtual speed, altitude, throttle | Assumed A350 model | New explicitly educational kinematics, reuse threshold/hysteresis and recovery concepts |
| Communications | Needs device authority | CSV with permissive parser and reconnect configuration push | Versioned strict CSV, acknowledgements, bounded framing, read-only reconnect synchronization |
| Dashboard | No existing app | Canvas/DOM instruments, Web Serial, logs | Retain buildless local architecture and device authority; later 0.3 request directly copies the ASCS cockpit base with ASRACS-specific additions |

Full component evaluation is in `docs/integration/ASCS_INTEGRATION.md`. Hardware evidence and correction proposals are in `docs/hardware/HARDWARE_REFERENCE.md`.

### Additional dashboard assessment following the aircraft-view request

The user subsequently specified matching ASCS UI/UX and replacing its Airbus with the plan's proposed model. The ASCS `scene.js` supplies reusable OrbitControls camera presets, sky lighting, terrain/cloud presentation and an attitude-following scene. Its floating toolbar, glass instrument panels, AoA gauge, camera selector and bottom trend sheet define the requested interface. Its A350 mesh, livery and aerodynamic assumptions remain unsuitable.

Final plan sheet M-1 is an MQ-9 Reaper appearance model at 1:48. `plan/source/mq9.py` already defines the detailed fuselage, wings, V-tail, ventral fin, sensor ball, intake, antennae and three-blade pusher propeller. `asracs_calcs.py` specifies a 417 mm model span, nominal 10.97 m full-scale length, and shaft origin 5.52 m aft of the nose and 0.32 m above the chine. Exporting this existing geometry avoids introducing a different silhouette. Its author explicitly identifies body/chord detail as estimates for appearance, so the rendered mesh must not imply validated aircraft dynamics.

The chosen adaptation bundles ASCS's pinned Three.js r160 dependencies locally, retains its camera/scene interaction, and uses the plan-derived MQ-9 mesh. Camera orbit is a view operation. Only valid calibrated pitch/roll orient the aircraft; heading remains unavailable. Terrain motion and altitude are virtual. A stale/invalid attitude must visibly invalidate the aircraft view, and unavailable WebGL must leave telemetry and controls usable.

## Verified document facts and unresolved hardware

Verified against supplied sources means documentation agreement. No physical board, switch, wiring, voltage, current, sensor orientation, or mechanical travel has been measured in this session.

The ESP32 is powered only by laptop USB in B-E1, with VIN open. Removing that cable removes controller power. Standalone communication-independent firmware is feasible, but cable-unplugged operation requires an independently validated USB power/data arrangement that prevents backfeed. A different wiring assumption must not be silently introduced.

Clarification following the user's DC-jack reminder: J1 is present and powers the switched servo rail from a 5 V 2 A adapter. The desired standalone supply can originate at that existing input. The drawing lacks the controller branch and USB power isolation needed to realize that requirement. The hardware reference now explicitly traces both paths and records the proposed revision separately.

The two switch poles provide separate power interruption and sense. GPIO4 alone cannot confirm servo rail voltage or switch contact integrity. A short to ground can appear enabled. No voltage/current sensor, pitot, barometer, GPS, magnetometer, or absolute airflow AoA sensor exists in the supplied design. These measurements must show unavailable. The GY-521 regulator/pull-up variant, signal voltage thresholds, power reserve, horn centres, linkage loads, pitch limits and IMU axes need bench verification. GPIO2's onboard LED depends on actual board variant.

Version A pump mappings remain a reference only. Its proposed ULN2003 drive, clamp routing, parallel channels, current budget, pump curves, thermal behavior and hydraulic end stops need independent verification. It is excluded from the confirmed Version B software actuation scope.

## Architecture

The ESP32 runs a 100 Hz acquisition/state loop independently of the browser. Its watchdog bounds stalled execution. A strict serial parser handles bounded work per loop. Calibration is stationary, nonblocking, and allowed with the physical switch killed. Validated calibration is stored in ESP32 NVS with a format version and integrity check. Missing/invalid sensors produce a fault and invalid telemetry. No output PWM is installed. GPIO27/13 stay low as an inhibit signal, which still requires physical electrical verification.

The state priority is KILLED, CALIBRATING, SENSOR_FAULT, ACTIVE. ACTIVE means the monitoring/recovery computation is enabled by the physical switch. Every state retains the output-inhibited capability. The high/open switch transition takes effect immediately, low must remain stable for 50 ms. Host loss expires after 1500 ms and is diagnostic. It never enables output or stops independent acquisition. Host reconnection requests identity/current telemetry, never pushes browser defaults.

The local dashboard uses the existing buildless HTML/CSS/ES-module approach and Node HTTP server on loopback. A Web Serial transport connects Chrome/Edge to the ESP32. A separate simulation transport supplies deterministic mock readings and switch/sensor/link/reboot faults through the same message parser. The cockpit presents attitude, derived AoA, virtual speed/altitude/vertical speed, physical switch and sensor/link health, diagnostics and recording. The simulation source is continuously visible. Unsupported instruments show unavailable.

## Implementation sequence

1. Finish both source audits, mapping tables and this architecture before generating implementation code.
2. Freeze protocol v1 and field semantics. Define explicit source/validity and command acknowledgement rules.
3. Adapt the ASCS IMU filter and protection hysteresis into modular ESP32 firmware with a portable core, safe pins, switch state, watchdog, calibration persistence and bounded communication.
4. Build a cockpit dashboard against the shared protocol with local assets, connection/session cleanup, stale detection and reconnection synchronization.
5. Build deterministic simulation and failure injection. Test actual firmware core and framing wherever a native toolchain can be provided.
6. Compile against the installed ESP32 toolchain, retain binaries, compiler output and memory report. Perform no device upload.
7. Run source, protocol, simulation, dashboard and schematic-net checks. Inspect the rendered desktop/mobile interface and fix observed defects.
8. Document exact passed/failed/unperformed checks, setup/build instructions, hardware corrections and commissioning steps. Package source, plans, binaries and reports with hashes.

## Acceptance and limits

Software acceptance requires passing reproducible tests and a successful ESP32 build, working simulated dashboard controls and instruments, bounded malformed-message handling, visible stale/disconnect states, switch precedence, independent state evolution and state-only reconnect. Hardware-in-the-loop, cable/power interruption, real sensor calibration, switch contacts, watchdog reset on physical hardware, real USB reconnection, actuator interlocks and flight readiness remain unverified until performed with the appropriate equipment.

## Single-file delivery and input refinement assessment (historical 0.2 workflow)

The follow-up requests one complete ESP32 code file and closer ASCS input behavior. The maintainable firmware already separates portable calculations from hardware access, so the delivery should generate one `.ino` by ordering declarations before implementations, removing project-local includes and retaining source hashes. The generated file must compile on its own in a folder with the same name. Native tests still exercise the modular core; deterministic generation and an actual Arduino compilation check the delivered amalgamation. No hardware behavior change is required by this packaging request.

ASCS `Tape.bindKeys`, `bindEditor` and `openEditor` support exact typed values, Enter/Escape, Shift-arrow large steps and a pointer workflow with capture, drag slop and momentum. ASRACS previously adapted dragging and basic keys but lacked the inline editor, and applying a tape proposal required opening settings. The refinement should restore the missing editing affordances and place Apply/Discard beside the pending state. Device telemetry remains the primary reading; browser edits remain visibly separate until acknowledged. ASCS's unsolicited reconnect configuration writes conflict with ASRACS device ownership and are excluded.

The requested [UI UX Pro Max skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) was read and its local search tool was used for dragging alternatives, form validation feedback and Three.js reduced motion. Applicable results call for pointer and keyboard alternatives, nearby announced errors, visible focus, responsive layout and reactive motion preferences. The Three.js catalog targets a newer release than the project's pinned r160; only version-independent guidance is applicable without a separate library migration. Existing ASCS visual organization and ASRACS plan constraints remain the design authority. The skill is a local development aid under `.tools/skills/`, excluded from the application and release archive.

## 0.3 direct ASCS dashboard assessment

The user later clarified that the cockpit should directly use the supplied ASCS dashboard code and interaction model, replacing its Airbus aircraft with the ASRACS plan's MQ-9. This supersedes the historical 0.2 proposal staging bar, reconstructed blue/Barlow shell, and new visual treatment described above. The current dashboard starts from ASCS `index.html`, `css/app.css`, instrument controls, panels and scene; ASRACS-specific labels and fault presentation are layered in `css/asracs.css`. The plan-derived MQ-9 mesh is generated from `plan/source/mq9.py`, while the ASCS sky, terrain, clouds and camera behavior remain. The original ASCS folder is left untouched.

The direct ASCS tape workflow uses a deliberate pointer, keyboard or exact-editor commit for a virtual speed or target-altitude request. Demo/Connected modes distinguish the software switch and sidestick from the read-only physical switch. Connected controls cannot arm or drive the servos. Pitch and roll may orient the view only when calibrated IMU telemetry is valid; AoA mixes measured pitch with virtual gamma, and scene motion remains a virtual illustration. The settings panel contains other virtual fields, calibration, refresh and Demo faults. The firmware's complete generated single-file `.ino`, strict device-owned protocol and output-inhibited capability remain unchanged.

The latest interface adaptation requires separate final validation of direct tape commit, connected command acknowledgement/reconciliation, scene rendering, stale-data behavior and responsive layout. Passing results belong in `docs/TESTING.md` after those checks. The B-E1 power discrepancy remains: the existing J1 DC jack supplies the switched servo rail as drawn, while the ESP32 is on laptop USB until a reviewed controller branch and USB isolation are implemented.
