"""Production MQ-9A outline at 1:48.

Shape measured from public-domain USAF photographs, with overall size from the USAF fact sheet.
Internal units are metres: x aft from the nose tip, y to the right wing, z above the nose chine line.
Everything drawn or rendered is converted to model mm about the shaft axis: X forward, Y right, Z up.
"""
import math

import asracs_calcs as C
from dwg import INK, THIN, MUTED, PHANTOM

S = 1000.0 / C.SCALE
X_AXIS = C.MODEL_AXIS_X_M        # shaft station aft of the nose
Z_AXIS = C.MODEL_AXIS_Z_M        # shaft height above the chine
BODY = "#c8ced5"
BODY2D = "#dde2e8"
DARK = "#3a4046"
GLASS = "#141a20"
Y_TIP = C.WING_TIP_Y / S


def pchip(points):
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        for i in range(n - 1):
            if x <= xs[i + 1]:
                t = (x - xs[i]) / h[i]
                a = (2 * t ** 3 - 3 * t ** 2 + 1) * ys[i]
                b = (t ** 3 - 2 * t ** 2 + t) * h[i] * m[i]
                c = (-2 * t ** 3 + 3 * t ** 2) * ys[i + 1]
                e = (t ** 3 - t ** 2) * h[i] * m[i + 1]
                return a + b + c + e
        return ys[-1]

    return f


TOP = pchip([(0, 0), (.06, .09), (.15, .175), (.35, .31), (.66, .57), (.98, .77), (1.36, .87), (1.80, .81), (2.24, .71),
             (2.68, .585), (3.06, .515), (3.6, .50), (4.76, .50), (6.08, .56), (7.0, .60), (8.0, .70), (9.0, .84),
             (9.8, .86), (10.18, .77), (10.47, .70)])
BOT = pchip([(0, 0), (.09, -.14), (.35, -.28), (.66, -.32), (2.24, -.31), (2.93, -.295), (5.0, -.284), (6.5, -.24),
             (8.04, -.148), (9.0, -.02), (9.65, .114), (10.47, .36)])
WAIST = pchip([(0, 0), (3, .02), (5, .06), (6.5, .12), (8, .22), (9.2, .36), (10.47, .53)])
WIDTH = pchip([(0, 0), (.06, .11), (.15, .2), (.3, .31), (.6, .45), (1.0, .56), (1.5, .61), (2.2, .60), (3.0, .54),
               (4.0, .47), (5.2, .42), (6.5, .38), (7.5, .38), (8.3, .40), (9.0, .40), (9.8, .33), (10.2, .26), (10.47, .21)])
STATIONS = [0, .03, .06, .1, .15, .22, .3, .4, .52, .66, .82, .98, 1.16, 1.36, 1.58, 1.8, 2.02, 2.24, 2.46, 2.68, 2.87,
            3.06, 3.4, 3.8, 4.3, 4.76, 5.2, 5.6, 6.08, 6.5, 7, 7.5, 8, 8.5, 9, 9.4, 9.8, 10, 10.18, 10.33, 10.47]

NAC_X = [7.65, 7.8, 8.0, 8.29, 8.65, 9.0, 9.3, 9.5, 9.7, 9.9]
NAC_TOP = pchip([(7.65, .90), (8.0, 1.01), (8.29, 1.08), (9.0, 1.14), (9.5, 1.07), (9.9, .86)])
NAC_W = pchip([(7.65, .23), (8.3, .29), (9.0, .30), (9.5, .26), (9.9, .12)])
NAC_RZ = .24

WING_Y0 = .40
WING_LE = lambda y: 5.04 + (5.28 - 5.04) * (y - WING_Y0) / (Y_TIP - WING_Y0)
WING_TE = lambda y: 6.72 + (6.00 - 6.72) * (y - WING_Y0) / (Y_TIP - WING_Y0)
WING_T = lambda y: .288 + (.096 - .288) * (y - WING_Y0) / (Y_TIP - WING_Y0)
WING_MID = lambda y: Z_AXIS + (1.0 + (4.2 - 1.0) * (y - WING_Y0) / (Y_TIP - WING_Y0)) / S

