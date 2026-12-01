"""ASRACS engineering sizing. Every number quoted in the plan pack comes from here.

Run directly to print the sizing report:  python asracs_calcs.py
All values are SI-ish: mm, N, kPa, mL/s unless a name says otherwise.
"""
import math

G = 9.81
RHO = 1000.0

# ---------------------------------------------------------------- model scale
MQ9_SPAN_M = 20.12      # 66 ft, USAF fact sheet
MQ9_LENGTH_M = 10.97    # 36 ft, USAF fact sheet
MQ9_HEIGHT_M = 3.81     # 12.5 ft, USAF fact sheet
SCALE = 48
MODEL_AXIS_X_M = 5.52   # shaft station aft of the nose
MODEL_AXIS_Z_M = 0.32   # shaft height above the nose chine line


def scaled(metres):
    return metres * 1000.0 / SCALE


# ---------------------------------------------------------------- geometry (mm)
PLATFORM = 508.0              # 20 in
HALF = PLATFORM / 2
LENGTH = scaled(MQ9_LENGTH_M)
WING_TIP_Y = 208.5            # 1 mm gap to the casing wall, so the span is a hair under scale
SPAN = 2 * WING_TIP_Y

PLY = 6.0                     # plywood thickness
HUB_T = PLY                   # shaft hub thickness along Y, one layer of ply
HUB_FACE_IN = 212.0           # inboard hub face
HORN_T = 2.5
SERVO_E = 32.1                # base to top of output shaft (MG90S / SG90 class)
SERVO_C = 28.4                # base to top of body
SERVO_F = 18.5                # base to underside of mounting tabs
SERVO_LEN = 22.8              # body length
SERVO_WID = 12.4              # body width
SERVO_TABS = 32.5             # tab to tab
SERVO_SHAFT_FROM_END = 6.0    # output shaft to nearest body end

HORN_FACE = HUB_FACE_IN + HUB_T            # outboard hub face / inboard horn face
SHAFT_TOP = HORN_FACE + HORN_T             # top of servo output spline
TAB_PLANE = SHAFT_TOP + (SERVO_E - SERVO_F)
SERVO_TOP = SHAFT_TOP + (SERVO_E - SERVO_C)
SERVO_BASE = SHAFT_TOP + SERVO_E
DOWEL_D = 6.35
DOWEL_FREE = 2 * HUB_FACE_IN               # torsion length between hubs
DOWEL_CUT = 2 * HORN_FACE                  # dowel ends flush with the hub outer faces

# Covers (everything the viewer sees)
CASING_Y0, CASING_Y1 = 209.5, 254.5        # upper casing in Y
CASING_HX = 28.5                           # upper casing half-depth in X
SHROUD_Y0, SHROUD_Y1 = 211.5, 252.5        # lower column in Y
SHROUD_HX = 26.5                           # lower column half-depth in X
HEAD_ABOVE_AXIS = 32.0                     # casing top above the pitch axis

# Version B
ZP_B = 170.0
BASE_H_B = 52.0

# Version A
BASE_H_A = 75.0
SYR_ID = 26.7                 # 60 mL catheter-tip, conservative bore
SYR_AREA = math.pi / 4 * SYR_ID ** 2
SYR_OD = 32.0
SYR_Y = 232.0                 # syringe axis and hinge pin Y
TOWER_Y0, TOWER_Y1 = SYR_Y - 19.5, SYR_Y + 19.5
RISER_Z = 55.0                # underside of barrel shoulder above platform
BARREL_LEN = 115.0
FINGER_Z = RISER_Z + BARREL_LEN
THUMB_MIN_Z = FINGER_Z + 10.0
USABLE_ML = 50.0
STROKE = USABLE_ML * 1000.0 / SYR_AREA
THUMB_MAX_Z = THUMB_MIN_Z + STROKE
YOKE_T = PLY
PIN_ABOVE_YOKE = 16.0
AXIS_ABOVE_PIN = 28.0
SHROUD_TOP_Z = 178.0
SLEEVE_BELOW_YOKE = 100.0
ZP_A_MIN = THUMB_MIN_Z + YOKE_T + PIN_ABOVE_YOKE + AXIS_ABOVE_PIN
ZP_A_MAX = ZP_A_MIN + STROKE
ZP_A_MID = (ZP_A_MIN + ZP_A_MAX) / 2
PIN_SPAN = 2 * SYR_Y
ROLL_MAX_DEG = math.degrees(math.asin(STROKE / PIN_SPAN))
SLOT_TRAVEL = PIN_SPAN * (1 - math.cos(math.radians(ROLL_MAX_DEG)))

