# Integrated flight physics assessment

The 0.5 baseline had a working bench state machine and a browser-only, optional point-mass simulation. Disconnecting the browser therefore removed the physics. The Version B ESP32 can own the point-mass model and logging at the existing scheduler cadence. The physical rig and its supplied wiring define the limits of that change. See [the initial assessment](TECHNICAL_ASSESSMENT.md), [the ASCS comparison](integration/ASCS_INTEGRATION.md), and [the hardware reference](hardware/HARDWARE_REFERENCE.md).

| Existing implementation | Decision for the integrated release |
| --- | --- |
| ASCS Uno scheduler, MPU6050 tilt and rate processing, canvas instruments and Web Serial | Preserve the adapted scheduler and complementary filter. Keep the ASCS cockpit controls, aircraft-view interactions, and trend display. Use the Version B pins, validation, and plan-derived MQ-9 visual geometry. |
| ASCS A350 approximation and simulated outputs | Keep aircraft-specific dynamics out of the MQ-9-shaped bench rig. Integrate the generic fixed-wing force balance already exercised in Demo. |
| Version B one calibrated six-axis IMU | Use pitch, roll, acceleration and gyro samples as bench evidence. Absolute heading, air data, position, and electrical rail measurements are unavailable. A single IMU cannot independently detect every plausible bias or stuck reading. |
| Version B DPST and servo pins | Keep the physical switch dominant. Maintain physical output inhibit. Treat host absence as a communications diagnostic. |
| Version B jack and split supply | J1 supplies the switched servo rail. In plan B-E1 the ESP32 gets USB power. Firmware independence while the controller is powered and operation after removing the only controller supply are separate validation cases. |
| Serial v1 and existing browser log | Keep the original identity and telemetry layouts. Publish model and recorder information through explicit records. Store recent samples in fixed-size RAM and provide bounded read-only retrieval. |

## Validation criteria defined before testing

| Area | Acceptance criterion |
| --- | --- |
| Numerical equilibrium | At nominal generic level trim, after 10 simulated seconds speed drifts less than 0.01 kt and altitude less than 0.1 ft. |
| Dynamics | At level trim with 60° prescribed bank and unchanged pitch/throttle, the instantaneous projected lift is half of the level case within 1%. Idle thrust reduces specific mechanical energy over 10 s away from model bounds. |
| Integration | A 1 s propagation in 10 ms substeps agrees with 100 separate 10 ms calls within 0.01 kt, 0.1 ft and 0.01°. Compiled native and JS cases must meet the fixture's declared per-field tolerances. Bounds and invalid values must never produce usable non-finite output. |
| State and latency | An open kill switch wins in the same core tick, stable enable requires 50 ms, and calibration or an unavailable IMU suppresses valid connected-model output. The host diagnostic expires after 1,500 ms and alone does not stop model progress. |
| Logging | Each retained sample has a boot-scoped sequence and uptime. The ring remains bounded, reports overwritten records, and remains readable while active acquisition continues. A reboot starts a new volatile session. Retrieval cannot mutate rig settings. |
| User interface | Demo starts with the model and the connected view uses firmware model records. Model, bench sensor, and historical provenance are visible. Playback never writes commands to the rig. Corrupt, duplicated, or missing records are flagged and missing historical channels stay blank. |
| Resource feasibility | Compile both ESP32 entry points for the documented board. Use the compiler flash and static RAM totals as build evidence. Physical loop timing, long-duration power integrity, attitude accuracy, and operational false alarm rates need bench ground truth. |

The design uses a longitudinal point mass with prescribed bank and pitch, rather than solving rotational inertia, moments, or navigation. Synthetic forces, warnings and trim are bench analysis outputs. Physical switch timing in native tests is scheduler time. Real electrical latency remains a bench measurement.