TAIL_ROOT = ((8.43, .25, .72), (9.57, .25, .72))
TAIL_TIP = ((9.03, 1.84, 2.05), (9.57, 1.84, 2.05))
FIN = ((8.39, -.12), (8.89, -.96), (9.49, -.93), (9.54, .10))
BALL = (1.10, -.51, .245)
MUSH_X = 3.39
PROP_X = 10.50
PROP_Z = .53
PROP_R = 1.35
CHORD = pchip([(.2, .12), (.5, .24), (.9, .27), (1.2, .2), (1.35, .08)])
BLADE_AZ = (78, 198, 318)
BLADE_BETA = 38


def XM(x):
    return (X_AXIS - x) * S


def ZM(z):
    return (z - Z_AXIS) * S


def section(x, nu=2.4, nl=2.9, up=14, low=10):
    """Fuselage ring at station x, as (y, z) in metres. A small ledge at the waist forms the chine."""
    zt, zb, zw, w = TOP(x), BOT(x), WAIST(x), WIDTH(x)
    k = 1 - .12 * min(1.0, x / .5)
    wl = w * k
    pts = []
    for i in range(up + 1):
        t = math.pi * i / up
        c, s = math.cos(t), math.sin(t)
        pts.append((w * math.copysign(abs(c) ** (2 / nu), c), zw + (zt - zw) * abs(s) ** (2 / nu)))
    for i in range(low + 1):
        t = math.pi + math.pi * i / low
        c, s = math.cos(t), math.sin(t)
        pts.append((wl * math.copysign(abs(c) ** (2 / nl), c), zw - (zw - zb) * abs(s) ** (2 / nl)))
    return pts


def airfoil(s):
    """Half thickness as a fraction of the maximum thickness, for chord fraction s."""
    return (.2969 * math.sqrt(s) - .126 * s - .3516 * s ** 2 + .2843 * s ** 3 - .1036 * s ** 4) / .15 / 2 * 1.0


def blade_outline(az_deg):
    a = math.radians(az_deg)
    er = (0, math.cos(a), math.sin(a))
    et = (0, -math.sin(a), math.cos(a))
    b = math.radians(BLADE_BETA)
    ec = (math.sin(b), et[1] * math.cos(b), et[2] * math.cos(b))
    rs = [.2, .35, .5, .7, .9, 1.05, 1.2, 1.3, 1.35]
    lead, trail = [], []
    for r in rs:
        c = CHORD(r)
        base = (PROP_X, er[1] * r, PROP_Z + er[2] * r)
        lead.append((base[0] + ec[0] * c / 2, base[1] + ec[1] * c / 2, base[2] + ec[2] * c / 2))
        trail.append((base[0] - ec[0] * c / 2, base[1] - ec[1] * c / 2, base[2] - ec[2] * c / 2))
    return lead, trail, rs


# ---------------------------------------------------------------- 2D views
def _rot(X, Z, pitch):
    a = math.radians(pitch)
    return X * math.cos(a) - Z * math.sin(a), X * math.sin(a) + Z * math.cos(a)


