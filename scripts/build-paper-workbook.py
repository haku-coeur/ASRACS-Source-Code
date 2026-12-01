"""Builds logs/paper-results-recordings/ASRACS_Paper_Results.xlsx.

Every log CSV becomes a sheet, and each table of the final paper's results is
rebuilt on its own sheet with Excel formulas over those sheets, following the
paper's definitions (Data Gathering Tools and Results). The paper's printed
values sit beside each formula with a Match column, so the workbook shows where
each number in the paper comes from.

    python scripts/build-paper-workbook.py

The data is simulation output from the rig stand-in and the flight engine, as
the paper itself states; it is not ESP32 data.
"""
import csv
import math
from pathlib import Path

from openpyxl import Workbook
from openpyxl.chart import Reference, ScatterChart, Series
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parent.parent
LOGS = ROOT / 'logs' / 'paper-results-recordings'
OUT = LOGS / 'ASRACS_Paper_Results.xlsx'

FONT = 'Arial'
BLUE = Font(name=FONT, color='0000FF')            # hardcoded inputs and the paper's printed values
BLACK = Font(name=FONT)
BOLD = Font(name=FONT, bold=True)
TITLE = Font(name=FONT, bold=True, size=13)
NOTE = Font(name=FONT, italic=True, color='555555', size=9)
GREEN = Font(name=FONT, color='008000')
HEAD_FILL = PatternFill('solid', fgColor='DDE4EE')
INPUT_FILL = PatternFill('solid', fgColor='FFF2CC')
THIN = Side(style='thin', color='B7B7B7')
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
PAPER = 'Paper (GROUP1-FINAL_PROJECT_PAPER.pdf)'


def load(name):
    with open(LOGS / name, newline='', encoding='utf-8') as f:
        rows = list(csv.reader(f))
    head, body = rows[0], rows[1:]
    return head, [[float(v) if v not in ('', 'NaN') else None for v in r] for r in body]


wb = Workbook()
guide = wb.active
guide.title = 'README'

# ---------- Log sheets ----------
LOG_SHEETS = [
    ('Stick ramp10', 'test1-2_stick+6_ramp10.csv'), ('Stick ramp15', 'test1-2_stick+6_ramp15.csv'),
    ('Stick ramp40', 'test1-2_stick+6_ramp40.csv'),
    ('Step ramp10', 'test3_step0to10_ramp10.csv'), ('Step ramp15', 'test3_step0to10_ramp15.csv'),
    ('Step ramp40', 'test3_step0to10_ramp40.csv'),
    ('Pullup prot-on', 'test4_pull-up_prot-on.csv'), ('Pullup prot-off', 'test4_pull-up_prot-off.csv'),
    ('Decel prot-on', 'test4_deceleration_prot-on.csv'), ('Decel prot-off', 'test4_deceleration_prot-off.csv'),
    ('Turn prot-on', 'test4_turn_prot-on.csv'), ('Turn prot-off', 'test4_turn_prot-off.csv'),
    ('Recovery', 'test5_pull-up_recovery.csv'),
]
last_row = {}
for title, name in LOG_SHEETS:
    ws = wb.create_sheet(title)
    head, body = load(name)
    for c, h in enumerate(head, 1):
        cell = ws.cell(1, c, h); cell.font = BOLD; cell.fill = HEAD_FILL
    for r, row in enumerate(body, 2):
        for c, v in enumerate(row, 1):
            ws.cell(r, c, v).font = BLACK
    n = len(body) + 1
    last_row[title] = n
    if title.startswith(('Pullup', 'Decel', 'Turn')):
        # Helper: first caution = any of the four envelope caution bits (envelope AND 15).
        col = len(head) + 1
        h = ws.cell(1, col, 'caution'); h.font = BOLD; h.fill = HEAD_FILL
        h.comment = Comment('1 when any envelope caution bit is set: MOD(envelope,16)>0, '
                            'the same as envelope AND 0x0F in the dashboard engine.', 'ASRACS')
        for r in range(2, n + 1):
            ws.cell(r, col, f'=IF(MOD(H{r},16)>0,1,0)').font = BLACK
    ws.freeze_panes = 'B2'
    for c in range(1, ws.max_column + 1):
        ws.column_dimensions[get_column_letter(c)].width = 15
    ws.cell(1, ws.max_column + 2, f'Source: {name}').font = NOTE


