# Historical flight data analysis

## Atlas Air 3591 recorder excerpt

The NTSB accident docket DCA19MA086 contains decoded flight-recorder samples for Boeing 767-375BCF N1217A on 23 February 2019. The analysis uses the accident aircraft's attachment 8844422 and the specialist's parameter table. The official report identifies go-around mode activation and impact about 32 seconds apart. The excerpt spans the end of the approach and the rapid descent in that official chronology. It retains four recorder channels only. [NTSB docket](https://data.ntsb.gov/Docket/?NTSBNumber=DCA19MA086), [raw attachment](https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=csv&FileName=Flight+Data+Recorder+Specialist%27s+Factual+Report+-+Attachment+1-Rel.csv&ID=8844422), [recorder factual report](https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=pdf&FileName=Flight+Data+Recorder+Specilaist%27s+Factual+Report-Rel.pdf&ID=8844869), [final report](https://www.ntsb.gov/investigations/AccidentReports/Reports/AAR2002.pdf)

| Recorder field | Unit and basis | Samples | Range | First → last |
| --- | --- | ---: | --- | --- |
| Airspeed Comp | kt, recorded computed airspeed | 39 | 228.0 to 433.5 | 234.0 → 433.5 |
| Altitude Press | ft, recorded pressure altitude | 39 | 224 to 6,572 | 6,572 → 224 |
| Pitch | degrees | 39 | −49.57 to 4.22 | −1.05 → −16.17 |
| Roll | degrees | 39 | −12.66 to 9.14 | 0.70 → −4.57 |

Each channel has a median and maximum sample interval of 1.0 s in the selected window. The channels occupy distinct recorder time slots. There are 156 distinct retained times and 117 blank cells per channel at times occupied by the other channels. No sample was forward-filled or interpolated. The first and last timestamps across channels are 18:38:24.312500 and 18:39:02.812500 UTC. Pressure altitude fell 6,348 ft between that channel's first and last samples. Pressure altitude depends on the air-data reference, and computed airspeed is a recorded air-data parameter. The dataset cannot provide geometric height or true airspeed without additional information and assumptions. The NTSB's data conversion and recorder limitations are described in the factual report.

Flight Analysis calculates these statistics directly from the imported historical observations and includes them in the JSON report. The bundled Atlas excerpt is a regression fixture for counts, per-channel sampling intervals, extrema, and source separation.

## Reproduce and replay

1. Download attachment 8844422 using the direct link above. Its SHA-256 is `4af68abc471a6c91153b561e3f9e30823651cefc2f74875bf70320cacfdb7a80` and its size is 57,168,723 bytes. The source remains in the official docket. The package contains a limited projection of numeric values with attribution and does not bundle the entire attachment or assert rights to other docket material.
2. From the project root, run `python scripts/extract-atlas-fdr.py atlas-3591-event.csv builds/validation/atlas-3591-replay.csv` with Python 3.11 or later. The extractor verifies the source hash and column units, selects `[12:38:24, 12:39:04)` CST, converts from fixed UTC−06:00, keeps original sample values, and emits counts, intervals and ranges.
3. Start the local dashboard, open **Flight Analysis**, and choose `builds/validation/atlas-3591-replay.csv`. Use the historical traces to examine the changes in attitude, computed airspeed and pressure altitude. The replay preserves the channel basis and uses no generic model prediction for this aircraft.

The dataset exercise measures import fidelity, provenance and missing-data handling. There is no synchronized ASRACS rig measurement or verified 767 aerodynamic model to use for estimator errors or performance fitting. The native and JS parity tests instead validate the generic model against deterministic inputs, and the bench validation plan specifies where physical ground truth is required.

## Microsoft Flight Simulator export

Flight Analysis accepts a normalized CSV from a read-only SimConnect export. Use `SimConnect_AddToDataDefinition` to select the user-aircraft variables and units, and `SimConnect_RequestDataOnSimObject` to capture them. Add the UTC timestamp at capture and export the columns below. The timestamp and aircraft identify the sample, and numeric channels can be blank when the export lacks them. [SimConnect data definition](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/events-and-data/simconnect_addtodatadefinition/), [SimConnect data request](https://docs.flightsimulator.com/msfs2024/flighting/programming-apis/simconnect/api-reference/events-and-data/simconnect_requestdataonsimobject/)

```csv
time,source,aircraft,trueAirspeedKt,altitudeMslFt,pitchDeg,rollDeg,verticalSpeedFpm,aoaDeg
2026-11-12T00:00:00Z,msfs,Example export,90,1000,3.9,0,0,3.9
```

The example row illustrates the format. The `source` field must be `msfs`. Use `AIRSPEED TRUE` in knots, `PLANE ALTITUDE` in feet above sea level, and `VERTICAL SPEED` converted from ft/s to ft/min if the exporter uses the native unit. The native units for `PLANE PITCH DEGREES`, `PLANE BANK DEGREES`, and `INCIDENCE ALPHA` are radians. Export these angles in degrees. Normalize pitch to positive nose-up and bank to positive right-wing-down in the exporter. [MSFS aircraft variables](https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simvars/aircraft-simvars/aircraft-miscellaneous-variables/), [MSFS flight model variables](https://docs.flightsimulator.com/msfs2024/html/6_Programming_APIs/SimVars/Aircraft_SimVars/Aircraft_FlightModel_Variables.htm)

SimConnect exports are shown as simulator data. Their indicated vertical speed and true airspeed remain separately labeled. Flight Analysis does not run the ASRACS predictor over them. The import was verified with a synthetic export fixture; live SimConnect capture needs the simulator and a compatible exporter.