def side(v, zp, pitch=0.0, phantom=False, x0=0.0, detail=True):
    """Right side elevation, nose to the right. v maps (X forward, Z up) in mm."""
    c = "phan" if phantom else "vis"
    fill = None if phantom else BODY2D

    def p(x, z):
        X, Z = _rot(XM(x), ZM(z), pitch)
        return x0 + X, zp + Z

    tail = [p(TAIL_ROOT[0][0], TAIL_ROOT[0][2]), p(TAIL_TIP[0][0], TAIL_TIP[0][2]), p(TAIL_TIP[1][0], TAIL_TIP[1][2]),
            p(TAIL_ROOT[1][0], TAIL_ROOT[1][2])]
    v.poly(tail, c, fill=fill)
    v.poly([p(a, b) for a, b in FIN], c, fill=fill)
    xs = [i * .12 for i in range(0, 88)] + [10.47]
    outline = [p(x, TOP(x)) for x in xs] + [p(x, BOT(x)) for x in xs[::-1]]
    v.poly(outline, c, fill=fill)
    nac = [p(x, NAC_TOP(x)) for x in NAC_X]
    if not phantom:
        v.poly(nac + [p(9.9, .8), p(7.65, .68)], "", fill=fill)
        v.line(nac[0][0], nac[0][1], p(7.65, .68)[0], p(7.65, .68)[1], "vis")
    v.poly(nac, c, closed=False)
    # sensor ball, on a short neck
    bx, bz = p(BALL[0], BALL[1])
    v.circle(bx, bz, BALL[2] * S, c, fill="#9aa3ad" if not phantom else None)
    if phantom:
        return
    if detail:
        # chine line, intake mouth, sensor window
        v.poly([p(x, WAIST(x)) for x in [i * .2 for i in range(0, 48)]], "thin", closed=False)
        v.poly([p(7.65, .68), p(7.65, .90), p(7.72, .90), p(7.72, .68)], "thin", fill=GLASS)
        wx, wz = p(BALL[0] - .09, BALL[1] - .03)
        v.circle(wx, wz, .13 * S, "thin", fill=GLASS)
        # mushroom antenna, blade antennas, pitot
        v.poly([p(MUSH_X - .05, .50), p(MUSH_X - .05, .72), p(MUSH_X + .05, .72), p(MUSH_X + .05, .50)], "thin", fill=BODY2D)
        v.poly([p(MUSH_X - .18, .72), p(MUSH_X - .1, .80), p(MUSH_X + .1, .80), p(MUSH_X + .18, .72)], "vis", fill=BODY2D)
        v.poly([p(4.0, .50), p(4.05, .62), p(4.14, .62), p(4.16, .50)], "thin", fill=DARK)
        v.poly([p(6.75, .57), p(7.0, .86), p(7.08, .86), p(6.95, .59)], "thin", fill=BODY2D)
        a = p(0, .02)
        b = p(-.62, .02)
        v.line(a[0], a[1], b[0], b[1], "thin")
    # wing root section
    root = []
    c0, c1 = WING_LE(WING_Y0), WING_TE(WING_Y0)
    tmax, zm = WING_T(WING_Y0), WING_MID(WING_Y0)
    ss = [0, .02, .06, .12, .2, .3, .45, .6, .8, 1]
    for s in ss:
        root.append(p(c0 + (c1 - c0) * s, zm + airfoil(s) * tmax))
    for s in ss[::-1]:
        root.append(p(c0 + (c1 - c0) * s, zm - airfoil(s) * tmax))
    v.poly(root, "thin", fill="#ffffff")
    # spinner and blades
    for az in BLADE_AZ:
        lead, trail, rs = blade_outline(az)
        pts = [p(q[0], q[2]) for q in lead] + [p(q[0], q[2]) for q in trail[::-1]]
        v.poly(pts, "thin", fill=DARK)
    sp = [(10.47, .215), (10.6, .2), (10.75, .15), (10.88, .09), (10.97, 0)]
    v.poly([p(a_, PROP_Z + b_) for a_, b_ in sp] + [p(a_, PROP_Z - b_) for a_, b_ in sp[::-1]], "thin", fill=DARK)


