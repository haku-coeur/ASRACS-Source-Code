"""Export the final plan's MQ-9 mesh as a self-contained Three.js data module.

The source is plan/source/mq9.py. No aircraft geometry is invented here.
Plan world coordinates are model millimetres about the shaft (X forward,
Y right, Z up); Three coordinates are full-size metres (Y, Z, -X) * 0.048.
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "plan" / "source"))
import asracs_calcs as calcs  # noqa: E402
import dwg  # noqa: E402
import mq9  # noqa: E402

OUT = ROOT / "dashboard" / "js" / "mq9-geometry.js"
SCALE = calcs.SCALE / 1000.0
PROP_PIVOT = (0.0, (mq9.PROP_Z - calcs.MODEL_AXIS_Z_M),
              (mq9.PROP_X - calcs.MODEL_AXIS_X_M))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def to_three(p):
    return (p[1] * SCALE, p[2] * SCALE, -p[0] * SCALE)


def area2(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def in_triangle(p, a, b, c, sign):
    return (sign * area2(a, b, p) >= -1e-9 and
            sign * area2(b, c, p) >= -1e-9 and
            sign * area2(c, a, p) >= -1e-9)


def triangulate(points):
    """Ear-clip a planar polygon, including the curved fuselage and tip caps."""
    if len(points) < 3:
        return []
    # Pick the most stable projected plane from a Newell normal.
    normal = [0.0, 0.0, 0.0]
    for a, b in zip(points, points[1:] + points[:1]):
        normal[0] += (a[1] - b[1]) * (a[2] + b[2])
        normal[1] += (a[2] - b[2]) * (a[0] + b[0])
        normal[2] += (a[0] - b[0]) * (a[1] + b[1])
    axis = max(range(3), key=lambda i: abs(normal[i]))
    axes = [i for i in range(3) if i != axis]
    flat = [(p[axes[0]], p[axes[1]]) for p in points]
    signed = sum(a[0] * b[1] - b[0] * a[1]
                 for a, b in zip(flat, flat[1:] + flat[:1]))
    if abs(signed) < 1e-12:
        return []
    sign = 1 if signed > 0 else -1
    remaining = list(range(len(points)))
    triangles = []
    while len(remaining) > 3:
        found = False
        for k in range(len(remaining)):
            i0, i1, i2 = (remaining[(k - 1) % len(remaining)],
                          remaining[k], remaining[(k + 1) % len(remaining)])
            if sign * area2(flat[i0], flat[i1], flat[i2]) <= 1e-12:
                continue
            if any(in_triangle(flat[j], flat[i0], flat[i1], flat[i2], sign)
                   for j in remaining if j not in (i0, i1, i2)):
                continue
            triangles.append((i0, i1, i2))
            remaining.pop(k)
            found = True
            break
        if not found:
            # Degenerate sliver: remove the least curved corner and continue.
            k = min(range(len(remaining)), key=lambda x: abs(area2(
                flat[remaining[(x - 1) % len(remaining)]], flat[remaining[x]],
                flat[remaining[(x + 1) % len(remaining)]])))
            remaining.pop(k)
    if len(remaining) == 3:
        triangles.append(tuple(remaining))
    return triangles


class Collector(dwg.Scene):
    def __init__(self):
        # Deliberately skip Scene's camera and painter sorting. Its inherited
        # box_world/plate_world/revolve_z call our collector poly directly.
        self.faces = defaultdict(list)
        self.lines = defaultdict(list)
        self.face_count = 0

    def poly(self, pts, color, ref=None, two_sided=False, **_):
        points = [to_three(tuple(p)) for p in pts]
        if len(points) < 3:
            return
        # Propeller and spinner begin aft of the last fuselage ring. All
        # vertices must be aft of station 10.40 m to keep the airframe static.
        part = ("propeller" if min(p[2] for p in points) >
                (10.40 - calcs.MODEL_AXIS_X_M) else "airframe")
        origin = PROP_PIVOT if part == "propeller" else (0.0, 0.0, 0.0)
        local = [sub(p, origin) for p in points]
        ref3 = to_three(ref) if ref is not None else None
        triangles = triangulate(local)
        for indices in triangles:
            tri = [local[i] for i in indices]
            n = cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]))
            if dot(n, n) < 1e-15:
                continue
            if ref3 is not None:
                centre = tuple(sum(points[i][j] for i in indices) / 3 for j in range(3))
                if dot(n, sub(centre, ref3)) < 0:
                    tri[1], tri[2] = tri[2], tri[1]
            self.faces[(part, color, bool(two_sided))].extend(round(c, 6) for p in tri for c in p)
            self.face_count += 1

    def line3d(self, a, b, color, width=1.6, bias=0.0):
        del width, bias
        self.lines[color].extend(round(c, 6) for p in (to_three(a), to_three(b)) for c in p)


def main():
    collector = Collector()
    mq9.mesh(collector, 0.0)
    sources = {str(p.relative_to(ROOT)).replace("\\", "/"): hashlib.sha256(p.read_bytes()).hexdigest()
               for p in (ROOT / "plan/source/mq9.py", ROOT / "plan/source/dwg.py",
                         ROOT / "plan/source/asracs_calcs.py")}
    data = {
        "metadata": {
            "source": "ASRACS final Version B plan/source/mq9.py mesh()",
            "sourceSha256": sources,
            "scale": "1:48 model mm converted to full-size metres",
            "axes": "Three [plan Y, plan Z, -plan X]",
            "shaftStationMetresFromNose": calcs.MODEL_AXIS_X_M,
            "shaftHeightMetresAboveChine": calcs.MODEL_AXIS_Z_M,
            "spanMetres": calcs.SPAN * SCALE,
            "propellerPivot": PROP_PIVOT,
            "triangles": collector.face_count,
        },
        "meshes": [{"part": part, "color": color, "twoSided": sided, "positions": positions}
                   for (part, color, sided), positions in sorted(collector.faces.items())],
        "lines": [{"color": color, "positions": positions}
                  for color, positions in sorted(collector.lines.items())],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("// Generated by scripts/export-mq9.py; do not edit by hand.\n"
                   + "export const MQ9_GEOMETRY = " + json.dumps(data, separators=(",", ":")) + ";\n",
                   encoding="utf-8")
    print(f"Exported {collector.face_count} triangles, {len(data['meshes'])} material groups to {OUT}")


if __name__ == "__main__":
    main()
