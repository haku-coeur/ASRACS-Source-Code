# Flight physics research and validation report

Release 0.7.0, 12 November 2026, with a 0.8.0 note. Companion to [FLIGHT_PHYSICS.md](FLIGHT_PHYSICS.md), which describes the model; this report says how far each part has been checked.

> **0.8.0 (18 November 2026).** The ESP32 no longer runs a flight model. The C++ port (`flight_physics.cpp`, `envelope.cpp`) and the parity script were removed, so the JS engine in `simulation/` is the only implementation. It runs in Demo and in Connected mode alike. The C++ and parity results below are kept as 0.7 evidence and no longer describe shipped code; the JS results still apply unchanged.
>
> In Connected mode the engine is **hardware-in-the-loop**. Its attitude dynamics (P16) produce a pitch command. The rig's measured MPU6050 pitch replaces the modelled pitch in the point-mass equations (P6), the AoA solution (P9) and the envelope (P15). Bank stays modelled. The flight therefore reacts to what the model on the dowel actually did, servo lag included (at most 15 °/s by default). This coupling is tested against a rig stand-in (`tests/connected-mode.test.mjs`) but has not been run on hardware. P13 and P14 (the attitude filter) remain firmware code.

## What "validated" means here

Up to 0.7 ASRACS ran one generic fixed-wing model in two places: the ESP32 (`firmware/asracs/flight_physics.cpp`, float32) and the browser Demo (`simulation/flight-physics.js`, float64). From 0.8 only the browser copy exists, used in both modes. Its 1,000 kg / 15 m² / AR 8 profile is an illustrative assumption. It is not MQ-9 data and was never fitted to any aircraft.

The checks below establish three different things, and the matrix keeps them apart:

- **Equation verified**: the code computes the stated equation correctly (dimensions, signs, numerics), shown by an executed test.
- **Reference-consistent**: the model's behaviour agrees with a published closed-form result or table for the same idealisation (for example the Lanchester phugoid).
- **Assumption**: a coefficient or law chosen for teaching. It is plausible but has no data behind it.

No item is validated against a real aircraft, flight test or wind tunnel. Passing tests and plausible plots do not change that.

## Validation matrix

Test files: [`tests/physics-validation.test.mjs`](../tests/physics-validation.test.mjs) (JS), [`firmware/tests/core_test.cpp`](../firmware/tests/core_test.cpp) (C++), `scripts/native-parity.mjs` (C++ vs JS; removed in 0.8.0 with the C++ model, results kept as 0.7 evidence).