def top(v, opacity=None, detail=True):
    """Top view, nose up. v maps (Y right, X forward) in mm."""
    fill = BODY2D

    def p(y, x):
        return y * S, XM(x)

    for sg in (1, -1):
        v.poly([p(sg * TAIL_ROOT[0][1], TAIL_ROOT[0][0]), p(sg * TAIL_TIP[0][1], TAIL_TIP[0][0]),
                p(sg * TAIL_TIP[1][1], TAIL_TIP[1][0]), p(sg * TAIL_ROOT[1][1], TAIL_ROOT[1][0])], "vis", fill=fill,
               opacity=opacity)
    wing = [p(-Y_TIP, WING_LE(Y_TIP)), p(-WING_Y0, WING_LE(WING_Y0)), p(WING_Y0, WING_LE(WING_Y0)), p(Y_TIP, WING_LE(Y_TIP)),
            p(Y_TIP, WING_TE(Y_TIP)), p(WING_Y0, WING_TE(WING_Y0)), p(-WING_Y0, WING_TE(WING_Y0)), p(-Y_TIP, WING_TE(Y_TIP))]
    v.poly(wing, "vis", fill=fill, opacity=opacity)
    if detail:
        for sg in (1, -1):
            f = lambda y: WING_TE(y) - .24 * (WING_TE(y) - WING_LE(y))
            # flap and aileron lines
            v.poly([p(sg * .5, f(.5)), p(sg * 6.2, f(6.2)), p(sg * 6.2, WING_TE(6.2))], "thin", closed=False)
            v.poly([p(sg * 6.25, WING_TE(6.25)), p(sg * 6.25, f(6.25)), p(sg * 9.7, f(9.7)), p(sg * 9.7, WING_TE(9.7))], "thin",
                   closed=False)
            for y in (2.7, 5.4):
                v.poly([p(sg * (y - .05), WING_TE(y) - .55), p(sg * (y + .05), WING_TE(y) - .55),
                        p(sg * (y + .05), WING_TE(y) + .06), p(sg * (y - .05), WING_TE(y) + .06)], "thin", fill="#ffffff")
            for y in (2.0, 3.8, 5.6):
                v.poly([p(sg * y, WING_LE(y) + .15), p(sg * y, WING_LE(y) + .6)], "hid", closed=False)
    ws = [i * .12 for i in range(0, 88)] + [10.47]
    outline = [p(WIDTH(x), x) for x in ws] + [p(-WIDTH(x), x) for x in ws[::-1]]
    v.poly(outline, "vis", fill=fill, opacity=opacity)
    if detail:
        nac = [p(NAC_W(x), x) for x in NAC_X] + [p(-NAC_W(x), x) for x in NAC_X[::-1]]
        v.poly(nac, "thin", fill=fill)
        v.poly([p(-.2, 7.65), p(.2, 7.65), p(.2, 7.72), p(-.2, 7.72)], "thin", fill=GLASS)
        v.circle(0, XM(MUSH_X), .17 * S, "thin", fill=fill)
        a, b = p(0, 0), p(0, -.62)
        v.line(a[0], a[1], b[0], b[1], "thin")
        # hood line behind the SATCOM dome
        v.poly([p(.43, 3.3), p(.3, 3.05), p(0, 2.9), p(-.3, 3.05), p(-.43, 3.3)], "thin", closed=False)
    for az in BLADE_AZ:
        lead, trail, _ = blade_outline(az)
        pts = [p(q[1], q[0]) for q in lead] + [p(q[1], q[0]) for q in trail[::-1]]
        v.poly(pts, "thin", fill=DARK)
    sp = [(10.47, .215), (10.6, .2), (10.75, .15), (10.88, .09), (10.97, 0)]
    v.poly([p(b_, a_) for a_, b_ in sp] + [p(-b_, a_) for a_, b_ in sp[::-1]], "thin", fill=DARK)
    if detail:
        for sg, col in ((-1, "#c8321f"), (1, "#1f8a4c")):
            a = p(sg * (Y_TIP - .03), WING_LE(Y_TIP) + .3)
            v.circle(a[0], a[1], 1.4, "thin", fill=col)


