"""Project four original NTSB flight-recorder channels into a replay CSV."""

import argparse
import csv
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
from statistics import median


SOURCE_SHA256 = '4af68abc471a6c91153b561e3f9e30823651cefc2f74875bf70320cacfdb7a80'
REFERENCE = ('https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=csv'
             '&FileName=Flight+Data+Recorder+Specialist%27s+Factual+Report+-+Attachment+1-Rel.csv'
             '&ID=8844422')
COLUMNS = {'Airspeed Comp': 'speedComputedKt', 'Altitude Press': 'pressureAltitudeFt',
           'Pitch': 'pitchDeg', 'Roll': 'rollDeg'}
START = '12:38:24'
END = '12:39:04'
CST = timezone(timedelta(hours=-6))


def read_window(source):
    with source.open('rb') as handle:
        if hashlib.file_digest(handle, 'sha256').hexdigest() != SOURCE_SHA256:
            raise ValueError('Source differs from NTSB docket attachment 8844422 used for this analysis')

    with source.open(newline='', encoding='utf-8-sig') as handle:
        rows = csv.reader(handle)
        header = next(row for row in rows if row and row[0] == 'Time')
        indices = [header.index(column) for column in COLUMNS]
        units = next(rows)
        if [units[index] for index in indices] != ['(kts)', '(ft)', '(deg)', '(deg)']:
            raise ValueError('Unexpected units in the recorder attachment')
        next(rows)  # NTSB enumeration and value formats
        for row in rows:
            if not row or not START <= row[0] < END:
                continue
            values = [row[index].strip() for index in indices]
            if any(values):
                time = datetime.fromisoformat(f'2019-02-23T{row[0]}').replace(tzinfo=CST)
                yield time.astimezone(timezone.utc), values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ntsb_csv', type=Path)
    parser.add_argument('replay_csv', type=Path)
    args = parser.parse_args()
    rows = list(read_window(args.ntsb_csv))
    if not rows or any(first[0] >= second[0] for first, second in zip(rows, rows[1:])):
        raise ValueError('Expected nonempty, strictly chronological source samples')

    with args.replay_csv.open('w', newline='', encoding='utf-8') as handle:
        writer = csv.writer(handle, lineterminator='\n')
        writer.writerow(['time', 'source', 'reference', *COLUMNS.values(), 'aircraft'])
        for time, values in rows:
            writer.writerow([time.isoformat(timespec='microseconds'), 'historical', REFERENCE,
                             *values, 'Boeing 767-375BCF N1217A'])

    metrics = {'retainedTimestamps': len(rows), 'firstUtc': rows[0][0].isoformat(),
               'lastUtc': rows[-1][0].isoformat(), 'channels': {}}
    for index, column in enumerate(COLUMNS.values()):
        samples = [(time, float(values[index])) for time, values in rows if values[index]]
        values = [value for _, value in samples]
        intervals = [(b[0] - a[0]).total_seconds() for a, b in zip(samples, samples[1:])]
        metrics['channels'][column] = {'count': len(samples), 'blank': len(rows) - len(samples),
                                      'medianIntervalSeconds': median(intervals),
                                      'maxIntervalSeconds': max(intervals),
                                      'first': values[0], 'last': values[-1],
                                      'min': min(values), 'max': max(values)}
    print(json.dumps(metrics, indent=2))


if __name__ == '__main__':
    main()