# ---------------------------------------------------------------- reservoir
ARMS = 2
WORKING_ML = ARMS * USABLE_ML          # leaves the tub when both arms reach full extension
TUB_L, TUB_W = 60.0, 55.0              # inside plan size, mm
TUB_AREA = TUB_L * TUB_W
RESERVE_DEPTH = 8.0                    # water left over the hose ends at full extension, mm
FREEBOARD = 8.7
LEVEL_CHANGE = WORKING_ML * 1000 / TUB_AREA
TUB_H = RESERVE_DEPTH + LEVEL_CHANGE + FREEBOARD
RESERVE_ML = RESERVE_DEPTH * TUB_AREA / 1000
FILL_ML = WORKING_ML + RESERVE_ML
TUB_CAPACITY_ML = TUB_AREA * TUB_H / 1000
HOSE_M = 1.5
HOSE_FILL_ML = 28.3 * HOSE_M           # 6 mm bore
PUMP_FILL_ML = 4 * 10.0
PRIME_ML = HOSE_FILL_ML + PUMP_FILL_ML

# ---------------------------------------------------------------- masses (g)
MASS_MODEL = 63.0             # fuselage, wing, tail, dowel, hubs, IMU, harness, ballast
MASS_ARM_MECH = 52.0          # plunger, yoke, ears, block, cradle, SG90 (per side)
MASS_CASING = 26.0            # moving casing, per side
MASS_ARM_A = MASS_ARM_MECH + MASS_CASING
W_SIDE = (MASS_MODEL / 2 + MASS_ARM_A) / 1000.0 * G   # N per side


# ---------------------------------------------------------------- pumps
class Pump:
    """Listing-derived pump curves. P0 in kPa, Qmax in mL/s."""

    def __init__(self, name, p0, qmax, exponent):
        self.name, self.p0, self.qmax, self.exponent = name, p0, qmax, exponent

    def dp(self, q):
        return max(0.0, self.p0 * (1 - (q / self.qmax) ** self.exponent))


MINI = Pump("Mini submersible, 5 V", 7.8, 28.0, 2)   # 0.8 m head, 1.1-1.6 L/min
R385 = Pump("R385, 12 V", 29.4, 29.0, 1)             # 3 m head, 1.5-2 L/min


def dp_loss(q_mls, area_mm2, k):
    """Minor loss in kPa for q in mL/s through area in mm^2."""
    v = (q_mls * 1e-6) / (area_mm2 * 1e-6)
    return k * RHO * v * v / 2 / 1000.0


def stopped_mini(q):
    return dp_loss(q, 17.3, 10.0)        # 4.7 mm bore, assumed K = 10


def stopped_r385(q):
    return 3.0 + dp_loss(q, 19.6, 50.0)  # assumed 3 kPa cracking, K = 50


def orifice(q, d_mm, cd=0.6):
    a = math.pi / 4 * d_mm ** 2
    v = (q * 1e-6) / (cd * a * 1e-6)
    return RHO * v * v / 2 / 1000.0


def deadhead_pressure(pump, leak):
    """Pressure at the T with the piston stalled: pump flow all goes to the leak."""
    lo, hi = 0.0, pump.qmax
    for _ in range(80):
        q = (lo + hi) / 2
        if pump.dp(q) > leak(q):
            lo = q
        else:
            hi = q
    q = (lo + hi) / 2
    return pump.dp(q), q


def piston_rate_lift(pump, leak, f_needed):
    """Net piston flow (mL/s) at the pressure needed to move the piston."""
    p_req = f_needed / SYR_AREA * 1000.0
    lo, hi = 0.0, pump.qmax
    if pump.dp(0) <= p_req:
        return 0.0
    for _ in range(80):
        q = (lo + hi) / 2
        if pump.dp(q) > p_req:
            lo = q
        else:
            hi = q
    q_pump = (lo + hi) / 2
    lo, hi = 0.0, 200.0
    if leak(0) >= p_req:
        q_leak = 0.0
    else:
        for _ in range(80):
            q = (lo + hi) / 2
            if leak(q) < p_req:
                lo = q
            else:
                hi = q
        q_leak = (lo + hi) / 2
    return max(0.0, q_pump - q_leak)


