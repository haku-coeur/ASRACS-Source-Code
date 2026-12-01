# ASRACS Version B servo rig firmware (0.9.0)

`ASRACS_ESP32/ASRACS_ESP32.ino` is the complete single-file sketch for a classic ESP32 WROOM-32 DevKit using Espressif Arduino core 3.3.12. It contains all ASRACS declarations and implementations; the only includes are Arduino/core and C++ standard libraries. Open that folder in Arduino IDE, select **ESP32 Dev Module** and compile. No extra library is needed.

> **This firmware drives the servos.** Read [the safety assessment](../docs/SAFETY_ASSESSMENT.md) §6 and do the [bench sheet](../docs/bench/PHASE_B_BENCH_SHEET.pdf) before uploading to a rig with servo power connected. Nothing in this release has run on hardware.

Rebuild the single sketch from its source modules with `python scripts/generate-single-sketch.py`, or check that it is current with `python scripts/generate-single-sketch.py --check`. The generated header lists a SHA-256 hash for every source file. `scripts/build-firmware.ps1` generates and compiles the single sketch, placing its binaries in `builds/esp32-single/bin`. Use `-Modular` to compile the modular sketch into `builds/esp32/bin` instead. Both use `esp32:esp32:esp32`; the purchased board and upload settings remain to be confirmed.

## What it does

- Reads a GY-521 (MPU6050) at 0x68 over GPIO21/22, and the active-low switch sense on GPIO4.
- Drives two SG90 180° positional servos on GPIO27 (left) and GPIO13 (right) with the core's LEDC PWM at 50 Hz and 16 bits (0.31 µs per step), channels 2 and 3. To release a servo it calls `ledcDetach()`, then holds the pin OUTPUT LOW.
- Speaks rig protocol v6 at 115200 baud ([PROTOCOL.md](../docs/PROTOCOL.md)): `D` telemetry at 20 Hz, the `W` servo calibration report, and the `R,2` RAM log.
- Lights the GPIO2 LED while armed and healthy; off when killed or faulted.
- Reads the MPU6050 at 100 kHz with a 50 ms I²C timeout. After five failed reads in a row it cuts the servos, latches an IMU fault, clocks SCL 16 times to free the bus and re-initializes the sensor.
- Logs the reset reason (`N,reset,…`) at boot.

It has **no flight model**. The dashboard's browser engine flies the aircraft and sends a target pitch (`S`). The rig moves the model there and reports the measured pitch.

## Modules

| Module | Role |
| --- | --- |
| `config.h` | Pins, loop and telemetry timing, I²C settings, IMU mounting (nose axis and signs) |
| `core` | Switch debounce, arming, IMU state machine, complementary filter (from ASCS `imu.cpp`), IMU calibration, LED rule, IMU axis mapping |
| `servo_drive` | Servo positioning, servo calibration, interlocks and faults. Portable C++, tested natively. |
| `protocol` | Bounded, strict command parser |
| `imu` | Checked MPU6050 acquisition with re-init back-off |
| `storage` | Versioned, CRC32-protected NVS records for IMU and servo calibration |
| `flight_log` | 256-row RAM log |
| `hal` | Safe pin start-up, switch read, status LED, LEDC servo PWM, `servoOff()`, and `servoPulse()`: the **only** code that attaches or writes a servo |
| `asracs.ino` | 100 Hz scheduler, telemetry, commands, 3 s task watchdog |

## Servo control: SG90 180° positional servos

`servo_drive.cpp` commands an **angle**: each servo's pulse = its level pulse + direction × µs per degree × pitch. Both servos get the same pitch, so correctly calibrated servos agree on the shaft.

- **Ramping sets the speed.** The SG90 moves at its own full speed, so the commanded angle is moved toward the target at the ramp speed (1–60 °/s, 15 at boot, `G`).
- **Soft start.** The first commanded angle when the signals come on is the measured pitch: no snap.
- **Holding** keeps the signal on; **READY** (no fresh target), killed or faulted removes it (limp).
- **Tracking check:** STALL if the model is more than 6° from the commanded angle for 1.5 s once settled.
- Limits: targets ±30°, trip at ±32°, 500 ms target timeout.

## Calibrations

- **IMU (`C`):** switch **open**, so the servos have no power. 200 still samples over about 2 s.
- **Servos (`BENCH_CAL_UNCOUPLED[,id[,mode]]`, never at boot):** switch **closed** and armed, IMU ready, model within ±20° of level. Moves the model 6° up and down from where it is, measures each servo's level pulse, µs per degree and direction, then returns it. The modes are:
  - 0 (default): both servos with both horns on
  - 1 / 2: left only / right only, with the other horn off the dowel, for a shaft where one servo cannot turn the other
  - 3: pair check with both horns on, after 1 and 2 (verifies only)

  The rig moves only once both servos are known.

Both are saved to NVS. An invalid record leaves that calibration missing, and the dashboard asks for it.

## Tests

```powershell
& ./scripts/test-firmware.ps1
```

Runs the core suites and the servo suites (`firmware/tests/servo_test.cpp`) against a simulated pair of positional servos with offset level pulses, different gains and mirrored mounting. These tests show the controller logic is consistent. They do not show how real SG90 servos behave, which needs the bench sheet.