def rng(sheet, col):
    return f"'{sheet}'!${col}$2:${col}${last_row[sheet]}"


def header(ws, row, labels, widths=None):
    for c, label in enumerate(labels, 1):
        cell = ws.cell(row, c, label)
        cell.font = BOLD; cell.fill = HEAD_FILL; cell.border = BOX
        cell.alignment = Alignment(wrap_text=True, vertical='center', horizontal='center')
    ws.row_dimensions[row].height = 44
    for c, w in enumerate(widths or [], 1):
        ws.column_dimensions[get_column_letter(c)].width = w


def put(ws, row, col, value, fmt=None, font=BLACK):
    cell = ws.cell(row, col, value)
    cell.font = font; cell.border = BOX
    cell.alignment = Alignment(horizontal='center')
    if fmt:
        cell.number_format = fmt
    return cell


def match_formula(calc, paper, tol):
    # "Yes" when the workbook value equals the paper's printed value within its rounding.
    return (f'=IF(AND(ISNUMBER({calc}),ISNUMBER({paper})),IF(ABS({calc}-{paper})<={tol},"Yes","No"),'
            f'IF({calc}&""={paper}&"","Yes","No"))')


# ---------- Table 3 ----------
t3 = wb.create_sheet('Table 3', 1)
t3['A1'] = 'Table 3. Angle of Attack Derived from the Actual and Virtual Pitch After a +6° Stick Input'; t3['A1'].font = TITLE
t3['A2'] = ("Log: 'Stick ramp15' (trim 90 kt, 1,000 ft; ramp 15 °/s). Values are read at each time and rounded to "
            '0.01° as printed; AoA = θ − γ from the rounded values; virtual AoA is the engine\'s AoA column.')
t3['A2'].font = NOTE
cols = ['Time after input (s)', 'Actual pitch θ (°)', 'Flight path γ (°)', 'AoA = θ − γ (°)', 'Virtual pitch θ (°)',
        'Virtual γ (°)', 'Virtual AoA (°)', 'AoA difference (°)', 'Paper: AoA difference (°)', 'Match']
header(t3, 4, cols, [12, 12, 12, 12, 12, 12, 12, 13, 13, 9])
paper3 = {0: -0.04, 0.5: -0.06, 1: -0.01, 2: 0.05, 3: -0.01, 5: -0.14}
S = 'Stick ramp15'
for i, t in enumerate([0, 0.5, 1, 2, 3, 5]):
    r = 5 + i
    put(t3, r, 1, t, '0.0', BLUE).fill = INPUT_FILL
    at = lambda col: f'INDEX({rng(S, col)},MATCH($A{r},{rng(S, "A")},0))'
    put(t3, r, 2, f'=ROUND({at("B")},2)', '0.00')
    put(t3, r, 3, f'=ROUND({at("E")},2)', '0.00')
    put(t3, r, 4, f'=B{r}-C{r}', '0.00')
    put(t3, r, 5, f'=ROUND({at("H")},2)', '0.00')
    put(t3, r, 6, f'=ROUND({at("I")},2)', '0.00')
    put(t3, r, 7, f'=ROUND({at("J")},2)', '0.00')
    put(t3, r, 8, f'=ROUND(D{r}-G{r},2)', '+0.00;-0.00;0.00')
    put(t3, r, 9, paper3[t], '+0.00;-0.00;0.00', BLUE)
    put(t3, r, 10, match_formula(f'H{r}', f'I{r}', 0.005))
t3['A12'] = f'Paper values: {PAPER}, page 18, Table 3. Blue = typed in (times to read, paper values); black = formulas.'
t3['A12'].font = NOTE

