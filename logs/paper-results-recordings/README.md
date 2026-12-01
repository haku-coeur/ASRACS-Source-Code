# Datasets behind the final paper's results (regenerated)

These are the time histories behind the results chapter of `GROUP1-FINAL_PROJECT_PAPER.pdf` (Tables 3–6, Figures 2 and 3). They were regenerated on 1 December 2026 with `scripts/paper-datasets.mjs`:

```
node scripts/paper-datasets.mjs logs/paper-results-recordings
python scripts/build-paper-workbook.py
```

## What this data is

**This is simulation data, not ESP32 data.** The paper says so itself (Data Gathering Tools and Results): the "actual" values come from the **rig stand-in**, `simulation/rig-simulator.js`. That is a software model of the ESP32 rig that applies the firmware's servo ramp, 20 Hz telemetry and ±30° limit. The "virtual" values come from the dashboard's flight engine, `simulation/physics-device.js`.

The original CSV files from the paper's runs are not on this PC. No ESP32 recording was used for the paper's results, and none exists on this PC: every ASRACS CSV found is a Demo export from 11–12 November. The only physical-rig data were the 23 November bench serial logs, which were temporary files and are gone; their results are in `CHANGELOG.md`.

## Files

| File | Test in the paper | Contents |
| --- | --- | --- |
| `test1-2_stick+6_ramp10.csv`, `_ramp15`, `_ramp40` | Tests 1 and 2: Table 3, Figure 2, Table 4 | +6° stick input from trim (90 kt, 1,000 ft), 1 s before to 10 s after, every 10 ms. Columns: actual (stand-in) pitch, commanded pitch, dashboard pitch, actual γ and AoA, virtual pitch, γ and AoA, speed, altitude. One file per ramp speed. |
| `test3_step0to10_ramp10.csv`, `_ramp15`, `_ramp40` | Test 3: Table 5 | 0° to 10° target step to the stand-in, every 10 ms from the step (t = 0). Rig pitch and dashboard pitch at full precision: at 10 °/s the rig is at 8.999999999999984° at 0.95 s, so 90 % of the step is reached at 0.96 s, as the paper reports. |
| `test4_<scenario>_prot-<on/off>.csv` | Test 4: Table 6 | Deceleration, pull-up and turn, each with protection on and off. Pitch, roll, γ, AoA, speed, altitude, envelope flags and advisory state every 0.1 s. |
| `test5_pull-up_recovery.csv` | Test 5: Figure 3 | Pull-up with protection off until 1 s after the stall, then on. Every 10 ms. |
| `summary.json` | All | The measures the paper reports, computed from these runs. |

## Excel workbook: `ASRACS_Paper_Results.xlsx`

The formulas that turn these logs into the paper's numbers. Each CSV is a sheet, and each result has its own sheet built with Excel formulas over those sheets (2,325 formulas, no errors in Excel):

| Sheet | Paper | How each value is calculated |
| --- | --- | --- |
| `Table 3` | Table 3 | `INDEX`/`MATCH` reads the log at each time, rounded to 0.01°. AoA = θ − γ from the rounded values; difference = AoA − the engine's virtual AoA. |
| `Table 4` | Table 4 | Per signal, with the paper's definitions as editable settings (0.1° dead-time threshold, ±0.15° settling band, final value at 5 s): `MINIFS` finds the first time over a threshold (dead time, 10 % and 90 %); settling is the last time outside the band (`MAXIFS`) plus one sample; overshoot = `MAXIFS` − final. Shown for 15, 10 and 40 °/s. |
| `Table 5` | Table 5 | `MINIFS` finds the first sample above the level at t = 0 (servo, dashboard) and the first at 9° (time to 90 %); theoretical = 9° ÷ speed + 0.06 s. |
| `Table 6` | Table 6 | `MAX`/`MIN` for peak AoA and minimum speed; `MINIFS` for the first caution (helper column `caution` = `MOD(envelope,16)>0` on each scenario sheet), first AoA ≥ 12° and first AoA ≥ 15°; lead time = stall − caution. |
| `Figure 3` | Figure 3 text | `MINIFS`/`MAXIFS` over the recovery log: stall, protection on, recovery entered (state 2), AoA below 15° and 8°, conditions met (state 3), peak and lowest pitch; plus the chart. |
| `Figure 2` | Figure 2 | Chart of actual, commanded and virtual pitch from `Stick ramp15`. |

Every result sits beside the paper's printed value (blue) and a Match column. Blue cells are typed in; yellow cells are settings you can change; black cells are formulas. Needs Excel 2019 or Microsoft 365 (`MINIFS`, `MAXIFS`).

## Comparison with the paper

| Paper item | Regenerated | Matches |
| --- | --- | --- |
| Table 3, all 6 rows × 7 columns (e.g. t = 0: 3.65, −0.22, 3.87, 3.91, 0.00, 3.91, −0.04) | Identical, except two AoA-difference cells 0.01° apart (0.00 vs −0.01 at 1 s, +0.06 vs +0.05 at 2 s), a rounding effect of subtracting rounded values | Yes, within rounding |
| Table 4, all 4 signals × 5 measures (e.g. virtual 0.18 / 1.41 / 1.88 / 4.87 / 1.53) | Identical at 15 °/s; same at 40 °/s; at 10 °/s the actual pitch is 0.01 s slower (1.41 / 1.87) | Yes, within 0.01 s |
| Table 5, servo 60 ms, dashboard 100 ms, time to 90 % 0.96 / 0.65 / 0.28 s | Identical | Yes |
| Table 6, all 6 runs (peak AoA, first caution, warning, stall, lead time, minimum speed, stalled) | Identical | Yes, every cell |
| Figure 3 text: stall 11.8 s, protection on 12.8 s, pitch reached 33°, recovery entered 0.01 s after protection on, AoA below 8° within about 3 s, pitch down to −17° | Stall 11.77 s (11.8 at 0.1 s steps), 12.8 s, 33.3°, 0.01 s, 2.92 s, −17.0° | Yes |
| Figure 3 text: recovery conditions met 3.44 s after recovery began | 3.42 s | Within 0.02 s |
| Figure 3 text: AoA below 15° 0.89 s into recovery | 0.42 s | **No.** Not reproduced; the paper's measurement for this one value is unknown. |

How each measure was taken (all from the paper's definitions):
- **Table 4:** 10 ms samples, final value = the value 5 s after the input, dead time = first move over 0.1°, settling within ±0.15°.
- **Table 5:** the target is sent on the next 20 Hz telemetry frame, as the dashboard does. That frame wait plus one 10 ms firmware tick is the 60 ms fixed delay.
- **Tables 6 and Figure 3:** scenario inputs and samples every 0.1 s (Figure 3: engine and samples every 10 ms).
- **Warnings:** stall warning at AoA ≥ 12°, stall at AoA ≥ 15°, first caution = first envelope caution flag.

## Two details in the paper that differ from the code

- **Kill-switch sense pin.** The Methodology says the switch's second pole connects **GPIO19** to ground. The firmware reads **GPIO4 (D4)**, and the rig is wired to D4.
- **Trip angle.** The Methodology says the firmware "trips at 33°". The firmware trips at **32°** (`PITCH_TRIP_DEG`), holding targets within ±30°.
