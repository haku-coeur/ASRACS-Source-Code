# ASRACS hardware reference and assessment

Assessment date is 12 November 2026. This assessment describes the supplied design and the conditions required for physical validation. All physical components, wiring, currents, interlocks and motion remain untested in this work session.

## Authoritative design and evidence

The implementation baseline is Version B, the servo-only tabletop anti-stall demonstration rig. The latest supplied final PDF has seven sheets and an issue date of 11 November 2026. Its title block states that it has yet to be built. The older plan pack also contains Version A, which adds hydraulic lift and roll cues. The model is a 1:48 MQ-9 display model mounted on a pitch shaft. The supplied material provides no real-aircraft interface or aerodynamic certification.

| Evidence | Content and interpretation |
| --- | --- |
| `plan/ASRACS_Plan_B_Final.pdf`, B-E1, page 1 | Final board, sensor, power, switch and servo schematic. Text extracted and rendered schematic visually inspected during this assessment. |
| `plan/source/build_final.py`, lines 23-31 | Final issue date and explicit Version B release selection. |
| `plan/source/plan_content.py`, lines 338-370 | Version B decision, virtual roll/altitude display and unverified construction status. |
| `plan/source/sheets_schematic.py`, lines 111-167, 275-282, 451-524 | Board layout, sensor, switch polarity and Version B connections. |
| `plan/source/asracs_bom.py`, lines 21-37, 74-78 | WROOM-32 board variant, MG90S positional servos (built with MG90S 360° continuous servos from 18 Nov 2026, then **SG90 180° positional** servos from 23 Nov 2026), DPST switch, supply and capacitor. |
| `plan/source/sheets_structure.py`, `detail_b` and `internal_b` | Opposed servos, shaft assembly, IMU position and physical acceptance checks. |
| `plan/source/asracs_calcs.py` | Geometry and estimated mechanical loads. These calculations contain assumptions about materials, mass and servo characteristics. |
| `plan/source/sheets_schematic.py`, lines 300-448 | Older Version A schematic and hydraulic GPIO allocation. |
| `plan/source/sheets_structure.py`, `hydraulic_a` | Older hydraulic proposal, estimated friction/leakage and specified bench tests. |

No AGENTS.md instructions were present in the project or inspected parent directories. ASRACS initially contained drawing-generation Python, HTML, SVG and PDF artifacts, with no embedded firmware or dashboard application. The drawing build scripts use Python, PyMuPDF and a hard-coded Windows Chrome path. Their geometry and netlist checks validate generated drawing consistency only.

## Hardware-to-software mapping

The GPIO values below are silicon GPIO numbers, matching the drawing's D labels. They are not physical header ordinal numbers. The implementation responsibilities describe the selected architecture. The machine-readable companion is `hardware/pin-mappings/pins.csv`.

