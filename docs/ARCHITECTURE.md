# System architecture

Release 0.9.0. The ESP32 is a **servo rig**: it measures the model's pitch and positions it. The **browser flight engine** flies the aircraft. Demo and Connected run the same engine with the same flight controls, variables and physics. In Connected mode, what the engine does is acted out by the model on its dowel.

## Ownership

| Concern | Owner | Notes |
| --- | --- | --- |
| Physical switch, arming, servo interlocks, ±30° limit, 500 ms target timeout | ESP32 | Enforced every 10 ms whatever the host does |
| Pitch measurement (MPU6050 complementary filter) | ESP32 | The only measured flight quantity |
| Servo positioning and servo calibration | ESP32 (`servo_drive.cpp`) | Closed loop on measured pitch |
| Flight physics, AoA, envelope monitor, advisories, protection control law | Browser engine (`simulation/physics-device.js`) | Same code in Demo and Connected |
| Speed, altitude, throttle, bank, flight path, load factor | Browser engine | Virtual in both modes |
| Pitch | Engine in Demo; **rig IMU in Connected** | In Connected the engine's attitude dynamics produce a pitch *command*. The rig moves there, and the measured pitch drives the flight model. |

```mermaid
flowchart LR
  subgraph ESP32 rig
    SW[Switch sense GPIO4] --> MON[Monitor: switch, arming, IMU state]
    IMU[MPU6050 GPIO21/22] --> MON
    MON --> DRIVE[ServoDrive: interlocks, positioning, calibration]
    NVS[(NVS: IMU and servo calibration)] <--> MON
    NVS <--> DRIVE
    DRIVE --> PULSE[servoPulse: LEDC 50 Hz, 16 bit, channels 2/3]
    PULSE --> SL[SG90 180 left GPIO27]
    PULSE --> SR[SG90 180 right GPIO13]
    MON --> LED[Status LED GPIO2]
    DRIVE --> LED
    MON --> RAM[RAM log 256 rows]
    DRIVE --> RAM
  end
  POWER[Switch power pole] --> RAIL[5 V servo rail]
  RAIL --> SL
  RAIL --> SR
  DRIVE <-->|protocol v6: D, W, R / Q P C A S X G L| LINK[RigLink]
  subgraph Browser
    LINK -->|measured pitch, rig ready| ENGINE[Flight engine: physics, envelope, advisory]
    ENGINE -->|pitch command, 25 Hz| LINK
    STICK[Sidestick, throttle, settings] --> ENGINE
    ENGINE --> UI[Cockpit dashboard]
    LINK --> UI
    UI --> CSV[Recorder CSV]
  end
  CSV --> ANALYSIS[Flight Analysis, offline, from Settings]
```

## Connected-mode loop

1. The rig sends `D` at 20 Hz with measured pitch, switch and arming state, IMU state and servo state.
2. `RigLink` decides whether the rig will follow (`followReady`): telemetry fresh, switch closed and armed, IMU ACTIVE, servos calibrated, no fault, no calibration running, no dashboard Stop held.
3. The app hands the engine the measured pitch and that readiness (`setRigState`). The engine flies only while the rig is ready, and parks otherwise.
4. Each engine step integrates attitude dynamics from the stick and the protection control law, producing a **pitch command**. Speed, path, altitude, AoA, load factor and the envelope use the **measured** pitch. Bank stays virtual.
5. The app sends the command as `S` at most every 40 ms. The rig clamps it to ±30° and ramps the SG90s' commanded angle toward it at the ramp speed, holding the signal at the target.

If the browser stops, the rig stops 500 ms after the last `S`. If the rig stops reporting, the dashboard marks it stale after 1 s and parks the engine.

The model lags the command while the servos ramp (15 °/s by default). That lag is real and shows up in the AoA: the flight model sees what the model actually did, not what was asked.

## Rig states

| IMU state | Entered when | LED (GPIO2) |
| --- | --- | --- |
| KILLED | Switch open (immediate) | Off |
| CALIBRATING | `C` accepted while the switch is open | Off |
| SENSOR_FAULT | Switch closed but IMU invalid or uncalibrated | Off |
| ACTIVE | Switch closed, calibrated IMU valid | On, unless the drive is in FAULT |

| Drive state | Meaning | LED while ACTIVE |
| --- | --- | --- |
| OFF | Not armed, not calibrated, or an interlock is open | On |
| READY | Calibrated and allowed; no fresh target | On |
| MOVING / HOLDING | Following the target / at it with signals removed | On |
| CALIBRATING | Servo calibration running (`BENCH_CAL_UNCOUPLED`) | On |
| FAULT | Latched: TRAVEL, STALL, NO_ROTATION, AXIS, NO_STOP, INTERRUPTED, LIMIT, TIMEOUT, IMU | Off |

