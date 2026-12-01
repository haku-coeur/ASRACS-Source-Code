# Troubleshooting

| Symptom | Check and recovery |
|---|---|
| Local page does not open | Confirm Node is installed, run from the project root, inspect the printed URL and server error. A port already in use needs the documented alternate port or closing the other process. |
| Hardware connection unavailable | Use Chrome/Edge on localhost. Ensure browser serial support, a data-capable USB cable, correct CH340 driver and an enumerated device. |
| Port is busy or fails to open | Close Arduino Serial Monitor and other serial clients. Disconnect the app session, then reconnect through the port picker. |
| Identity rejected | Confirm the ESP32 is running ASRACS 0.8.1 firmware (`I,ASRACS,4,B,…,SERVO360`). Boards with 0.8.0 (protocol v3) or 0.7 (protocol v2) firmware are refused: reflash. |
| Telemetry becomes stale | Check device power/cable and serial errors. Old values remain invalid until a fresh compatible device snapshot arrives. |
| Device resets when connecting | Inspect the board's USB-UART DTR/RTS auto-reset circuit. Verify the independent power arrangement and observe reset reason during bench testing. |
| Sensor fault | Verify GPIO21/22, shared ground, actual sensor rail, pull-ups, AD0 bias and 0x68 identity. Keep actuator power killed while diagnosing. |
| IMU calibration fails or is refused | Open the switch (IMU calibration needs it open) and keep the model level and still for the whole interval. Inspect vibration, acceleration magnitude, mounting and communication errors. |
| Pitch/roll sign is wrong | Compare the documented sensor convention with actual axis arrows. Establish a known-angle fixture and update mounting configuration only after review. |
| Switch remains killed | Confirm GPIO4 pull-up behavior and sense-pole continuity. A disconnected lead reads killed. Check the actual pole terminals against B-E1. |
| Switch reads enabled but rail is off | The sense contact and power contact are distinct. Measure the actuator rail and check wiring. The firmware has no voltage sensor. |
| Controller stops on USB removal even with DC plugged in | B-E1 routes J1 to the servo rail and USB to the ESP32. Validate the proposed controller branch from existing J1 and USB power isolation in the hardware reference. |
| Servos do not move | Read the System panel. **Standby**: the switch is open. **Setup required**: calibrate the servos, or the switch was closed at power-up (open it once to arm). **Servos stopped**: press Resume servos. **Servo fault**: read the fault, open the switch to clear it. **Fault**: the IMU is invalid or uncalibrated. Check the 5 V servo rail and that the LED is on. |
| `fatal error: ESP32Servo.h: No such file` | You are compiling a sketch older than this one. Use the current `ASRACS_ESP32.ino`, which needs no servo library. |
| Servo calibration refused: "a servo has not been measured yet…" (`NEAR_LEVEL`) | First calibration of a servo: its direction is unknown, so the model must start within ±3° of level. Open the switch, turn the model level by hand (watch Pitch · IMU), close the switch, retry. |
| Calibration snapped the model the wrong way and stopped with INTERRUPTED or TRAVEL | Firmware before the level-start fix (23 Nov 2026) attached an unmeasured servo at the current angle with a guessed direction. Upload the current `ASRACS_ESP32.ino`. |
| Servos do not move at all when calibrating (no twitch, no hold) | Firmware built between the PWM-resolution fix and the LEDC rewrite on 23 Nov 2026 produced no pulses. Upload the current `ASRACS_ESP32.ino`. |
| Servo fault "IMU fault" | Five MPU6050 reads failed in a row. Check SDA/SCL (GPIO21/22), the GY-521 supply and the ground. Open the switch to clear it. |
| "IMU calibration failed: …" | The event log gives the reason. MOTION / TILT_MOVED: put the model on a solid surface and keep clear of it for 2 s. GYRO_OFFSET above 20 °/s or GRAVITY off: the chip may be faulty. SAMPLE_GAP / BAD_SAMPLE: check SDA/SCL wiring. |
| "MPU6050 does not answer on 0x68 or 0x69" | Check SDA (GPIO21), SCL (GPIO22), VCC, GND and that no wire touches AD0. |
| `E,0,VERB` after typing `A` | Servo calibration only starts with `BENCH_CAL_UNCOUPLED`. |
| Servo calibration refused | SWITCH: close the switch. ARM: open it once, then close. IMU: calibrate the IMU first. LEVEL: bring the model within ±20° of level. PAIR: run left only and right only before pair speed. BUSY: a calibration is already running. |
| Servo calibration faults | TRAVEL: the model swung more than 12° (a horn far off-centre: refit it level at 1.5 ms). NO_STOP: level pulse outside 1000–2000 µs (refit the horn one spline tooth closer to level). NO_ROTATION: the shaft did not move (horn off, no servo power). AXIS: implausible response, or the pair check found the servos disagree (a horn slipped). INTERRUPTED: switch, IMU or model moving. STALL: it could not return to the start. |
| Servo jumps when the signal comes on | The first commanded angle is the measured pitch, so a jump means the calibration is off or missing: recalibrate. Before calibration, fit the horns close to level. |
| Servos buzz or strain while holding | They disagree about the angle (a horn slipped, or a stale calibration): run left only, right only, then Check pair. |
| Model moves too fast or too slow | Change **Ramp speed** in Settings (1–60 °/s). The SG90 itself always runs at full speed; the rig steps the angle at this rate. |
| Rig stops a moment after the browser freezes | Expected: the rig drops a target older than 500 ms. |
| Stick does nothing | Read the line under it. "Parked": press Arm (Demo). "Paused until the rig is ready": see the System panel (Connected). |
| Altitude or airspeed differs from a real instrument | Those channels are explicitly educational virtual quantities. The hardware has no airspeed or altitude sensor. |
| A command times out | Its acknowledgement may have been lost. Press Refresh rig state before retrying a calibration. |
| Firmware core unavailable during build | Install the pinned Espressif core, confirm Arduino data-directory selection, and read the retained compiler log. |

For an unresolved issue, retain the dashboard log, active data source, device identity/boot ID, current switch/sensor states, firmware build hash and exact steps. Physical measurements should be attached to the hardware validation record.