| Component or signal | Physical connection | Expected signal or power | Software responsibility | Origin and verification |
| --- | --- | --- | --- | --- |
| U1 controller | ESP32 WROOM-32, 30-pin Type-C CH340 development board | USB supplies controller, USB-UART carries serial data | Board HAL, serial protocol, watchdog, state and configuration | ASRACS BOM and B-E1. Exact purchased board and flash capacity require inspection. Generic classic ESP32 target is a build assumption. |
| U2 MPU6050/GY-521 SDA | GPIO21 to SDA | 3.3 V I2C, expected address 0x68 | MPU6050 driver and bounded I2C reads | ASRACS B-E1, compatible with ASCS sensor processing. Wiring and address untested. |
| U2 SCL | GPIO22 to SCL | 3.3 V I2C clock | MPU6050 driver | ASRACS B-E1. Bus pull-ups and timing untested. |
| U2 supply | ESP32 3V3 to module VCC, shared GND | Nominal 3.3 V at module input | Sensor health monitoring | ASRACS B-E1. Module regulator and actual die voltage require measurement. |
| U2 AD0 | Drawn unconnected | Address 0x68 requires logic LOW | Expected-address diagnostic | ASRACS B-E1 assumes module provides the address bias. Confirm board resistor or add defined bias after hardware review. |
| U2 INT, XDA, XCL | Drawn unconnected | No external use specified | Polling acquisition | ASRACS B-E1. |
| SW1B sense pole | GPIO4 through switch to GND | Closed LOW requests armed state. Open HIGH requests killed state, using pull-up | Immediate kill recognition, debounced enable, state authority | ASRACS B-E1. A disconnected sense lead should read killed. A short to GND can falsely report armed. |
| SW1A power pole | In series with J1 positive and +5V_SW | Removes servo supply when opened | Physical independent power interruption | ASRACS B-E1. Firmware cannot verify this contact with the supplied hardware. |
| J2 left SG90 180 servo | Signal GPIO27, power +5V_SW, common GND | 50 Hz pulse sets the horn angle (positional); no signal = limp | `servoPulse()` under `ServoDrive` interlocks; per-servo level pulse, µs per degree and direction from calibration; commanded angle ramped at the ramp speed | ASRACS B-E1 wiring. **Live from 0.8.0; SG90 from 0.9.0.** Unverified on hardware. |
| J3 right SG90 180 servo | Signal GPIO13, power +5V_SW, common GND | As J2, mounted mirrored | As J2; its direction is measured separately, not assumed | ASRACS B-E1 wiring. Unverified on hardware. |
| Board status LED | GPIO2 in schematic table | Board-specific polarity and presence | Optional status indication | ASRACS B-E1 claim. Exact clone board LED must be checked. |
| J1 actuator supply | 5 V 2 A adapter through 5.5 x 2.1 mm DC jack | Separate actuator rail, common logic ground | No voltage measurement available | ASRACS B-E1 and BOM. Supply capacity and jack polarity untested. |
| C1 reservoir capacitor | +5V_SW to GND | 1000 uF, observe polarity | No software interface | ASRACS B-E1 and BOM. Discharge time and inrush untested. |
| VIN header | Explicitly left open | No adapter connection in supplied design | No software interface | ASRACS B-E1 wiring rule. |
| Mechanical shaft | Opposed servo horns, hardwood dowel and model at pitch station | Planned pitch excursion plus/minus 30 degrees | Firmware clamps targets to ±30° and trips at 33°; continuous servos have no travel limit of their own, so fit end stops at about ±35° | ASRACS B-S3. Travel, balance, backlash, torque, clearances and failure support untested. |

The MPU6050 is a six-axis inertial sensor. The design supports filtered pitch and roll with validated mounting and calibration. It supplies no airspeed, barometric altitude, absolute heading, GPS position, actuator-rail voltage or flight-path angle. Display those measurements as unavailable on the physical monitoring path. Model-derived airspeed, altitude, vertical speed, heading, throttle and flight-path angle belong to explicitly labeled simulation. The source's angle-of-attack label combines measured pitch with simulated flight-path angle and therefore represents a derived demonstration value. It must not be labeled as measured aerodynamic angle of attack. [MPU6050 product specification](https://product.tdk.com/system/files/dam/doc/product/sensor/mortion-inertial/imu/data_sheet/mpu-6000-datasheet1.pdf)

## Power and independent operation

The supplied B-E1 schematic includes J1, a 5.5 x 2.1 mm DC jack for a 5 V 2 A adapter. Its positive terminal feeds `+5V_IN`, then SW1A, then `+5V_SW` for the two servos and C1. J1 ground is shared with the controller. The drawing separately powers the ESP32 through laptop USB, labels VIN "keep open", and states "Power the ESP32 from the laptop USB only." Thus the assembly already has a DC input, but that input does not supply the controller in the drawn circuit. Removing USB removes controller power under this wiring.

The user clarified that the device's DC jack is intended to power ASRACS for standalone operation. That requirement is retained. Rechecking the final PDF's B-E1 and rear-panel jack callouts confirms the existing connector; the missing design detail is the controller branch from that input. This is a discrepancy between intended standalone behavior and the uploaded electrical drawing, not a missing DC jack. No drawing or physical wiring was changed during this software task.

The following is a proposed engineering correction, separate from the supplied schematic. Evaluate an always-powered controller branch from the existing J1 `+5V_IN`, before the servo kill contact. Its board input and protection must be selected from the actual CH340 board schematic, with a reviewed USB power/data arrangement that prevents backfeed when both USB and J1 are connected. Confirm the adapter's combined controller/servo load and transient capacity before relying on its marked 2 A rating. Do not simply connect the adapter to VIN or parallel it with laptop VBUS. SW1A must continue to interrupt the actuator rail independently of controller power. Espressif's official DevKitC guide treats its board supply methods as mutually exclusive, which reinforces the need to verify the actual clone board's power path. [ESP32-DevKitC power supply options](https://documentation.espressif.com/api/resource/path/docs/projects/esp-dev-kits/en/latest/esp32/esp32-devkitc/user_guide.html#power-supply-options)

