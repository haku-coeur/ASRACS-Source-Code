# ASRACS Source

A clean copy of the ASRACS code and its data logs, taken from `Downloads\ASRACS` on 1 December 2026. Build tools, build output and planning documents were left out. The originals are still in `Downloads\ASRACS`.

## What is here

| Folder | Contents |
| --- | --- |
| `firmware/ASRACS_ESP32/ASRACS_ESP32.ino` | **The sketch to upload to the ESP32** (single file, generated from `firmware/asracs/`). No extra Arduino library is needed. |
| `firmware/asracs/` | Firmware modules the sketch is generated from |
| `firmware/tests/` | Native firmware tests (servo drive, protocol, IMU, switch) |
| `firmware/tools/I2C_Scanner/` | Stand-alone I2C scanner for checking the MPU6050 |
| `SG90_Servo/` | Stand-alone bench sketch for the two SG90 servos, with its schematic |
| `dashboard/` | Browser dashboard: cockpit, rig link, flight scenarios, Flight Analysis page, vendored Three.js, fonts |
| `simulation/` | Browser flight engine (physics, envelope, advisory) and the rig simulator (`?rig=sim`) |
| `tests/` | JavaScript tests (protocol, Connected mode, physics, single-sketch checks) |
| `scripts/` | Sketch generator, firmware build and test scripts, MQ-9 mesh export |
| `plan/source/` | Only the three Python sources the MQ-9 mesh is generated from |
| `docs/` | Architecture, protocol, safety, testing, troubleshooting, bench sheet |
| `hardware/pin-mappings/pins.csv` | Pin map |
| `logs/paper-results-recordings/` | **The datasets behind the final paper's results** (Tables 3–6, Figures 2–3), regenerated with `scripts/paper-datasets.mjs` from the flight engine and the rig stand-in, as the paper describes. They are simulation data, not ESP32 recordings. Its `README.md` compares every value with the paper. |
| `logs/recordings/` | Dashboard flight recordings (CSV), Demo mode, 11 November |
| `logs/build-and-test/` | Build and test logs for each release |
| `builds/validation/` | Validation data logs (CSV) used by the tests and Flight Analysis checks |

## Running it

- Get the code: `git clone https://github.com/haku-coeur/ASRACS-Source-Code.git` (a SHA-256 repository: Git 2.42 or newer).
- Dashboard: `npm start`, then open http://localhost:8080/dashboard/ in Chrome or Edge.
- JavaScript tests: `npm test`. All 136 pass from this folder.
- Firmware build: `scripts/build-firmware.ps1` needs the Arduino IDE with the ESP32 core 3.3.x.
- Native firmware tests: `scripts/test-firmware.ps1` needs the Zig C++ compiler. It was in `ASRACS\.tools` (424 MB) and is not copied; pass `-Zig <path to zig.exe>`.
- Uploading: in the Arduino IDE set **Tools → Erase All Flash Before Sketch Upload → Disabled**, or the saved IMU and servo calibrations are wiped. Hold BOOT and tap EN to start the upload on this board.

## Left out

Build tools (`.tools`, `.zig-cache`, `.zig-local`), build output (`builds/` apart from validation CSVs, and the `build` folders under `firmware`), temporary folders, the 0.7.1 baseline archive, the old `ASRACS-0.8.3.zip`, the plan PDFs and drawings, validation screenshots, and the research documents and figures (`.docx`, `.png`). The bench serial logs from 23 November were temporary files and no longer exist; their results are recorded in `CHANGELOG.md`.

**ESP32 data logs:** none exist on this PC. Every ASRACS CSV found (Downloads, Documents, Desktop, OneDrive) is a browser Demo export from 11–12 November, before the ESP32 was wired. The final paper did not use ESP32 recordings: its actual values came from the rig stand-in (paper, Data Gathering Tools). To keep a real ESP32 record from now on, use Record or a Flight scenario in Connected mode (CSV with the rig's measured pitch, target and pulses), or Settings → Retrieve onboard log.