# ---------- Table 4 ----------
t4 = wb.create_sheet('Table 4', 2)
t4['A1'] = 'Table 4. Response Times After a +6° Stick Input'; t4['A1'].font = TITLE
t4['A2'] = ('Definitions (paper p.16): dead time = first move of more than the threshold; rise time = 10 % to 90 % of the '
            'final change; time to 90 %; settling = until the signal stays within the band of the final value; '
            'overshoot = how far it went past the final value. Final value = the value at the window end.')
t4['A2'].font = NOTE
t4['A3'] = 'Settings (edit to explore):'; t4['A3'].font = BOLD
settings = [('Dead-time threshold (°)', 0.1), ('Settling band (± °)', 0.15), ('Window / final value at (s)', 5),
            ('Sample interval (s)', 0.01)]
for i, (label, v) in enumerate(settings):
    t4.cell(4 + i, 1, label).font = BLACK
    c = t4.cell(4 + i, 2, v); c.font = BLUE; c.fill = INPUT_FILL; c.border = BOX
THR, BAND, WIN, DT = '$B$4', '$B$5', '$B$6', '$B$7'
paper4 = {'Virtual pitch (flight engine)': (0.18, 1.41, 1.88, 4.87, 1.53),
          'Commanded pitch (engine to ESP32)': (0.15, 1.38, 1.81, 4.87, 1.67),
          'Actual pitch (rig stand-in)': (0.16, 1.40, 1.86, 4.86, 1.60),
          'Pitch shown on dashboard (20 Hz)': (0.20, 1.40, 1.90, 4.90, 1.60)}
signals = [('Virtual pitch (flight engine)', 'H'), ('Commanded pitch (engine to ESP32)', 'C'),
           ('Actual pitch (rig stand-in)', 'B'), ('Pitch shown on dashboard (20 Hz)', 'D')]
row = 9
for ramp in (15, 10, 40):
    S = f'Stick ramp{ramp}'
    t4.cell(row, 1, f'Ramp speed {ramp} °/s · log \'{S}\'' + (' (the paper\'s table)' if ramp == 15 else
             ' (paper: "the same values were obtained")')).font = BOLD
    row += 1
    header(t4, row, ['Signal', 'Start (t = 0)', 'Final (t = window)', 'Dead time (s)', 'Rise time 10–90 % (s)',
                     'Time to 90 % (s)', 'Settling time (s)', 'Overshoot (°)', 'Paper: dead / rise / t90 / settle / overshoot',
                     'Match (all five)'], [34, 11, 11, 11, 12, 11, 11, 11, 24, 10])
    row += 1
    T = rng(S, 'A')
    for name, col in signals:
        X = rng(S, col)
        put(t4, row, 1, name).alignment = Alignment(horizontal='left')
        put(t4, row, 2, f'=INDEX({X},MATCH(0,{T},0))', '0.000')
        put(t4, row, 3, f'=INDEX({X},MATCH({WIN},{T},0))', '0.000')
        put(t4, row, 4, f'=_xlfn.MINIFS({T},{X},">"&(B{row}+{THR}),{T},">=0")', '0.00')
        t10 = f'_xlfn.MINIFS({T},{X},">="&(B{row}+0.1*(C{row}-B{row})),{T},">=0")'
        t90 = f'_xlfn.MINIFS({T},{X},">="&(B{row}+0.9*(C{row}-B{row})),{T},">=0")'
        put(t4, row, 5, f'={t90}-{t10}', '0.00')
        put(t4, row, 6, f'={t90}', '0.00')
        put(t4, row, 7, f'=MAX(_xlfn.MAXIFS({T},{X},">"&(C{row}+{BAND}),{T},">=0",{T},"<="&{WIN}),'
                        f'_xlfn.MAXIFS({T},{X},"<"&(C{row}-{BAND}),{T},">=0",{T},"<="&{WIN}))+{DT}', '0.00')
        put(t4, row, 8, f'=_xlfn.MAXIFS({X},{T},">=0",{T},"<="&{WIN})-C{row}', '0.00')
        p = paper4[name]
        put(t4, row, 9, ' / '.join(f'{v:.2f}' for v in p), None, BLUE)
        checks = ','.join(f'ABS(ROUND({c}{row},2)-{v})<=0.011' for c, v in zip('DEFGH', p))
        put(t4, row, 10, f'=IF(AND({checks}),"Yes","No")')
        row += 1
    row += 1