A verified power solution is required before claiming standalone cable-disconnection operation. Measure 3.3 V and reset behavior through host detach, reconnect, actuator load transients and activation-switch changes. Confirm the USB-UART auto-reset circuit does not reset the controller when the dashboard reopens the port. Source and sink current limits, isolation, cable wiring and connector ratings remain hardware decisions.

## Conflicts, incomplete specifications and proposed corrections

| Finding | Consequence | Required resolution before relevant physical operation |
| --- | --- | --- |
| J1 supplies the servos; the drawn controller supply is USB only | Host cable removal stops the controller despite the DC jack remaining powered | Review an always-powered controller branch from existing J1, USB power isolation and combined supply capacity. |
| Final Version B uses two MG90S servos on a common pitch shaft | ASCS hydraulic and direct-servo behavior cannot be copied wholesale | Use Version B pin map. From 0.9.0 the servos are SG90 180° positional types, commanded to an angle with ramped speed and checked against the MPU6050 pitch. Preserve Version A as a documented future option. |
| No actual board schematic or manufacturer's board identifier | Flash size, USB auto-reset, LED, regulator and power routing are assumptions | Inspect purchased board, identify module and board revision, and record power/reset test results. |
| GY-521 breakout electrical implementation unspecified | A regulator between VCC and the die may drop voltage. Pull-ups may use an unexpected rail | Measure sensor supply and bus-high voltages, inspect regulator/pull-ups and confirm reliable 0x68 communication. The chip VDD specification is 2.375-3.46 V. |
| AD0 has no explicit external connection | Address is dependent on breakout bias | Verify stable LOW and 0x68 identity. Document any added bias in a revised schematic. |
| IMU orientation lacks axis arrows or sign definitions in the schematic | Pitch/roll sign can be reversed or exchanged | Define mounting axes, use known-angle fixtures and compare both signs before motion testing. |
| Actuator rail has no voltage, current or contact feedback | GPIO4 cannot prove actuator power was removed or a servo moved | Report switch sense separately from actual output/rail state. Add measurement hardware if rail feedback is required. |
| DPST pole relationship and DC interruption rating are unverified | Sense and power contacts may not operate as assumed | Continuity-test each pole, then measure loaded interruption with constrained mechanism. |
| Capacitor lies downstream of SW1A | Stored charge can briefly sustain servo rail after opening | Measure decay and residual motion, then design discharge control if the measured stop behavior is unacceptable. |
| 5 V 2 A supply and two servos have no measured current budget | Startup, stall or opposing torque may cause rail collapse or heating | Measure simultaneous startup and constrained-load currents, voltage droop and thermal behavior. Size supply, wire and protection from those results. |
| Two opposed servos share one shaft | Neutral offset or reversed mapping can create opposing torque | Verify each servo individually, measure neutral and pulse endpoints, then trim the coupled assembly under current monitoring. |
| Breadboard and jumper power distribution | Contact resistance and transient ground shifts are unspecified | Validate conductor/contact ratings and use a suitable actuator power distribution assembly for the tested current. Keep return currents away from logic paths. |
| No pulse-width range, speed, controller gains or servo stall-current datasheet | Drawing angles alone cannot define safe physical actuator commands | Characterize actual servos with constrained fixtures. Record endpoints, slew rate and load limits. |
| Sensor measures gravity plus motion acceleration | Attitude can be corrupted during acceleration or vibration | Validate stationary calibration and dynamic filtering with the intended rig. Keep physical actuator enabling dependent on that validation. |