| # | Equation / algorithm | Location | Expected behaviour | Reference | Verification method | Status |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | ISA troposphere: T = 288.15 − 0.0065 h; p = p₀(T/T₀)^(g/RL); ρ = p/(RT) | `density()`, `airDensity()` | ρ falls monotonically; 1.225 kg/m³ at sea level | 1976 U.S. Standard Atmosphere [1] | Compared with tabulated ρ at 0, 1, 2, 3 km [2]: all within 0.2% (C++ and JS) | Equation verified; reference-consistent |
| P2 | q = ½ρV² | `evaluate()`, `forces()` | Pa from kg/m³ and m/s | NASA Glenn lift equation [3] | Recomputed at 100 kt sea level | Equation verified |
| P3 | L = qSC_L, C_L = C_L0 + a·α (a = 0.08/°) | same | Linear below stall | NASA Glenn [3] | Equation test. Slope checked for plausibility against the finite-wing estimate a = a₀/(1 + a₀/(π e AR)) = 0.084/° for a₀ = 2π/rad | Equation verified; **coefficients are assumptions** |
| P4 | D = qSC_D, C_D = C_D0 + C_L²/(π e AR) | same | Parabolic drag polar | NASA Glenn induced drag [4] | Equation test to 1e-12 | Equation verified; **coefficients are assumptions** |
| P5 | Post-stall: C_L falls 65% over 20° beyond 15°; C_D rises up to +0.4 | `evaluate()`, `coefficients()` | Lift loss and drag rise beyond the critical AoA | None (illustrative) | Bounded-output test only | **Unvalidated assumption** (see L4) |
| P6 | Point mass: dV/dt = (T − D − W sin γ)/m; dγ/dt = (L cos φ − W cos γ)/(mV); dh/dt = V sin γ | `step()`, `stepFlight()` | Trim is steady; level turn holds altitude | NASA Glenn forces in a climb [5] | Trim held 30 s (L = W and T = D within 1 N). 45° and 60° level turns hold γ within 0.05° | Equation verified |
| P7 | Phugoid of P6 at constant α | same | Period π√2·V/g; damping ζ ≈ 1/(√2·L/D) | Lanchester approximation [6] | 90/120/150 kt cases: period within 2% (90 kt: 20.92 s vs 20.98 s). ζ within 15% (0.061 vs 0.065) | Reference-consistent |
| P8 | Numerical integration: semi-implicit Euler, ≤ 10 ms substeps | same | Converged, deterministic, cadence-independent | — | Independent RK4 at 1 ms over 30 s: within 0.3 kt, 0.3°, 10 ft. Fixed substeps make results independent of call cadence | Numerically verified for the tested envelope |
| P9 | **AoA, zero sideslip**: sin γ = cos α sin θ − sin α cos φ cos θ | `angleOfAttack()` (C++, JS) | α = θ − γ wings level; tan α = tan θ / cos φ at γ = 0 | Standard flight-path kinematics | Independent 3-2-1 direction-cosine construction over pitch × bank × AoA grids (JS 14 × 13 × 13, C++ 14 × 9 × 11 cases): JS within 1e-9°, float32 C++ within 0.01°. Unsolvable cases flagged, not hidden | **Corrected in 0.7**, now equation verified |
| P10 | n = L/W; level turn needs n = 1/cos φ | `evaluate()`, `forces()` | √2 at 45°, 2 at 60° | FAA PHAK ch. 5 [7] | Steady-turn tests | Equation verified |
| P11 | V_s = √(2W/(ρSC_Lmax)); V_s,n = V_s√n | `stallSpeedKt`, `turnStallSpeedKt` | 53.7 kt at sea level; 41% higher at 60° bank | FAA-H-8083-3C ch. 5 [8] | Ratio √2 checked exactly | Equation verified; reference-consistent |
| P12 | e = V²/2 + gh; de/dt = V(T − D)/m | `specificEnergy()` | Idle dissipates energy | Energy method | Finite difference within 2% | Equation verified |
| P13 | Complementary filter, 0.98/0.02 at 100 Hz | `Monitor::tick()` | Gyro short-term, gravity long-term; τ ≈ 0.49 s | ASCS `imu.cpp` lineage | Rest with ±0.02 g / ±0.5°/s uniform noise: attitude error < 0.5° over 30 s | Verified in simulation only |
| P14 | Euler kinematics: θ̇ = q cos φ − r sin φ; φ̇ = p + tan θ (q sin φ + r cos φ) | `Monitor::tick()` | No pitch drift in a banked turn | Standard rigid-body kinematics | 30° bank, 10°/s turn: pitch held within 0.2°. The old body-rate method settles 2.45° off | **Corrected in 0.7**, verified in simulation only |
| P15 | Envelope monitor | `envelope.cpp`, `envelope.js` | Thresholds and hysteresis below | See [Envelope limits](#envelope-limits) | Unit tests per bit. Low-speed scenario: caution leads stall by ≥ 2 s. 600-sample C++/JS parity: identical | New in 0.7; logic verified; **limits are generic** |
| P16 | Demo pitch/roll moments, inertia, rate damping | `stepAttitude()` | Bounded, damped response | MSFS SDK concepts [9] | Existing sign/limit tests | **Unvalidated tuning** |
| P17 | Native vs JS force model | both | Same equations, float32 vs float64 | — | 10-field vector after 1 s at 15° bank within tolerance | Verified |

## Corrections made in 0.7

1. **AoA in banked flight (P9).** Before 0.7, both implementations used α = θ − γ at every bank. With attitude prescribed by the IMU, that understates AoA by roughly 1/cos φ: half the true value at 60° of bank. Lift was understated and stall warnings arrived late in turns, which is where accelerated stalls happen. The replacement is the zero-sideslip relation above. It reduces exactly to the old formula wings level. At γ = 0 it equals the ASCS expression atan(tan θ / cos φ).
2. **Hazard logic was not physics-driven.** The firmware's warning and recovery labels used *pitch − configured γ*, a number typed in from the dashboard, even though the onboard model was integrating its own flight path. All advisories now come from the model's envelope flags.
3. **Gyro propagation (P14).** Body rates were integrated as if they were Euler-angle rates. That is wrong once banked, and the error grows with yaw rate.
4. **Mounting correction limit.** Level offsets are removed by subtracting angles, which is a small-angle method. Stored calibrations beyond ±15° (previously ±45°) are now refused as a mis-mounted sensor.

## Envelope limits

| Flag | Threshold | Basis | Status |
| --- | --- | --- | --- |
| STALL | \|α\| ≥ 15° (clear < 14°) | The profile's critical AoA. The FAA notes a stall is exceeding the critical AoA "at any airspeed, at any attitude" [8] | Generic |
| STALL_WARNING | α ≥ 12° (clear < 11°) | 3° margin, as in ASCS. Small-aircraft certification historically required stall warning 5–10 kt above stall; at 54 kt that is roughly 10–20% of V_s, about the margin 12°/15° gives | Generic; margin not certified |
| LOW_SPEED | V < 1.1 × V_s × √(1/cos φ) | Stall speed scaled for the load factor a level turn at the current bank needs [8] | Generic |
| OVERSPEED | V > 200 kt | The model's own maximum level speed at full thrust is about 201 kt at sea level. The former Part 23 relations (V_C ≤ 0.9 V_H, V_D ≥ 1.25 V_C, V_NE ≤ 0.9 V_D) put V_NE near V_H | Generic; derived from the model |
| LOAD_HIGH / LOAD_LOW | n > +3.8 / n < −1.52 | Former 14 CFR 23.337, normal category: n ≥ 2.1 + 24,000/(W + 10,000) = 4.07 for W = 2,205 lb, "need not be more than 3.8"; negative ≥ 0.4 × positive [10] | Regulation-sourced; the generic aircraft has no structure |
| PITCH_UPSET | θ > +25° or θ < −10° | FAA upset parameters [8] | Reference definition |
| BANK_UPSET | \|φ\| > 45° | FAA upset parameters [8] | Reference definition |

Part 23 was rewritten as performance-based rules by Amendment 23-64 (2017). The load-factor formula is quoted from the 2011 edition as a well-documented design value, not as current certification text.

## Dimensional consistency

All kinematics run in SI; public values convert at the boundary (1 kt = 0.514444 m/s, 1 ft = 0.3048 m, 1 ft/min = 0.00508 m/s). Checked terms: q [Pa] = ½ ρ [kg/m³] V² [m²/s²]; L, D [N] = q [Pa] × S [m²] × C [–]; dV/dt [m/s²] = force [N] / m [kg]; dγ/dt [rad/s] = force [N] / (m [kg] × V [m/s]); dh/dt [m/s] = V sin γ; e [J/kg] = V²/2 + g h; de/dt [W/kg] = V (T − D)/m. The lift slope is per degree by declaration and is applied only to α in degrees. Trigonometry uses radians internally.

## Applicable envelope and limitations

| Item | Range | Notes |
| --- | --- | --- |
| Speed | 0–300 kt (clamped) | Attached-flow results are meaningful above about 1.1 V_s (≈ 60 kt). Below 5 m/s the path rate uses a speed floor |
| Altitude | 0–10,000 ft (clamped) | Troposphere only. Geometric altitude is used as geopotential (< 0.05% density error at 3 km) |
| Attitude inputs | pitch −30°..45°, bank ±60° | Clamped and flagged (diagnostic 16) |
| Path angle | ±85° | Clamped; outward path zeroed at the altitude bounds |

Limitations:

- **L1. Prescribed attitude.** On the ESP32 the IMU *is* the aircraft attitude, so the model has no pitch or roll dynamics of its own. The point-mass equations then turn any rig attitude into a flight path.
- **L2. Three degrees of freedom only.** No heading, sideslip, side force, yaw, horizontal position, wind or turbulence. Bank only tilts lift. The bank angle stands in for the velocity-axis bank, which is exact only for small α and γ.
- **L3. Thrust along the velocity vector.** The T sin α component is neglected, which is small below about 10°.
- **L4. Post-stall is illustrative.** No lift hysteresis, no nose-down pitch break, no wing drop, no spin. With attitude held, AoA keeps growing after a stall; a browser run reached 67° within about 10 s. Do not interpret post-stall numbers.
- **L5. No ground model.** Altitude 0 is a clamp. The Demo latches "ground contact"; the ESP32 latches LANDING at ≤ 100 ft.
- **L6. No measured airspeed, altitude or AoA.** Every envelope flag except PITCH and BANK comes from virtual speed and altitude. PITCH and BANK use measured IMU attitude.
- **L7. A single IMU.** It cannot separate sustained acceleration from tilt; gyro-only continuation is limited to 250 ms. A plausible in-range sensor fault is not detectable without redundancy.
- **L8. Unvalidated parameters.** All profile coefficients are generic. The demo attitude dynamics are tuning values.

## Scope relative to a 6-DOF simulation

A six-degree-of-freedom model (body-axis force and moment equations with an inertia tensor, stability and control derivatives, and quaternion or Euler propagation) would need aerodynamic derivatives, mass properties, CG and aerodynamic-centre locations. Neither the rig nor the MQ-9 appearance model provides them. Without those data a 6-DOF model would add equations, not evidence, so the 3-DOF point mass with measured attitude is the defensible choice for this hardware. Euler angles are adequate because the attitude stays far from ±90° pitch (`tan θ` is limited to ±85°); quaternions would only be needed for all-attitude operation. Static stability, CG/AC margins and dynamic modes other than the phugoid are not represented and should not be inferred from the dashboard.

## References

1. NOAA, NASA, USAF, *U.S. Standard Atmosphere, 1976*, NASA-TM-X-74335. <https://ntrs.nasa.gov/citations/19770009539>
2. Engineering ToolBox, *U.S. Standard Atmosphere* (tabulated SI values, used for the 1/2/3 km check). <https://www.engineeringtoolbox.com/standard-atmosphere-d_604.html>
3. NASA Glenn Research Center, *The Lift Equation*. <https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-equation-2/>
4. NASA Glenn Research Center, *Induced Drag Coefficient*. <https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/induced-drag-coefficient/>
5. NASA Glenn Research Center, *Forces in a Climb*. <https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/forces-in-a-climb/>
6. MIT OpenCourseWare 16.01, *Phugoid* notes (ωₙ = √2 g/V₀, ζ = 1/(√2 L/D)). <https://ocw.mit.edu/courses/16-01-unified-engineering-i-ii-iii-iv-fall-2005-spring-2006/4e932d24f9d4b17918820220ce1bd11e_phugoid.pdf>
7. FAA, *Pilot's Handbook of Aeronautical Knowledge*, ch. 5. <https://www.faa.gov/regulationspolicies/handbooksmanuals/aviation/phak/chapter-5-aerodynamics-flight>
8. FAA, *Airplane Flying Handbook* FAA-H-8083-3C, ch. 5 (upset parameters; critical AoA; 60° bank → 2 g → stall speed about 41% higher).
9. Microsoft Flight Simulator SDK, *flight_model.cfg*. <https://docs.flightsimulator.com/msfs2024/retail/content-configuration/cfg-files/flight_model.cfg/>
10. 14 CFR 23.337, 1 January 2011 edition. <https://www.govinfo.gov/content/pkg/CFR-2011-title14-vol1/pdf/CFR-2011-title14-vol1-sec23-337.pdf>