def rear(v, zp, c="vis", detail=True):
    """Rear elevation, right wing on the viewer's right. v maps (Y, Z) in mm."""
    def ring(x):
        return [(y * S, zp + ZM(z)) for y, z in section(x)]

    bx = BALL
    v.circle(0, zp + ZM(bx[1]), bx[2] * S, c, fill="#9aa3ad")
    v.poly(ring(1.5), c, fill=BODY2D)
    if detail:
        for sg in (1, -1):
            for y in (2.0, 3.8, 5.6):
                z = WING_MID(y) - WING_T(y) / 2
                v.poly([(sg * (y - .03) * S, zp + ZM(z)), (sg * (y + .03) * S, zp + ZM(z)),
                        (sg * (y + .03) * S, zp + ZM(z - .15)), (sg * (y - .03) * S, zp + ZM(z - .15))], "thin", fill=DARK)
    ys = [WING_Y0, 2, 4, 6, 8, Y_TIP]
    for sg in (1, -1):
        up = [(sg * y * S, zp + ZM(WING_MID(y) + WING_T(y) / 2)) for y in ys]
        dn = [(sg * y * S, zp + ZM(WING_MID(y) - WING_T(y) / 2)) for y in ys[::-1]]
        v.poly(up + dn, c, fill=BODY2D)
    nx = [(NAC_W(9.0) * S * math.cos(a * math.pi / 18), zp + ZM(NAC_TOP(9.0) - NAC_RZ + NAC_RZ * math.sin(a * math.pi / 18)))
          for a in range(36)]
    v.poly(nx, c, fill=BODY2D)
    for sg in (1, -1):
        v.poly([(sg * TAIL_ROOT[0][1] * S, zp + ZM(TAIL_ROOT[0][2])), (sg * TAIL_TIP[0][1] * S, zp + ZM(TAIL_TIP[0][2])),
                (sg * TAIL_TIP[0][1] * S, zp + ZM(TAIL_TIP[0][2] - .05)),
                (sg * TAIL_ROOT[0][1] * S, zp + ZM(TAIL_ROOT[0][2] - .12))], c, fill=BODY2D)
    v.poly([(-.03 * S, zp + ZM(.12)), (.03 * S, zp + ZM(.12)), (.02 * S, zp + ZM(-.94)), (-.02 * S, zp + ZM(-.94))], c, fill=DARK)
    if detail:
        v.circle(0, zp + ZM(PROP_Z), PROP_R * S, "hid")
        for az in BLADE_AZ:
            lead, trail, _ = blade_outline(az)
            pts = [(q[1] * S, zp + ZM(q[2])) for q in lead] + [(q[1] * S, zp + ZM(q[2])) for q in trail[::-1]]
            v.poly(pts, "thin", fill=DARK)
        v.circle(0, zp + ZM(PROP_Z), .215 * S, "thin", fill=DARK)