The voltage, address and GPIO cautions above are informed by the component manufacturers, while the breakout-specific items remain unresolved. [MPU6050 product specification](https://product.tdk.com/system/files/dam/doc/product/sensor/mortion-inertial/imu/data_sheet/mpu-6000-datasheet1.pdf) [ESP32-WROOM-32 datasheet](https://documentation.espressif.com/esp32-wroom-32_datasheet_en.html)

## Version A assessment

The older A-E1 uses the same IMU, switch and servo GPIOs, then assigns GPIO32 to left lift, GPIO33 to right lift, GPIO25 to left lower and GPIO26 to right lower. R385 lift pumps use the switched 12 V rail. Mini lower pumps and SG90 servos use the LM2596 output set to 5 V. ULN2003 channels 1 and 2 are paralleled for the left R385, channels 3 and 4 for the right R385, and channels 5 and 6 sink the lower pumps. COM pin 9 is connected to +12V_SW. The drawing requires lift PWM at most 80 percent with a run-time limit, and on/off-only mini pumps.

The ULN2003 specification permits output paralleling and rates each individual output at up to 500 mA under specified conditions. The package shares thermal and common-emitter constraints. Its common-cathode clamp diodes and 2.7 kohm input resistors must be considered in the complete circuit. These facts do not establish the proposed R385 arrangement's current or thermal margin. The project contains no measured startup/stall current, simultaneous-channel dissipation, 3.3 V drive validation or enclosure temperature evidence. [Texas Instruments ULN2003A documentation](https://www.ti.com/product/ULN2003A)

Before any Version A activation, verify current sharing, input drive, collector voltage drop, package temperature, clamp current paths, transients and supply recovery for every pump combination. The single COM rail serves inductive loads supplied from both 12 V and 5 V. Its behavior during PWM, rail collapse and switch opening requires explicit analysis and measurement. A separate, correctly rated driver and flyback path for each supply domain is a proposed redesign option, subject to component selection and validation.

The hydraulic plan estimates friction, pump curves and stopped-pump leakage. It assumes the plungers hold position through friction after power removal. No limit switch, travel sensor or independent bottom-stop detection is drawn. Time integration cannot prove position or homing. A measured travel/limit strategy and a mechanical support strategy are required before powered hydraulic operation. The existing A-H1 criteria call for a 100 g load to rise at least 5 mm/s, lower at least 2 mm/s and creep less than 5 mm in five minutes with pumps off. Those criteria remain unperformed. Water containment and electrical separation also require a physical bench review.

Version A therefore remains an archived hardware proposal. The software targets Version B. Up to 0.7 its actuator outputs were inhibited; from 0.8.0 the servos are driven under firmware interlocks (SG90 180° positional servos since 0.9.0) ([safety assessment](../SAFETY_ASSESSMENT.md)).

## Checks performed and physical acceptance record

On 12 November 2026, the existing source netlist checker was executed with `python -B plan/source/sheets_schematic.py`. It reported `A-E1 nets 18 pins 57 OK` and `B-E1 nets 9 pins 26 OK`. These counts cover its internal drawing/net model. The final B-E1 PDF text was extracted and its complete rendered page visually inspected. Pin allocation, switch polarity, power arrangement and servo type agreed with the source definitions. No soldered circuit, device connection, firmware upload, sensor sample, voltage measurement or motion test was performed for this assessment.

Before enabling any physical motion, record the following with a qualified independent reviewer and a constrained bench rig. Items 1–4 and 7 are laid out as steps B1–B12 in the printable [Phase B bench sheet](../bench/PHASE_B_BENCH_SHEET.pdf). The SG90 servo checks are steps B13–B18 on the same sheet. Items 5–6 need the constrained fixture.

1. Actual board and sensor identifiers, schematics, wiring continuity and all rail voltages.
2. Switch pole continuity, fail-open behavior, loaded rail interruption and residual capacitor discharge.
3. USB detach/reconnect power behavior and auto-reset behavior.
4. IMU identity, mounting axes, calibration stability, known-angle checks, absent-device behavior and recovery.
5. Each servo's current, neutral, pulse endpoints, direction and safe travel under the actual load.
6. Coupled-shaft alignment, balance, current, clearances and support following power interruption.
7. Firmware reset, watchdog and communication-loss behavior with actuator signals observed on an oscilloscope or logic analyzer.
8. Independent review of any implementation that would enable physical actuator pulses.

The delivered firmware's supported hardware functions are monitoring, switch-state acquisition, diagnostics and device-owned execution. Any simulated actuator commands remain labeled as simulation. Flight deployment requires an independently engineered and validated physical system beyond the evidence in these tabletop plans.