**Arming.** The rig arms once the switch has been seen open after power-up. Started with the switch open, which is the normal case, it arms on the first close. Started with the switch closed, for example after a watchdog reset during a run, it stays OFF until the switch is opened once (flag 1024). A rig that rebooted mid-run therefore never restarts the servos by itself.

**Calibrations.** The IMU calibration needs the switch **open**, so the servos have no power and the model must be still. The servo calibration needs it **closed**, so the servos have power. The model turns up to ±10° and returns. The two never run together. Since 0.8.1 the servos can also be calibrated one at a time (the other horn off the dowel) when one cannot turn the other, then together for the pair speed. The rig stays OFF until both servos are known.

Timing: 100 Hz scheduler, `D` at 20 Hz, a 32-byte serial parse budget per loop, TX space checked before every write (`drops` otherwise), and a 3 s task watchdog. Hardware timing and reset behaviour need bench measurement.

## Measurements and models

The MPU6050 is processed with the ASCS complementary filter, Euler-rate integration and explicit validation and calibration. Only pitch is used for flight. Roll is reported for diagnostics, because the rig cannot roll. Absolute heading and airflow angle of attack are not measured.

The browser engine (`simulation/flight-physics.js`, `envelope.js`, `advisory.js`, profile in `profile.js`) is documented in [the flight physics report](FLIGHT_PHYSICS.md) and validated in [the physics validation report](PHYSICS_VALIDATION.md). AoA is solved for zero sideslip from pitch, bank and the evolving flight path. Up to 0.7 the ESP32 ran a C++ port of this model. 0.8 removes it, so there is one implementation and no parity to maintain. The 0.7.1 source is archived in `baseline/ASRACS-0.7.1-baseline.tar.gz`.

## Connection and fault handling

The identity carries protocol version 6, variant `B`, the boot ID and capability `SERVO360`. The dashboard refuses anything else, including 0.7, 0.8.0 and 0.8.1 firmware. On connect it sends `Q`, waits for identity and a fresh `D`, and enables nothing before then. Commands are acknowledged by ID. A missing acknowledgement after 1.8 s is reported, and the user refreshes the state before retrying. A boot ID change clears all link state and parks the engine. **Stop servos** and Escape send `X` and hold the target stream until **Resume servos**. Leaving the page sends `X`.

## Dashboard

`dashboard/js/app.js` gathers state; `presentation.js` holds the pure display rules, with unit tests. The sidebar answers three questions.

- **System:** Disconnected, Initializing, Telemetry stale, Standby, Calibrating (IMU or servo step), Setup required (servos not calibrated, or not armed), Servos stopped, Fault / Servo fault, Degraded, or Active ("Rig follows the flight at up to 15°/s").
- **The state pill:** the engine's flight advisory, the same rules in both modes. It shows Standby, not Normal, while the flight is paused.
- **Flight envelope:** one chip per engine envelope bit.

In Connected mode the pitch readout is labelled "Pitch · IMU" and every other value "virtual". Settings → Rig has IMU calibration, servo calibration (stop points, dead bands, direction, gain and measured rates), Stop / Resume servos and the speed setting (5–30 °/s, default 15).

**Flight scenarios** (toolbar ▶ Scenario, between Calibrate and Record; `dashboard/js/scenarios.js`, after ASCS) script the engine's stick, bank and throttle from a trimmed start and save a CSV. They run in Demo and, with the rig Active, in Connected, where the rig acts them out; the runner never arms the rig.

`?rig=sim` swaps the serial port for `simulation/rig-simulator.js`. This JavaScript stand-in for the rig's visible behaviour exists for UI testing only. It is not a model of the servos.

## Aircraft visualization

The scene adapts the ASCS Three.js scene and renders an MQ-9 mesh exported from the plan's `mq9.py`. It is visual only. In Connected mode it shows the measured pitch and the virtual bank.

## Dependencies and packaging

- **Dashboard:** built-in Node HTTP serving with a strict CSP, browser APIs, and vendored Three.js 0.160.0. No CDN.
- **Firmware:** `firmware/ASRACS_ESP32/ASRACS_ESP32.ino` is generated from the modules in `firmware/asracs/` and compiles with the pinned Arduino ESP32 core 3.3.x (Wire, Preferences, task watchdog, LEDC). No other library is needed.
- **Native tests:** a pinned Zig C++ compiler or a compatible local C++ compiler.