t4.cell(row, 1, f'Paper values: {PAPER}, page 19, Table 4 (for 15 °/s; the text says 10 and 40 °/s gave the same values). '
              'Start and final are shown so each measure can be checked by hand.').font = NOTE

# ---------- Table 5 ----------
t5 = wb.create_sheet('Table 5', 3)
t5['A1'] = 'Table 5. Rig Delay for a 0° to 10° Pitch Target Step'; t5['A1'].font = TITLE
t5['A2'] = ('Logs: \'Step rampN\', every 10 ms from the moment the step is set (t = 0). The target leaves on the next '
            '20 Hz telemetry frame, as the dashboard sends it. Movement = more than the threshold above the level at t = 0.')
t5['A2'].font = NOTE
t5['A3'] = 'Movement threshold (°)'; c = t5['B3']; c.value = 0.01; c.font = BLUE; c.fill = INPUT_FILL
t5['A4'] = '90 % of the 10° step (°)'; c = t5['B4']; c.value = 9; c.font = BLUE; c.fill = INPUT_FILL
t5['A5'] = 'Fixed delay in the theoretical value (s)'; c = t5['B5']; c.value = 0.06; c.font = BLUE; c.fill = INPUT_FILL
header(t5, 7, ['Ramp speed (°/s)', 'First servo movement (ms)', 'First change on dashboard (ms)', 'Time to 90 % (s)',
               'Theoretical, 9° ÷ speed + 0.06 s (s)', 'Paper: servo / dashboard / t90 / theory', 'Match (all four)'],
       [12, 14, 16, 12, 18, 26, 12])
paper5 = {10: (60, 100, 0.96, 0.96), 15: (60, 100, 0.65, 0.66), 40: (60, 100, 0.28, 0.29)}
for i, ramp in enumerate((10, 15, 40)):
    r = 8 + i
    S = f'Step ramp{ramp}'
    T, RIG, DASH = rng(S, 'A'), rng(S, 'C'), rng(S, 'D')
    put(t5, r, 1, ramp, '0', BLUE).fill = INPUT_FILL
    put(t5, r, 2, f'=ROUND(1000*_xlfn.MINIFS({T},{RIG},">"&(INDEX({RIG},MATCH(0,{T},0))+$B$3)),0)', '0')
    put(t5, r, 3, f'=ROUND(1000*_xlfn.MINIFS({T},{DASH},">"&(INDEX({DASH},MATCH(0,{T},0))+$B$3)),0)', '0')
    put(t5, r, 4, f'=_xlfn.MINIFS({T},{RIG},">="&(INDEX({RIG},MATCH(0,{T},0))+$B$4))', '0.00')
    put(t5, r, 5, f'=$B$4/A{r}+$B$5', '0.00')
    p = paper5[ramp]
    put(t5, r, 6, f'{p[0]} / {p[1]} / {p[2]:.2f} / {p[3]:.2f}', None, BLUE)
    put(t5, r, 7, f'=IF(AND(B{r}={p[0]},C{r}={p[1]},ABS(ROUND(D{r},2)-{p[2]})<=0.001,ABS(ROUND(E{r},2)-{p[3]})<=0.001),"Yes","No")')
t5['A12'] = f'Paper values: {PAPER}, page 20, Table 5.'; t5['A12'].font = NOTE

# ---------- Table 6 ----------
t6 = wb.create_sheet('Table 6', 4)
t6['A1'] = 'Table 6. Stall Protection On Versus Off Across Three Flight Scenarios'; t6['A1'].font = TITLE
t6['A2'] = ('Logs: one per run, every 0.1 s. First caution = first sample with an envelope caution bit (helper column J); '
            'stall warning = first AoA ≥ the warning threshold; stall = first AoA ≥ the stall threshold; '
            'lead time = stall − first caution; "—" = did not occur.')
