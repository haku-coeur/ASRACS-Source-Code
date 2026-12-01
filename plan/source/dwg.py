"""Small SVG drawing kit for ASRACS sheets. 4 sheet units = 1 mm on A3, so a sheet is 1680 x 1188."""
import math
from contextlib import contextmanager
from xml.sax.saxutils import escape

W, H = 1680, 1188
ISSUE_DATE = "2026-11-01"
DEFAULT_STATUS = "Planning issue, not yet bench-tested"
SOFT = False          # progress report: drawing marked with blur() is softened, and 3D views split into sharp and soft layers
SOFT_SIGMA = 6        # blur radius in sheet units, enough to make 9 to 14 unit text unreadable
INK = "#14181d"
THIN = "#3d4752"
MUTED = "#66717d"
DIM = "#0f4c81"
WATER = "#1f7fc1"
PHANTOM = "#b3541e"
RED = "#c8321f"
PLY = "#ecdcbc"
PLY2 = "#dcc79c"
SERVO = "#aeb8c4"
SYR = "#f1f7fb"
WATERF = "#bfe2f7"
ELEC = "#cfe8d4"
METAL = "#c9ced6"
SHEET = "#ffffff"
FONT = "Arial, Helvetica, sans-serif"
MONO = "Consolas, 'Courier New', monospace"

STYLE = f"""
.vis{{fill:none;stroke:{INK};stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round}}
.thin{{fill:none;stroke:{THIN};stroke-width:.9;stroke-linejoin:round;stroke-linecap:round}}
.hid{{fill:none;stroke:{MUTED};stroke-width:.9;stroke-dasharray:6 4}}
.ctr{{fill:none;stroke:{THIN};stroke-width:.8;stroke-dasharray:16 4 3 4}}
.phan{{fill:none;stroke:{PHANTOM};stroke-width:1.1;stroke-dasharray:12 4 3 4 3 4}}
.dim{{fill:none;stroke:{DIM};stroke-width:.8}}
.hose{{fill:none;stroke:{WATER};stroke-width:3;stroke-linecap:round;stroke-linejoin:round}}
.hair{{fill:none;stroke:{MUTED};stroke-width:.6}}
"""


def wrap(text, width, size):
    """Greedy word wrap using an average glyph width of 0.5 em."""
    limit = max(1, int(width / (size * 0.5)))
    out, line = [], ""
    for word in text.split():
        trial = (line + " " + word).strip()
        if len(trial) > limit and line:
            out.append(line)
            line = word
        else:
            line = trial
    if line:
        out.append(line)
    return out


class RenderBlock(str):
    """A finished 3D view. It stays vector in SVG; the editable PDF swaps it for one picture."""
    bbox = None
    soft = False