def piston_rate_lower(pump, series_loss, f_needed):
    """Piston flow (mL/s) when the outlet pump pulls and the piston needs f_needed N of suction."""
    p_req = f_needed / SYR_AREA * 1000.0
    if pump.dp(0) <= p_req:
        return 0.0
    lo, hi = 0.0, pump.qmax
    for _ in range(80):
        q = (lo + hi) / 2
        if pump.dp(q) - series_loss(q) > p_req:
            lo = q
        else:
            hi = q
    return (lo + hi) / 2


CASES = [
    ("4 x mini, plain T", MINI, stopped_mini, MINI, lambda q: 0.0),
    ("R385 lift + mini lower, plain T", R385, stopped_mini, MINI, lambda q: 0.0),
    ("R385 lift + mini lower + 2 mm restrictor (chosen)", R385,
     lambda q: stopped_mini(q) + orifice(q, 2.0), MINI, lambda q: orifice(q, 2.0)),
    ("4 x R385, plain T", R385, stopped_r385, R385, stopped_r385),
]

FRICTION_CASES = (3.0, 5.0)


def force_table():
    rows = []
    for name, lift, leak, lower, series in CASES:
        p, q = deadhead_pressure(lift, leak)
        f_lift = p * SYR_AREA / 1000.0
        row = {"case": name, "p_t": p, "leak": q, "f_lift": f_lift,
               "p_low": lower.dp(0)}
        for ff in FRICTION_CASES:
            need_up = W_SIDE + ff
            need_dn = max(0.0, ff - W_SIDE)
            row[f"up_{ff:.0f}"] = piston_rate_lift(lift, leak, need_up)
            row[f"dn_{ff:.0f}"] = piston_rate_lower(lower, series, need_dn)
            row[f"margin_{ff:.0f}"] = f_lift / need_up
        rows.append(row)
    return rows


# ---------------------------------------------------------------- servo / shaft
SG90_NMM = 1.8 * G * 10       # 1.8 kg.cm in N.mm
MG90S_NMM = 2.2 * G * 10      # 2.2 kg.cm in N.mm


def servo_torque_demand(cg_offset_mm=10.0, k_mm=70.0, alpha_deg_s2=300.0):
    m = MASS_MODEL / 1000.0
    static = m * G * cg_offset_mm
    inertia = m * (k_mm / 1000.0) ** 2
    dynamic = inertia * math.radians(alpha_deg_s2) * 1000.0
    return static, dynamic, static + dynamic


def round_section(d):
    return math.pi * d ** 4 / 64, math.pi * d ** 4 / 32


def tube_section(od, id_):
    return math.pi * (od ** 4 - id_ ** 4) / 64, math.pi * (od ** 4 - id_ ** 4) / 32


def shaft_report():
    i, j = round_section(DOWEL_D)
    wood_e, wood_g = 10000.0, 700.0
    sag = (MASS_MODEL / 1000 * G) * DOWEL_FREE ** 3 / (48 * wood_e * i)
    k_wood = wood_g * j / DOWEL_FREE
    it, jt = tube_section(6.0, 5.0)
    k_alu = 26000.0 * jt / DOWEL_FREE
    per_deg = math.radians(1)
    return {
        "sag_mm": sag,
        "k_wood_nmm_deg": k_wood * per_deg,
        "k_alu_nmm_deg": k_alu * per_deg,
        "fight_3deg_wood": k_wood * per_deg * 3,
        "fight_3deg_alu": k_alu * per_deg * 3,
    }


# ---------------------------------------------------------------- electrical
def power_budget_a():
    r385 = 0.7       # A at 12 V, top of listing range
    mini = 0.2       # A at 5 V
    servo_move = 0.25
    servo_stall = 0.65
    eff = 0.85
    buck = lambda i5: i5 * 5 / 12 / eff
    typ = 2 * r385 * 0.7 + buck(2 * servo_move)         # both lifting at 70 % duty
    mixed = r385 + buck(mini + 2 * servo_move)          # one lifting, one lowering
    worst = 2 * r385 + buck(2 * servo_stall)            # both dead-headed and both servos stalled
    capped = 2 * r385 * 0.8 + buck(2 * servo_stall)     # firmware caps duty at 80 %
    return {"typ": typ, "mixed": mixed, "worst": worst, "capped": capped}