t6['A2'].font = NOTE
t6['A3'] = 'Stall warning AoA (°)'; c = t6['B3']; c.value = 12; c.font = BLUE; c.fill = INPUT_FILL
t6['A4'] = 'Stall AoA (°)'; c = t6['B4']; c.value = 15; c.font = BLUE; c.fill = INPUT_FILL
header(t6, 6, ['Scenario', 'Protection', 'Peak AoA (°)', 'First caution (s)', 'Stall warning (s)', 'Stall (s)',
               'Warning lead time (s)', 'Minimum speed (kt)', 'Stalled?', 'Paper: peak / caution / warning / stall / lead / min / stalled',
               'Match (all seven)'], [24, 11, 10, 11, 11, 9, 12, 12, 9, 34, 12])
runs = [('Pull-up, 80 kt', 'On', 'Pullup prot-on', (10.6, 9.9, '—', '—', '—', 61.7, 'No')),
        ('Pull-up, 80 kt', 'Off', 'Pullup prot-off', (15.4, 5.1, 5.1, 11.8, 6.7, 47.1, 'Yes')),
        ('Idle slow-down from 120 kt', 'On', 'Decel prot-on', (14.4, 26.3, 26.7, '—', '—', 56.3, 'No')),
        ('Idle slow-down from 120 kt', 'Off', 'Decel prot-off', (68.8, 26.3, 26.7, 29.9, 3.6, 54.1, 'Yes')),
        ('30° turn, 68 kt', 'On', 'Turn prot-on', (14.1, 7.0, 7.6, '—', '—', 63.4, 'No')),
        ('30° turn, 68 kt', 'Off', 'Turn prot-off', (14.9, 7.0, 7.6, '—', '—', 62.3, 'No'))]
for i, (scenario, prot, S, p) in enumerate(runs):
    r = 7 + i
    T, AOA, SPD, CAU = rng(S, 'A'), rng(S, 'E'), rng(S, 'F'), rng(S, 'J')
    put(t6, r, 1, scenario).alignment = Alignment(horizontal='left')
    put(t6, r, 2, prot)
    put(t6, r, 3, f'=ROUND(MAX({AOA}),1)', '0.0')
    put(t6, r, 4, f'=IF(COUNTIF({CAU},1)=0,"—",ROUND(_xlfn.MINIFS({T},{CAU},1),1))', '0.0')
    put(t6, r, 5, f'=IF(COUNTIF({AOA},">="&$B$3)=0,"—",ROUND(_xlfn.MINIFS({T},{AOA},">="&$B$3),1))', '0.0')
    put(t6, r, 6, f'=IF(COUNTIF({AOA},">="&$B$4)=0,"—",ROUND(_xlfn.MINIFS({T},{AOA},">="&$B$4),1))', '0.0')
    put(t6, r, 7, f'=IF(OR(F{r}="—",D{r}="—"),"—",ROUND(F{r}-D{r},1))', '0.0')
    put(t6, r, 8, f'=ROUND(MIN({SPD}),1)', '0.0')
    put(t6, r, 9, f'=IF(COUNTIF({AOA},">="&$B$4)>0,"Yes","No")')
    put(t6, r, 10, ' / '.join(str(v) for v in p), None, BLUE)
    checks = []
    for c, v in zip('CDEFGHI', p):
        checks.append(f'ABS({c}{r}-{v})<=0.051' if isinstance(v, float) else f'{c}{r}="{v}"')
    put(t6, r, 11, f'=IF(AND({",".join(checks)}),"Yes","No")')
t6['A14'] = (f'Paper values: {PAPER}, pages 20–21, Table 6. The paper marks 68.8° (idle slow-down, protection off) '
             'as illustrative only: the model\'s post-stall lift is not validated.')
t6['A14'].font = NOTE

# ---------- Figure 3 text (automated recovery) ----------
f3 = wb.create_sheet('Figure 3', 5)
f3['A1'] = 'Figure 3. Pitch, Flight-Path Angle and AoA During an Automated Stall Recovery: the values in its text'
f3['A1'].font = TITLE
f3['A2'] = ("Log: 'Recovery' (pull-up, protection off until 1 s after the stall, then on; every 10 ms). Advisory states: "
            '2 = RECOVERY, 3 = CLIMB (recovery conditions met).')