class Sheet:
    def __init__(self, code, title, version, scale, status=None):
        self.code, self.title, self.version, self.scale, self.status = code, title, version, scale, status or DEFAULT_STATUS
        self.el = []
        self.runs = []

    @contextmanager
    def blur(self):
        """Marks what is drawn inside as a component or a part name. Only the progress report softens it."""
        start = len(self.el)
        yield
        self.soften_since(start)

    def soften_since(self, start):
        if len(self.el) > start:
            self.runs.append((start, len(self.el)))

    def raw(self, s):
        self.el.append(s)

    def line(self, x1, y1, x2, y2, c="vis", color=None, width=None):
        extra = ""
        if color:
            extra += f' stroke="{color}" style="stroke:{color}"'
        if width:
            extra += f' stroke-width="{width}"'
            extra = extra.replace('style="', f'style="stroke-width:{width};')
        self.raw(f'<line x1="{x1:.2f}" y1="{y1:.2f}" x2="{x2:.2f}" y2="{y2:.2f}" class="{c}"{extra}/>')

    def rect(self, x, y, w, h, c="vis", fill=None, rx=0, opacity=None):
        st = ""
        if fill:
            st = f"fill:{fill};"
        if opacity is not None:
            st += f"fill-opacity:{opacity};"
        r = f' rx="{rx}"' if rx else ""
        self.raw(f'<rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}"{r} class="{c}" style="{st}"/>')

    def circle(self, cx, cy, r, c="vis", fill=None):
        st = f' style="fill:{fill}"' if fill else ""
        self.raw(f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{r:.2f}" class="{c}"{st}/>')

    def poly(self, pts, c="vis", fill=None, closed=True, color=None, width=None, opacity=None):
        d = " ".join(f"{x:.2f},{y:.2f}" for x, y in pts)
        tag = "polygon" if closed else "polyline"
        st = ""
        if fill:
            st += f"fill:{fill};"
        if opacity is not None:
            st += f"fill-opacity:{opacity};"
        if color:
            st += f"stroke:{color};"
        if width:
            st += f"stroke-width:{width};"
        self.raw(f'<{tag} points="{d}" class="{c}" style="{st}"/>')

    def text(self, x, y, s, size=13, anchor="start", weight=None, fill=INK, rot=None, family=None, italic=False):
        attrs = f'x="{x:.2f}" y="{y:.2f}" font-size="{size}" text-anchor="{anchor}" fill="{fill}" font-family="{family or FONT}"'
        if weight:
            attrs += f' font-weight="{weight}"'
        if italic:
            attrs += ' font-style="italic"'
        if rot is not None:
            attrs += f' transform="rotate({rot} {x:.2f} {y:.2f})"'
        self.raw(f"<text {attrs}>{escape(str(s))}</text>")

    def para(self, x, y, text, width, size=13, leading=None, **kw):
        leading = leading or size * 1.32
        lines = wrap(text, width, size)
        for i, ln in enumerate(lines):
            self.text(x, y + i * leading, ln, size=size, **kw)
        return y + len(lines) * leading

    def bullets(self, x, y, items, width, size=13, gap=5, numbered=False):
        for i, item in enumerate(items):
            mark = f"{i + 1}." if numbered else "•"
            self.text(x, y, mark, size=size, weight="700" if numbered else None)
            y = self.para(x + size * 1.35, y, item, width - size * 1.35, size=size) + gap
        return y

    def arrow(self, x, y, dx, dy, size=8, color=DIM):
        n = math.hypot(dx, dy) or 1
        ux, uy = dx / n, dy / n
        px, py = -uy, ux
        pts = [(x, y), (x - ux * size + px * size * .32, y - uy * size + py * size * .32),
               (x - ux * size - px * size * .32, y - uy * size - py * size * .32)]
        self.raw('<polygon points="' + " ".join(f"{a:.2f},{b:.2f}" for a, b in pts) + f'" fill="{color}"/>')

    def dim_h(self, x1, x2, y, label, ext1=None, ext2=None, size=12, tx=None):
        if ext1 is not None:
            self.line(x1, ext1, x1, y + (3 if y > ext1 else -3), "dim")
        if ext2 is not None:
            self.line(x2, ext2, x2, y + (3 if y > ext2 else -3), "dim")
        self.line(x1, y, x2, y, "dim")
        self.arrow(x1, y, -1, 0)
        self.arrow(x2, y, 1, 0)
        self.text(tx if tx is not None else (x1 + x2) / 2, y - 4, label, size=size, anchor="middle", fill=DIM)

    def dim_v(self, y1, y2, x, label, ext1=None, ext2=None, size=12, ty=None, side=-1):
        if ext1 is not None:
            self.line(ext1, y1, x + (3 if x > ext1 else -3), y1, "dim")
        if ext2 is not None:
            self.line(ext2, y2, x + (3 if x > ext2 else -3), y2, "dim")
        self.line(x, y1, x, y2, "dim")
        self.arrow(x, y1, 0, -1 if y1 < y2 else 1)
        self.arrow(x, y2, 0, 1 if y1 < y2 else -1)
        yy = ty if ty is not None else (y1 + y2) / 2
        self.text(x + (-4 if side < 0 else 12), yy, label, size=size, anchor="middle", fill=DIM, rot=-90)

    def ball(self, x, y, n, tx=None, ty=None, r=11):
        if tx is not None:
            n_ = math.hypot(tx - x, ty - y) or 1
            sx, sy = x + (tx - x) / n_ * r, y + (ty - y) / n_ * r
            self.line(sx, sy, tx, ty, "thin")
            self.raw(f'<circle cx="{tx:.2f}" cy="{ty:.2f}" r="1.8" fill="{THIN}"/>')
        self.raw(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{r}" fill="#ffffff" stroke="{INK}" stroke-width="1.1"/>')
        self.text(x, y + 4.4, n, size=12, anchor="middle", weight="700")

    def table(self, x, y, widths, rows, size=12, row_h=21, header=True, aligns=None, zebra=False):
        total = sum(widths)
        for r, row in enumerate(rows):
            ry = y + r * row_h
            if header and r == 0:
                self.rect(x, ry, total, row_h, "thin", fill="#e8edf2")
            elif zebra and r % 2 == 0:
                self.rect(x, ry, total, row_h, "hair", fill="#f6f8fa")
            cx = x
            for i, cell in enumerate(row):
                al = (aligns[i] if aligns else "start")
                tx = cx + 6 if al == "start" else (cx + widths[i] - 6 if al == "end" else cx + widths[i] / 2)
                self.text(tx, ry + row_h - 6.5, cell, size=size, anchor=al, weight="700" if header and r == 0 else None)
                cx += widths[i]
        self.rect(x, y, total, row_h * len(rows), "thin")
        cx = x
        for w_ in widths[:-1]:
            cx += w_
            self.line(cx, y, cx, y + row_h * len(rows), "hair")
        for r in range(1, len(rows)):
            self.line(x, y + r * row_h, x + total, y + r * row_h, "hair")
        return y + row_h * len(rows)

    def title_block(self, x=1296, y=1010, w=360, h=154):
        self.rect(x, y, w, h, "vis", fill="#ffffff")
        self.text(x + 12, y + 25, "ASRACS", size=20, weight="700")
        self.text(x + 106, y + 19, "Anti-Stall Recovery Automated", size=11, fill=THIN)
        self.text(x + 106, y + 32, "Correction System, ESP-32", size=11, fill=THIN)
        self.line(x, y + 40, x + w, y + 40, "thin")
        self.text(x + 12, y + 62, self.title, size=15, weight="700")
        self.text(x + 12, y + 81, self.version, size=12.5, fill=THIN)
        self.line(x, y + 90, x + w, y + 90, "thin")
        cols = [(x, "SCALE ON A3", self.scale), (x + 150, "DATE", ISSUE_DATE), (x + 262, "SHEET", self.code)]
        for cx, head, val in cols:
            self.text(cx + 12, y + 104, head, size=9.5, fill=MUTED)
            self.text(cx + 12, y + 121, val, size=13.5, weight="700")
        for cx, _, _ in cols[1:]:
            self.line(cx, y + 90, cx, y + 130, "thin")
        self.line(x, y + 130, x + w, y + 130, "thin")
        self.text(x + 12, y + 146, self.status, size=11.5, fill=PHANTOM, weight="700")

    def svg(self, standalone=True, to_picture=None):
        """to_picture turns each 3D view into an image tag placed under everything else on the sheet.
        With SOFT set, runs marked by blur() and the soft layer of a 3D view go inside a blur filter, which Chrome
        prints as one picture, so the text and lines under it are not in the PDF at all."""
        fid = f"soft-{self.code.lower()}"   # one filter per sheet, so ids stay unique when sheets share a page
        runs = {}
        if SOFT:
            for lo, hi in sorted(self.runs):
                if runs and lo < runs[max(runs)]:
                    runs[max(runs)] = max(runs[max(runs)], hi)
                else:
                    runs[lo] = hi
        pictures, soft_views, body = [], [], []
        i = 0
        while i < len(self.el):
            e = self.el[i]
            if i in runs:
                chunk = [x for x in self.el[i:runs[i]] if not (x.startswith("<a ") or x == "</a>")]   # no links to hidden parts
                body.append(f'<g filter="url(#{fid})">' + "\n".join(chunk) + "</g>")
                i = runs[i]
                continue
            if isinstance(e, RenderBlock) and e.soft and SOFT:
                soft_views.append(f'<g filter="url(#{fid})">' + e + "</g>")
            elif isinstance(e, RenderBlock) and to_picture:
                pictures.append(to_picture(e))
            else:
                body.append(e)
            i += 1
        body = "\n".join(pictures + soft_views + body)
        defs = ""
        if SOFT:
            defs = (f'<defs><filter id="{fid}" filterUnits="userSpaceOnUse" x="0" y="0" width="{W}" height="{H}">'
                    f'<feGaussianBlur stdDeviation="{SOFT_SIGMA}"/></filter></defs>')
        frame = (f'<rect x="0" y="0" width="{W}" height="{H}" fill="{SHEET}"/>'
                 f'<rect x="16" y="16" width="{W - 32}" height="{H - 32}" fill="none" stroke="{INK}" stroke-width="1.6"/>')
        head = "" if not standalone else '<?xml version="1.0" encoding="UTF-8"?>\n'
        aria = escape(f"{self.code} {self.title}, {self.version}")
        return (f'{head}<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" aria-label="{aria}">'
                f"<style>{STYLE}</style>{defs}{frame}{body}</svg>")


class View:
    """Maps real mm (u across, v up) to sheet units."""

    def __init__(self, sheet, ox, oy, s):
        self.sh, self.ox, self.oy, self.s = sheet, ox, oy, s

    def p(self, u, v):
        return self.ox + self.s * u, self.oy - self.s * v

    def rect(self, u0, v0, u1, v1, c="vis", fill=None, opacity=None):
        x0, y0 = self.p(min(u0, u1), max(v0, v1))
        x1, y1 = self.p(max(u0, u1), min(v0, v1))
        self.sh.rect(x0, y0, x1 - x0, y1 - y0, c, fill=fill, opacity=opacity)

    def line(self, u0, v0, u1, v1, c="vis", color=None, width=None):
        a, b = self.p(u0, v0), self.p(u1, v1)
        self.sh.line(a[0], a[1], b[0], b[1], c, color=color, width=width)

    def poly(self, pts, c="vis", fill=None, closed=True, color=None, width=None, opacity=None):
        self.sh.poly([self.p(u, v) for u, v in pts], c, fill=fill, closed=closed, color=color, width=width,
                     opacity=opacity)

    def circle(self, u, v, r, c="vis", fill=None):
        x, y = self.p(u, v)
        self.sh.circle(x, y, r * self.s, c, fill=fill)

    def text(self, u, v, s, **kw):
        x, y = self.p(u, v)
        self.sh.text(x, y, s, **kw)


# ---------------------------------------------------------------- perspective renderer
class Scene:
    """Painter-sorted perspective view. World axes: X forward, Y to the aircraft's right, Z up, in mm."""

    def __init__(self, sheet, ox, oy, scale, az=35.0, el=24.0, dist=1500.0, target=(0.0, 0.0, 130.0),
                 light=(.45, .35, .82)):
        self.sh, self.ox, self.oy, self.s = sheet, ox, oy, scale
        a, e = math.radians(az), math.radians(el)
        self.t = target
        self.c = (target[0] + dist * math.cos(e) * math.cos(a), target[1] + dist * math.cos(e) * math.sin(a),
                  target[2] + dist * math.sin(e))
        d = [target[i] - self.c[i] for i in range(3)]
        n = math.sqrt(sum(v * v for v in d))
        self.d = [v / n for v in d]
        self.dist = n
        # X forward, Y right, Z up is left-handed, so right = up x d and screen-up = d x right
        self.r = self._norm(self._cross((0, 0, 1), self.d))
        self.u = self._norm(self._cross(self.d, self.r))
        self.l = self._norm(light)
        self.items, self.ground = [], []
        self.soft_tag = False

    @contextmanager
    def blur(self):
        """Solids made inside are components. Only the progress report softens them."""
        self.soft_tag = True
        try:
            yield
        finally:
            self.soft_tag = False

    @staticmethod
    def _cross(a, b):
        return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

    @staticmethod
    def _norm(a):
        n = math.sqrt(sum(v * v for v in a)) or 1
        return tuple(v / n for v in a)

    def pr(self, p):
        v = [p[i] - self.c[i] for i in range(3)]
        depth = sum(v[i] * self.d[i] for i in range(3))
        f = self.s * self.dist / max(depth, 1)
        return (self.ox + f * sum(v[i] * self.r[i] for i in range(3)),
                self.oy - f * sum(v[i] * self.u[i] for i in range(3))), depth

    @staticmethod
    def rgb(color):
        return int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16)

    def shade(self, color, n, cen, gloss=.18):
        amb, dif = .58, .47
        nl = max(0.0, sum(n[i] * self.l[i] for i in range(3)))
        v = self._norm([self.c[i] - cen[i] for i in range(3)])
        h = self._norm([v[i] + self.l[i] for i in range(3)])
        sp = max(0.0, sum(n[i] * h[i] for i in range(3))) ** 28 * gloss
        f = amb + dif * nl
        r, g, b = self.rgb(color)
        return "#%02x%02x%02x" % tuple(int(min(255, c * f + 255 * sp)) for c in (r, g, b))

    def poly(self, pts, color, ref=None, two_sided=False, ground=False, edge=None, sw=None, gloss=.18, bias=0.0):
        """pts in world mm. ref is any point inside the solid, used to orient the outward normal."""
        ax, ay, az = pts[0]
        best = None
        for i in range(1, len(pts) - 1):
            u = (pts[i][0] - ax, pts[i][1] - ay, pts[i][2] - az)
            v = (pts[i + 1][0] - ax, pts[i + 1][1] - ay, pts[i + 1][2] - az)
            n = self._cross(u, v)
            m = sum(c * c for c in n)
            if best is None or m > best[0]:
                best = (m, n)
        if best is None or best[0] < 1e-12:
            return
        n = self._norm(best[1])
        cen = [sum(p[i] for p in pts) / len(pts) for i in range(3)]
        if ref is not None and sum(n[i] * (cen[i] - ref[i]) for i in range(3)) < 0:
            n = tuple(-c for c in n)
        facing = sum(n[i] * (self.c[i] - cen[i]) for i in range(3))
        if facing <= 0:
            if not two_sided:
                return
            n = tuple(-c for c in n)
        fill = self.shade(color, n, cen, gloss)
        pr = [self.pr(p) for p in pts]
        depth = sum(d for _, d in pr) / len(pr) + bias
        item = (depth, "p", [p for p, _ in pr], fill, edge or fill, sw if sw is not None else .45, self.soft_tag)
        (self.ground if ground else self.items).append(item)

    def box(self, x0, x1, y0, y1, z0, z1, color, seg=(1, 1, 1), edge=None, sw=.7, ground=False, gloss=.08, skip=()):
        ref = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
        nx, ny, nz = seg

        def lerp(a, b, k, n):
            return a + (b - a) * k / n

        def face(axis, val, name):
            if name in skip:
                return
            if axis == "x":
                for j in range(ny):
                    for k in range(nz):
                        ya, yb = lerp(y0, y1, j, ny), lerp(y0, y1, j + 1, ny)
                        za, zb = lerp(z0, z1, k, nz), lerp(z0, z1, k + 1, nz)
                        self.poly([(val, ya, za), (val, yb, za), (val, yb, zb), (val, ya, zb)], color, ref, ground=ground, gloss=gloss)
            elif axis == "y":
                for j in range(nx):
                    for k in range(nz):
                        xa, xb = lerp(x0, x1, j, nx), lerp(x0, x1, j + 1, nx)
                        za, zb = lerp(z0, z1, k, nz), lerp(z0, z1, k + 1, nz)
                        self.poly([(xa, val, za), (xb, val, za), (xb, val, zb), (xa, val, zb)], color, ref, ground=ground, gloss=gloss)
            else:
                for j in range(nx):
                    for k in range(ny):
                        xa, xb = lerp(x0, x1, j, nx), lerp(x0, x1, j + 1, nx)
                        ya, yb = lerp(y0, y1, k, ny), lerp(y0, y1, k + 1, ny)
                        self.poly([(xa, ya, val), (xb, ya, val), (xb, yb, val), (xa, yb, val)], color, ref, ground=ground, gloss=gloss)

        face("x", x0, "x0")
        face("x", x1, "x1")
        face("y", y0, "y0")
        face("y", y1, "y1")
        face("z", z1, "z1")
        face("z", z0, "z0")
        if edge:
            self._box_edges(x0, x1, y0, y1, z0, z1, edge, sw, ground)

    def _box_edges(self, x0, x1, y0, y1, z0, z1, color, width, ground):
        """Outline only the edges next to a visible face, so tiled faces still read as one solid."""
        vis = {"x0": self.c[0] < x0, "x1": self.c[0] > x1, "y0": self.c[1] < y0, "y1": self.c[1] > y1,
               "z0": self.c[2] < z0, "z1": self.c[2] > z1}
        edges = []
        for yn, y in (("y0", y0), ("y1", y1)):
            for zn, z in (("z0", z0), ("z1", z1)):
                edges.append(((x0, y, z), (x1, y, z), yn, zn))
        for xn, x in (("x0", x0), ("x1", x1)):
            for zn, z in (("z0", z0), ("z1", z1)):
                edges.append(((x, y0, z), (x, y1, z), xn, zn))
        for xn, x in (("x0", x0), ("x1", x1)):
            for yn, y in (("y0", y0), ("y1", y1)):
                edges.append(((x, y, z0), (x, y, z1), xn, yn))
        for a, b, f1, f2 in edges:
            if vis[f1] or vis[f2]:
                if ground:
                    (pa, da), (pb, db) = self.pr(a), self.pr(b)
                    self.ground.append(((da + db) / 2 - 2500, "l", (pa, pb), color, width, self.soft_tag))
                else:
                    self.line3d(a, b, color, width, bias=-3)

    def cyl_z(self, cx, cy, z0, z1, r, color, n=20, cap=True, gloss=.2):
        ref = (cx, cy, (z0 + z1) / 2)
        for i in range(n):
            a0, a1 = 2 * math.pi * i / n, 2 * math.pi * (i + 1) / n
            self.poly([(cx + r * math.cos(a0), cy + r * math.sin(a0), z0), (cx + r * math.cos(a1), cy + r * math.sin(a1), z0),
                       (cx + r * math.cos(a1), cy + r * math.sin(a1), z1), (cx + r * math.cos(a0), cy + r * math.sin(a0), z1)],
                      color, ref, gloss=gloss)
        if cap:
            self.poly([(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z1)
                       for i in range(n)], color, ref, gloss=gloss)

    def box_world(self, T, x0, x1, y0, y1, z0, z1, color):
        """Small box given in the model's own coordinates, mapped through T into the world."""
        corners = {(a, b, c): T(x, y, z) for a, x in enumerate((x0, x1)) for b, y in enumerate((y0, y1))
                   for c, z in enumerate((z0, z1))}
        ref = T((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
        faces = [[(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)],
                 [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)], [(0, 1, 0), (1, 1, 0), (1, 1, 1), (0, 1, 1)],
                 [(0, 0, 0), (0, 1, 0), (0, 1, 1), (0, 0, 1)], [(1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)]]
        for f in faces:
            self.poly([corners[k] for k in f], color, ref)

    def plate_world(self, T, pts, color):
        self.poly([T(*p) for p in pts], color, two_sided=True)

    def revolve_z(self, T, x, y, profile, color, n=12):
        """Surface of revolution about a vertical axis at (x, y). profile is (radius, z) in model coordinates."""
        for (r0, z0), (r1, z1) in zip(profile, profile[1:]):
            ref = T(x, y, (z0 + z1) / 2)
            for k in range(n):
                a, b = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
                self.poly([T(x + r0 * math.cos(a), y + r0 * math.sin(a), z0), T(x + r0 * math.cos(b), y + r0 * math.sin(b), z0),
                           T(x + r1 * math.cos(b), y + r1 * math.sin(b), z1), T(x + r1 * math.cos(a), y + r1 * math.sin(a), z1)],
                          color, ref)

    def line3d(self, a, b, color, width=1.6, bias=0.0):
        (pa, da), (pb, db) = self.pr(a), self.pr(b)
        self.items.append(((da + db) / 2 + bias, "l", (pa, pb), color, width, self.soft_tag))

    def path3d(self, pts, color, width=1.6, bias=0.0):
        for a, b in zip(pts, pts[1:]):
            self.line3d(a, b, color, width, bias)

    def render(self):
        ordered = sorted(self.ground, key=lambda t: -t[0]) + sorted(self.items, key=lambda t: -t[0])
        layers = [ordered]
        if SOFT and any(it[-1] for it in ordered):
            layers = [[it for it in ordered if not it[-1]], [it for it in ordered if it[-1]]]
        for k, layer in enumerate(layers):
            if not layer:
                continue
            out = []
            xs, ys = [], []
            for item in layer:
                if item[1] == "p":
                    d = " ".join(f"{x:.1f},{y:.1f}" for x, y in item[2])
                    out.append(f'<polygon points="{d}" fill="{item[3]}" stroke="{item[4]}" stroke-width="{item[5]}" '
                               'stroke-linejoin="round"/>')
                else:
                    (pa, pb) = item[2]
                    out.append(f'<line x1="{pa[0]:.1f}" y1="{pa[1]:.1f}" x2="{pb[0]:.1f}" y2="{pb[1]:.1f}" stroke="{item[3]}" '
                               f'stroke-width="{item[4]}" stroke-linecap="round"/>')
                xs += [p[0] for p in item[2]]
                ys += [p[1] for p in item[2]]
            block = RenderBlock('<g class="render">' + "\n".join(out) + "</g>")
            block.bbox = (max(18, min(xs) - 3), max(18, min(ys) - 3), min(W - 18, max(xs) + 3), min(H - 18, max(ys) + 3))
            block.soft = len(layers) == 2 and k == 1
            self.sh.raw(block)
