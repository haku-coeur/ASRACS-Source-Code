# ASRACS

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users and purpose

Local operators developing and evaluating the ASRACS educational aircraft rig. The dashboard monitors a device-owned state and supports explicit software simulation and calibration.

## Stack

Buildless HTML/CSS/ES modules with a local Node server and vendored Three.js. The dashboard copies the ASCS cockpit layout and scene as its base, adds ASRACS-specific UI in `asracs.css`, and uses Chrome/Edge Web Serial for hardware connection. The ESP32 firmware is delivered as a complete generated Arduino sketch alongside maintainable source modules.

## Confirmed commitments

The final servo-only ASRACS plan defines the rig and its MQ-9 visual model. The cockpit adapts the ASCS dashboard and its interactive aircraft scene. The supplied brief requires clear measured/simulated/unavailable distinctions, physical-switch precedence, standalone firmware and inhibited live actuator output pending independent validation. On 18 November 2026 the owner changed the last point for the tabletop model: MG90S 360 servos now set the model's pitch from the dashboard flight engine under firmware interlocks, with the hardware gates still open (`docs/SAFETY_ASSESSMENT.md`).

The current UI exposes Demo/Connected modes, ASCS-style instrument controls with deliberate commits, a Demo-only sidestick and switch, a read-only physical switch in Connected mode, virtual settings, calibration, recording and trend/events. Airspeed has a gauge with a horizontal tape in the same panel. Throttle is a vertical tape above the Airbus-style Demo sidestick. Both modes initialize their generic physics automatically. Flight Analysis handles playback, data integrity and provenance independently of the live cockpit.

The user confirmed the existing DC jack is intended to power the device. J1 is present in the plan; its drawn branch supplies the servos. The controller branch needed for DC-powered standalone operation is recorded as an electrical-plan discrepancy in the hardware reference.

## Evidence

`plan/` holds the engineering source. `docs/TECHNICAL_ASSESSMENT.md` records facts and unresolved physical validation.