def power_budget_b():
    return {"typ": 2 * 0.30, "worst": 2 * 0.70}


# ---------------------------------------------------------------- pitch clearance
# (X forward of the axis, Z above the axis) of the lowest features: prop tip, fin tip, ball, nose
SIDE_LOW_POINTS = [(-103.8, -23.7), (-103.8, 32.5), (-82.7, -26.0), (92.0, -22.5), (115.0, -6.7)]


def lowest_point(pitch_deg):
    """Lowest Z below the axis (negative) at a pitch angle."""
    a = math.radians(pitch_deg)
    return min(x * math.sin(a) + z * math.cos(a) for x, z in SIDE_LOW_POINTS)


if __name__ == "__main__":
    print(f"Scale 1:{SCALE}: span {SPAN:.0f}, length {LENGTH:.0f}, height {scaled(MQ9_HEIGHT_M):.0f} mm")
    print(f"Wing tip Y {WING_TIP_Y:.1f}; hub {HUB_FACE_IN:.1f}-{HORN_FACE:.1f}; spline {SHAFT_TOP:.1f}; "
          f"tab plane {TAB_PLANE:.1f}; servo base {SERVO_BASE:.1f} (platform edge {HALF:.0f})")
    print(f"Dowel: free {DOWEL_FREE:.0f}, cut {DOWEL_CUT:.0f}")
    print(f"Syringe area {SYR_AREA:.0f} mm2, stroke {STROKE:.1f} mm for {USABLE_ML:.0f} mL")
    print(f"Thumb flange Z {THUMB_MIN_Z:.0f}-{THUMB_MAX_Z:.0f}; pitch axis Z {ZP_A_MIN:.0f}-{ZP_A_MAX:.0f}, mid {ZP_A_MID:.0f}")
    print(f"Roll max +/-{ROLL_MAX_DEG:.1f} deg, pin span {PIN_SPAN:.0f}, slot travel {SLOT_TRAVEL:.1f} mm")
    print(f"Load per side {W_SIDE:.2f} N ({W_SIDE / SYR_AREA * 1000:.2f} kPa)")
    print(f"Reservoir: working {WORKING_ML:.0f} mL, reserve {RESERVE_ML:.0f} mL, fill {FILL_ML:.0f} mL, "
          f"tub {TUB_L:.0f} x {TUB_W:.0f} x {TUB_H:.0f} mm = {TUB_CAPACITY_ML:.0f} mL; level change {LEVEL_CHANGE:.1f} mm; "
          f"prime {PRIME_ML:.0f} mL")
    print()
    for r in force_table():
        print(f"{r['case']}:")
        print(f"  stalled-piston T pressure {r['p_t']:.1f} kPa at {r['leak']:.1f} mL/s leak -> lift force {r['f_lift']:.1f} N")
        print(f"  suction available {r['p_low']:.1f} kPa")
        for ff in FRICTION_CASES:
            print(f"  friction {ff:.0f} N: margin {r[f'margin_{ff:.0f}']:.2f}, "
                  f"up {r[f'up_{ff:.0f}']:.1f} mL/s ({r[f'up_{ff:.0f}'] * 1000 / SYR_AREA:.1f} mm/s), "
                  f"down {r[f'dn_{ff:.0f}']:.1f} mL/s ({r[f'dn_{ff:.0f}'] * 1000 / SYR_AREA:.1f} mm/s)")
    print()
    print("Servo demand N.mm (static, dynamic, total):", tuple(round(x, 1) for x in servo_torque_demand()))
    print(f"SG90 {SG90_NMM:.0f} N.mm, MG90S {MG90S_NMM:.0f} N.mm")
    print("Shaft:", {k: round(v, 2) for k, v in shaft_report().items()})
    print("Power A (A at 12 V):", {k: round(v, 2) for k, v in power_budget_a().items()})
    print("Power B (A at 5 V):", power_budget_b())
    for deg in (30, 35, -30, -35):
        print(f"Lowest point at {deg:+d} deg pitch: {lowest_point(deg):.0f} mm below axis")
