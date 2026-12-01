# Flight physics technical report

Equation-by-equation validation, references and the validation matrix are in [PHYSICS_VALIDATION.md](PHYSICS_VALIDATION.md).

ASRACS starts the same generic fixed-wing force model on the ESP32 and in the browser Demo. The ESP32 uses calibrated bench pitch and roll as prescribed attitude inputs. The browser computes its own attitude response. The final plan's MQ-9 is visual geometry. The tabletop rig has no airspeed, altitude or angle-of-attack sensor and no verified aircraft aerodynamic coefficients.

The model uses the lower layer of the [1976 U.S. Standard Atmosphere](https://ntrs.nasa.gov/citations/19770009539). Temperature falls with altitude, pressure follows the hydrostatic relation, and density follows the ideal gas law. Dynamic pressure is `q = ρ V² / 2`, where `ρ` is density and `V` is true airspeed. Lift and drag are `L = q S CL` and `D = q S CD`. The drag polar adds induced drag `CL² / (π AR e)` to the baseline drag coefficient. [NASA lift and drag](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-to-drag-ratio/), [NASA induced drag](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/induced-drag-coefficient/).

The model resolves forces into the direction of air-relative velocity and the normal to it in a vertical plane. Positive pitch raises the nose, positive `γ` climbs, and bank `φ` projects lift through `cos φ`. Position and heading in the horizontal plane are absent. The integrator uses metres, seconds, radians and newtons internally for kinematics, and uses degrees for its declared lift curve. Public values convert with `1 kt = 0.514444 m/s` and `1 ft = 0.3048 m`.

```text
dV/dt = (T − D − W sin γ) / m
dγ/dt = (L cos φ − W cos γ) / (m V)
dh/dt = V sin γ
sin γ = cos α sin θ − sin α cos φ cos θ      (zero sideslip; solved for α)
      → α = θ − γ wings level; tan α = tan θ / cos φ when γ = 0
dh/dt × 60 / 0.3048 = vertical speed in ft/min
specific mechanical energy = V² / 2 + g h
```

A bank tilts lift and reduces its contribution in the plane of motion. With a prescribed attitude, the same bank also raises the angle of attack for a given pitch and path: at 60° of bank an 8° pitch on a level path is a 15.7° AoA, not 8°. Versions before 0.7 used `α = θ − γ` at every bank and so understated AoA in turns by roughly 1/cos φ. Load factor is the ratio of lift to weight. The lift curve rises with AoA up to an illustrative critical angle and loses lift past it, with additional drag in the stalled region. This represents the FAA distinction between critical AoA and an airspeed at a particular load factor. [NASA forces in a climb](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/forces-in-a-climb/), [FAA aerodynamics of flight](https://www.faa.gov/regulationspolicies/handbooksmanuals/aviation/phak/chapter-5-aerodynamics-flight).

## Scope and assumptions

The model assumes a mass of 1,000 kg, a wing area of 15 m², an aspect ratio of 8, an efficiency factor of 0.8, and maximum thrust of 3,500 N. Its lift curve uses a zero-angle coefficient of 0.2, a slope of 0.08 per degree, and a 15° stall threshold. Its zero-lift drag coefficient is 0.035. These are illustrative values. The virtual throttle scales thrust along the flight path. The motion is longitudinal, with bank included through the lift projection. It omits lateral position, heading dynamics, wind, aircraft-specific engine behavior, and a takeoff or landing model. An angle limit in the demo limits the virtual pitch command. The modeled AoA can still cross the limit as the flight path changes.

Semi-implicit Euler integration uses steps of at most 10 ms. The ESP32 clamps elapsed tick time to 1–50 ms and subdivides it to bound integration work after a late tick. The model limits airspeed to 0–300 kt, altitude to 0–10,000 ft, and the path angle to ±85°. The path-rate calculation uses a 5 m/s speed floor. At a vertical boundary the outward path angle is zeroed. The floor and clamps can change energy at a boundary. In the model's interior and above the speed floor, the force balance implies `dE/dt = V(T − D)/m`, so idle thrust removes energy through drag. See the tests for nominal trim, bank projection, idle energy, prescribed disturbance, boundaries and native/JS parity.

The ESP32 calculates specific energy and net specific power in its model state. Demo and Connected show those modeled quantities in kJ/kg and W/kg. Connected calculates the displayed values from the model sidecar's speed, height, thrust, drag and weight. The power indication is available during valid integration away from model bounds. Parked or stale state does not imply a measured rate of energy loss.

## Demo attitude response

The public Microsoft Flight Simulator SDK describes control-surface effectiveness, rotational inertia and rate damping as separate parts of aircraft response. ASRACS applies those concepts to its generic Demo. Sidestick attitude demand produces a bounded command, and airspeed and density determine dynamic pressure. An aerodynamic moment accelerates rotation, then the integrator advances the angular rate and attitude. Positive pitch raises the nose and positive bank lowers the right wing. [Microsoft Flight Simulator flight model reference](https://docs.flightsimulator.com/msfs2024/retail/content-configuration/cfg-files/flight_model.cfg/)

```text
Pitch moment = q S c [Cm_cmd u_pitch − Cm_rate (pitch_rate_rad_s) c / (2 V_ref)]
Roll moment  = q S b [Cl_cmd u_roll  − Cl_rate (roll_rate_rad_s)  b / (2 V_ref)]
Angular acceleration = moment / inertia
V_ref = max(V, 5 m/s)
```

`u_pitch` and `u_roll` are dimensionless, limited to ±1. The Demo uses generic reference lengths `c = 1.5 m` and `b = 11 m`, pitch/roll inertias of 2,500 and 1,600 kg·m², command coefficients of 0.020 and 0.005, and rate damping coefficients of 4 and 0.25. These are explicit educational tuning assumptions. At zero airspeed, the aerodynamic command produces zero moment. At higher dynamic pressure, the same command can produce more initial angular acceleration. The 10 ms update preserves finite angle and rate bounds. The model couples the resulting pitch and bank to lift and drag through the longitudinal calculation.

## Using the model

Demo initializes at the 90 kt, 1,000 ft trim reference. **Arm** advances that simulation and **Park** pauses it. The horizontal airspeed tape sets virtual speed. Throttle scales thrust independently, and the sidestick requests virtual pitch and bank. Settings includes explicit starting conditions and steady trim. The 1 g stall reference estimates the speed at which maximum modeled lift balances weight. The stall indicator uses modeled AoA.

Ground contact pauses motion until a new starting altitude is entered or the engine is restarted. **From 0.8.0 the model runs only in the browser**, in Demo and in Connected mode. In Connected mode it takes the rig's measured pitch in place of its own and sends its pitch command to the rig ([architecture](ARCHITECTURE.md#connected-mode-loop)). The rest of this paragraph describes 0.7 firmware. On the ESP32 the scheduler initialized the model at boot and advanced it during ACTIVE. Kill, calibration and invalid IMU gate it; while gated, forces and AoA are re-evaluated for the current attitude without advancing time. The embedded model bounds the supplied attitude to pitch −30°..45° and bank ±60° and reports that condition. From protocol v2, firmware `T` carries the model AoA, load factor and envelope flags at 20 Hz. Firmware `M` supplies the model path, forces and confidence at 1 Hz. Demo CSV adds actual model path, force and ground-contact data to the recorded streams. See [wire formats and diagnostic thresholds](PROTOCOL.md) and the [validation report](PHYSICS_VALIDATION.md).

The Demo solves pitch and roll moments on independent axes. The bank projection does not solve side force, sideslip, heading, yaw, or a turn trajectory. On the bench, gyro rates are inputs to the attitude estimate. True airspeed is an internal model quantity. Measuring ground speed and wind would require position/velocity and an independent air-relative measurement. Atmospheric density is calculated from model height. The model has no sensed altimeter or pressure, aircraft-specific performance envelope, dynamics for takeoff/landing, propulsion failure classification, or turbulence field.