f3['A2'].font = NOTE
header(f3, 4, ['Quantity', 'Workbook (formula)', 'Paper text', 'Match', 'Note'], [52, 18, 12, 9, 60])
R = 'Recovery'
T, PROT, PITCH, AOA, REC = rng(R, 'A'), rng(R, 'B'), rng(R, 'C'), rng(R, 'E'), rng(R, 'H')
items = [
    ('Stall (first AoA ≥ 15°), s', f'=_xlfn.MINIFS({T},{AOA},">=15")', 11.8, 0.05, '0.00',
     'Paper run used 0.1 s steps, so it reports 11.8; this log is every 10 ms.'),
    ('Protection switched on, s', f'=_xlfn.MINIFS({T},{PROT},1)', 12.8, 0.005, '0.00', '1 s after the stall, on the 0.1 s grid.'),
    ('Peak pitch before the stall, °', f'=_xlfn.MAXIFS({PITCH},{T},"<="&B5)', 33, 0.5, '0.0', 'Paper: "the pitch reached 33°".'),
    ('Recovery entered after protection on, s', f'=_xlfn.MINIFS({T},{REC},2,{T},">="&B6)-B6', 0.01, 0.005, '0.00', ''),
    ('Peak AoA, °', f'=MAX({AOA})', 15.4, 0.05, '0.0', 'Paper: "the AoA fell from 15.4°".'),
    ('AoA below 15°, s into recovery', f'=_xlfn.MINIFS({T},{AOA},"<15",{T},">="&(B6+B8))-(B6+B8)', 0.89, 0.005, '0.00',
     'Not reproduced: 0.42 s here against the paper\'s 0.89 s.'),
    ('AoA below 8°, s into recovery', f'=_xlfn.MINIFS({T},{AOA},"<8",{T},">="&(B6+B8))-(B6+B8)', 3, 0.1, '0.00',
     'Paper: "within about 3 s".'),
    ('Recovery conditions met, s after recovery began', f'=_xlfn.MINIFS({T},{REC},3,{T},">="&(B6+B8))-(B6+B8)', 3.44, 0.005,
     '0.00', '3.42 here against the paper\'s 3.44.'),
    ('Lowest pitch after protection on, °', f'=_xlfn.MINIFS({PITCH},{PROT},1)', -17, 0.5, '0.0', 'Paper: "continued down to −17°".'),
]
for i, (label, formula, paper, tol, fmt, note) in enumerate(items):
    r = 5 + i
    put(f3, r, 1, label).alignment = Alignment(horizontal='left')
    put(f3, r, 2, formula, fmt)
    put(f3, r, 3, paper, fmt, BLUE)
    put(f3, r, 4, f'=IF(ABS(B{r}-C{r})<={tol},"Yes","No")')
    put(f3, r, 5, note).alignment = Alignment(horizontal='left', wrap_text=True)
f3.cell(15, 1, f'Paper values: {PAPER}, pages 21–22, Figure 3 text.').font = NOTE

# ---------- Charts: Figure 2 and Figure 3 ----------
def chart(title, ytitle, sheet, first, last, series, anchor, target):
    ch = ScatterChart()
    ch.title = title; ch.height = 9; ch.width = 18
    ch.scatterStyle = 'lineMarker'
    ch.x_axis.title = 'Time (s)'; ch.y_axis.title = ytitle
    ch.x_axis.delete = False; ch.y_axis.delete = False
    ch.x_axis.tickLblPos = 'low'; ch.y_axis.tickLblPos = 'low'   # labels at the edges, not through 0
    ch.legend.position = 'b'
    ws = wb[sheet]
    xs = Reference(ws, min_col=1, min_row=first, max_row=last)
    colours = ['1F77B4', 'FF7F0E', 'D62728']
    for (col, name), colour in zip(series, colours):
        ys = Reference(ws, min_col=col, min_row=first, max_row=last)
        s = Series(ys, xs, title=name)
        s.marker.symbol = 'none'; s.smooth = False
        s.graphicalProperties.line.solidFill = colour
        s.graphicalProperties.line.width = 19050          # 1.5 pt
        ch.series.append(s)
    ch.roundedCorners = False
    ch.legend.overlay = False
    for t in (ch.title, ch.x_axis.title, ch.y_axis.title):      # titles beside the plot, not over it
        t.overlay = False
    ch.x_axis.scaling.min = float(math.floor(ws.cell(first, 1).value))   # whole seconds: 0, 2, 4 ...
    ch.x_axis.scaling.max = float(math.ceil(ws.cell(last, 1).value))
    ch.x_axis.majorUnit = 2
    target.add_chart(ch, anchor)