# ---------------------------------------------------------------- 3D mesh
def mesh(sc, zp, pitch=0.0, roll=0.0, x0=0.0, y0=0.0, wing_detail=True):
    pa, ra = math.radians(pitch), math.radians(roll)
    cp, sp_, cr, sr = math.cos(pa), math.sin(pa), math.cos(ra), math.sin(ra)

    def T(x, y, z):
        X, Y, Z = XM(x), y * S, ZM(z)
        X2, Z2 = X * cp - Z * sp_, X * sp_ + Z * cp
        Y3, Z3 = Y * cr - Z2 * sr, Y * sr + Z2 * cr
        return (x0 + X2, y0 + Y3, zp + Z3)

    # fuselage rings
    rings = [(x, section(x)) for x in STATIONS]
    for (xa, ra_), (xb, rb) in zip(rings, rings[1:]):
        n = len(ra_)
        tone = BODY
        if xa >= 9.6:
            tone = "#8d949c"
        if xa >= 10.0:
            tone = "#555b62"
        ref = T((xa + xb) / 2, 0, (WAIST((xa + xb) / 2) + (TOP((xa + xb) / 2) + BOT((xa + xb) / 2)) / 2) / 2)
        for i in range(n):
            j = (i + 1) % n
            q = [T(xa, *ra_[i]), T(xa, *ra_[j]), T(xb, *rb[j]), T(xb, *rb[i])]
            col = tone
            if i == 14 or i == n - 1:      # the ledge between the upper and lower arcs is the chine
                col = "#6f767e"
            elif i > 14 and xa < 9.6:      # underside sits in shadow below the chine
                col = "#aab1b9"
            sc.poly(q, col, ref, gloss=.22)
    # dorsal engine nacelle and intake
    m = 16
    nac = []
    for x in NAC_X:
        rz = NAC_RZ
        zc = NAC_TOP(x) - rz
        nac.append((x, [(NAC_W(x) * math.cos(2 * math.pi * k / m), zc + rz * math.sin(2 * math.pi * k / m)) for k in range(m)], zc))
    for (xa, ra_, za), (xb, rb, zb) in zip(nac, nac[1:]):
        ref = T((xa + xb) / 2, 0, (za + zb) / 2)
        for k in range(m):
            j = (k + 1) % m
            sc.poly([T(xa, *ra_[k]), T(xa, *ra_[j]), T(xb, *rb[j]), T(xb, *rb[k])], BODY, ref, gloss=.22)
    x, r0, z0 = nac[0]
    sc.poly([T(x, a * .86, z0 + (b - z0) * .86) for a, b in r0], GLASS, T(x + .3, 0, z0), gloss=0)
    # wings
    span = [WING_Y0 + (Y_TIP - WING_Y0) * k / 16 for k in range(17)]
    chord = [0, .03, .09, .2, .35, .55, .78, 1]
    for sg in (1, -1):
        for ya, yb in zip(span, span[1:]):
            la, ta, tha, ma = WING_LE(ya), WING_TE(ya), WING_T(ya), WING_MID(ya)
            lb, tb, thb, mb = WING_LE(yb), WING_TE(yb), WING_T(yb), WING_MID(yb)
            for s0, s1 in zip(chord, chord[1:]):
                for updown in (1, -1):
                    q = [T(la + (ta - la) * s0, sg * ya, ma + updown * airfoil(s0) * tha),
                         T(la + (ta - la) * s1, sg * ya, ma + updown * airfoil(s1) * tha),
                         T(lb + (tb - lb) * s1, sg * yb, mb + updown * airfoil(s1) * thb),
                         T(lb + (tb - lb) * s0, sg * yb, mb + updown * airfoil(s0) * thb)]
                    ref = T((la + ta) / 2, sg * (ya + yb) / 2, ma)
                    sc.poly(q, BODY, ref, gloss=.2)
        # wing tip cap and nav light
        s_all = [0, .05, .2, .4, .7, 1]
        lt, tt, th, mt = WING_LE(Y_TIP), WING_TE(Y_TIP), WING_T(Y_TIP), WING_MID(Y_TIP)
        cap = [T(lt + (tt - lt) * s, sg * Y_TIP, mt + airfoil(s) * th) for s in s_all] + \
              [T(lt + (tt - lt) * s, sg * Y_TIP, mt - airfoil(s) * th) for s in s_all[::-1]]
        sc.poly(cap, BODY, T(lt + .3, sg * (Y_TIP - .3), mt))
        col = "#c8321f" if sg < 0 else "#1f8a4c"
        n0 = T(lt + .02, sg * (Y_TIP - .02), mt)
        n1 = T(lt + .26, sg * (Y_TIP - .02), mt)
        sc.line3d(n0, n1, col, 2.2, bias=-4)
        if wing_detail:
            for y in (2.7, 5.4):
                te = WING_TE(y)
                zs = WING_MID(y) + .04
                sc.box_world(T, te - .55, te + .06, sg * y - .05, sg * y + .05, zs, zs + .06, "#e9edf1")
            for y in (2.0, 3.8, 5.6):
                le = WING_LE(y)
                zs = WING_MID(y) - WING_T(y) * .35
                sc.box_world(T, le + .15, le + .6, sg * y - .03, sg * y + .03, zs - .16, zs, DARK)
            for y in (7.2, 8.6):
                te = WING_TE(y)
                zs = WING_MID(y) - .02
                sc.box_world(T, te - .34, te - .02, sg * y - .04, sg * y + .04, zs - .08, zs, DARK)
    # V-tail
    rows, cols = 6, 4
    for sg in (1, -1):
        (r0x, r0y, r0z), (r1x, _, _) = TAIL_ROOT
        (t0x, t0y, t0z), (t1x, _, _) = TAIL_TIP
        for i in range(rows):
            f0, f1 = i / rows, (i + 1) / rows
            for j in range(cols):
                g0, g1 = j / cols, (j + 1) / cols

                def pt(f, g):
                    le = r0x + (t0x - r0x) * f
                    te = r1x + (t1x - r1x) * f
                    return T(le + (te - le) * g, sg * (r0y + (t0y - r0y) * f), r0z + (t0z - r0z) * f)

                sc.poly([pt(f0, g0), pt(f0, g1), pt(f1, g1), pt(f1, g0)], "#b9c0c8", two_sided=True, gloss=.15)
    # ventral fin
    a0, a1, a2, a3 = FIN
    for i in range(4):
        f0, f1 = i / 4, (i + 1) / 4

        def fp(f, g):
            lx = a0[0] + (a1[0] - a0[0]) * f
            lz = a0[1] + (a1[1] - a0[1]) * f
            tx = a3[0] + (a2[0] - a3[0]) * f
            tz = a3[1] + (a2[1] - a3[1]) * f
            return T(lx + (tx - lx) * g, 0, lz + (tz - lz) * g)

        for j in range(3):
            g0, g1 = j / 3, (j + 1) / 3
            sc.poly([fp(f0, g0), fp(f0, g1), fp(f1, g1), fp(f1, g0)], "#aab1b9", two_sided=True, gloss=.1)
    # sensor ball with neck and window
    bx, bz, br = BALL
    lat, lon = 10, 16
    ref = T(bx, 0, bz)
    for i in range(lat):
        t0, t1 = -math.pi / 2 + math.pi * i / lat, -math.pi / 2 + math.pi * (i + 1) / lat
        for j in range(lon):
            p0, p1 = 2 * math.pi * j / lon, 2 * math.pi * (j + 1) / lon

            def sp(t, ph):
                return T(bx - br * math.cos(t) * math.cos(ph), br * math.cos(t) * math.sin(ph), bz + br * math.sin(t))

            ph_c = (p0 + p1) / 2
            t_c = (t0 + t1) / 2
            window = abs(math.atan2(math.sin(ph_c), math.cos(ph_c))) < .75 and -.7 < t_c < .55
            sc.poly([sp(t0, p0), sp(t0, p1), sp(t1, p1), sp(t1, p0)], GLASS if window else "#9aa3ad", ref,
                    gloss=.5 if window else .25)
    # mushroom antenna and blades
    sc.revolve_z(T, MUSH_X, 0, [(.055, .49), (.055, .72), (.18, .73), (.16, .78), (.09, .81), (0, .82)], BODY)
    sc.plate_world(T, [(4.0, 0, .49), (4.05, 0, .62), (4.14, 0, .62), (4.16, 0, .49)], DARK)
    sc.plate_world(T, [(6.75, 0, .56), (7.0, 0, .86), (7.08, 0, .86), (6.95, 0, .58)], "#b9c0c8")
    sc.line3d(T(0, 0, .02), T(-.62, 0, .02), "#6a7078", 1.1, bias=-2)
    # spinner and blades
    sp_prof = [(10.47, .215), (10.6, .2), (10.75, .15), (10.88, .09), (10.97, .001)]
    nsp = 14
    for (xa, ra2), (xb, rb2) in zip(sp_prof, sp_prof[1:]):
        for k in range(nsp):
            a, b = 2 * math.pi * k / nsp, 2 * math.pi * (k + 1) / nsp
            sc.poly([T(xa, ra2 * math.cos(a), PROP_Z + ra2 * math.sin(a)), T(xa, ra2 * math.cos(b), PROP_Z + ra2 * math.sin(b)),
                     T(xb, rb2 * math.cos(b), PROP_Z + rb2 * math.sin(b)), T(xb, rb2 * math.cos(a), PROP_Z + rb2 * math.sin(a))],
                    "#2b3036", T((xa + xb) / 2, 0, PROP_Z), gloss=.4)
    for az in BLADE_AZ:
        lead, trail, rs = blade_outline(az)
        for i in range(len(rs) - 1):
            col = "#d6a31e" if rs[i] >= 1.2 else "#1f2327"
            sc.poly([T(*lead[i]), T(*lead[i + 1]), T(*trail[i + 1]), T(*trail[i])], col, two_sided=True, gloss=.3)