fig2 = wb.create_sheet('Figure 2', 6)
fig2['A1'] = 'Figure 2. Actual, Commanded and Virtual Pitch After a +6° Stick Input'; fig2['A1'].font = TITLE
fig2['A2'] = "Drawn from 'Stick ramp15', t = 0 to 10 s (rows where the input has been applied)."; fig2['A2'].font = NOTE
start = 2 + 100                                        # t = 0 is the 101st data row (1 s of history before it)
chart('Actual, commanded and virtual pitch', 'Pitch (°)', 'Stick ramp15', start, last_row['Stick ramp15'],
      [(2, 'Actual pitch (rig stand-in)'), (3, 'Commanded pitch'), (8, 'Virtual pitch (flight engine)')], 'A4', fig2)
chart('Pitch, flight-path angle and AoA during the recovery', 'Angle (°)', 'Recovery', 2, last_row['Recovery'],
      [(3, 'Pitch'), (4, 'Flight-path angle γ'), (5, 'AoA')], 'A17', f3)

# ---------- README sheet ----------
lines = [
    ('ASRACS · Paper Results Workbook', TITLE),
    ('Rebuilds the numbers in the results chapter of the final paper (Tables 3–6, Figures 2–3) with Excel formulas over the '
     'logged data. Each log CSV is on its own sheet; each table is on its own sheet with the paper\'s printed values and a '
     'Match column beside the formulas.', BLACK),
    ('What the data is: simulation output from the rig stand-in (a software model of the ESP32 rig) and the flight engine, '
     'as the paper states in Data Gathering Tools. It is not ESP32 data.', BOLD),
    ('Colours: blue = typed in (the times to read, thresholds, the paper\'s values); yellow fill = settings you can edit; '
     'black = formulas.', BLACK),
    ('Sheets', BOLD),
    ('Table 3 · Table 4 · Table 5 · Table 6 · Figure 3 (its text values and chart) · Figure 2 (chart)', BLACK),
    ('Stick ramp10/15/40 — +6° stick input from trim (Tests 1 and 2), every 10 ms, 1 s before to 10 s after', BLACK),
    ('Step ramp10/15/40 — 0° to 10° rig target step (Test 3), every 10 ms', BLACK),
    ('Pullup / Decel / Turn prot-on/off — the three scenarios with protection on and off (Test 4), every 0.1 s', BLACK),
    ('Recovery — pull-up, protection switched on 1 s after the stall (Test 5), every 10 ms', BLACK),
    ('Regenerate: node scripts/paper-datasets.mjs logs/paper-results-recordings, then python scripts/build-paper-workbook.py', NOTE),
    ('Functions used: INDEX, MATCH, ROUND, MAX, MIN, COUNTIF, MINIFS, MAXIFS, MOD (Excel 2019 / Microsoft 365, or LibreOffice).', NOTE),
]
for i, (text, font) in enumerate(lines, 1):
    c = guide.cell(i, 1, text); c.font = font; c.alignment = Alignment(wrap_text=True, vertical='top')
guide.column_dimensions['A'].width = 120
for i in range(2, 5):
    guide.row_dimensions[i].height = 32

for ws in wb.worksheets:
    ws.sheet_view.zoomScale = 100
wb.save(OUT)
print(f'wrote {OUT}')
