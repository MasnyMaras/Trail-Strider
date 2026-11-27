"""Path-to-path noding before snapping to roads.

"""
from collections import defaultdict

import numpy as np
import shapely
from shapely.geometry import LineString

EPS = 1e-6


def _insert(line, pts):
    """Line with the given points, lying on it, inserted as vertices, in order."""
    xy = np.asarray(line.coords)[:, :2]
    cum = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
    items = [(d, x, y) for d, (x, y) in zip(cum, xy)]
    items += [(line.project(shapely.Point(x, y)), x, y) for x, y in pts]
    items.sort(key=lambda t: t[0])
    out = []
    for _, x, y in items:
        if out and abs(out[-1][0] - x) < EPS and abs(out[-1][1] - y) < EPS:
            continue
        out.append((x, y))
    return LineString(out) if len(out) >= 2 else line


def node_paths(gdf, radius=4.0):
    """gdf: LineStrings in a metric CRS. Returns a copy with path-to-path nodes."""
    g = gdf.reset_index(drop=True).copy()
    geoms = list(g.geometry.values)
    tree = shapely.STRtree(geoms)
    add = defaultdict(list)          # line index -> points to insert
    ends = {}                        # (line index, 0|-1) -> new end point

    # Ends close to another path (not touching it)
    xy0 = np.array([gm.coords[0][:2] for gm in geoms])
    xy1 = np.array([gm.coords[-1][:2] for gm in geoms])
    for side, xy in ((0, xy0), (-1, xy1)):
        pts = shapely.points(xy)
        pi, li = tree.query(pts, predicate="dwithin", distance=radius)
        other = pi != li
        pi, li = pi[other], li[other]
        if not len(pi):
            continue
        dist = shapely.distance(pts[pi], np.asarray(geoms, dtype=object)[li])
        best = {}
        for p, l, d in zip(pi, li, dist):
            if p not in best or d < best[p][1]:
                best[p] = (l, d)
        for p, (l, d) in best.items():
            if d < EPS:
                continue             # already touching: handled as a crossing
            q = geoms[l].interpolate(geoms[l].project(pts[p]))
            add[l].append((q.x, q.y))
            ends[(p, side)] = (q.x, q.y)

    for (p, side), q in ends.items():
        c = list(geoms[p].coords)
        c = [q] + c if side == 0 else c + [q]
        geoms[p] = LineString([xy[:2] for xy in c])

    # 2. crossings and touches (including the ends moved above)
    tree = shapely.STRtree(geoms)
    a, b = tree.query(geoms, predicate="intersects")
    keep = a < b
    a, b = a[keep], b[keep]
    arr = np.asarray(geoms, dtype=object)
    n_cross = 0
    for i, j, inter in zip(a, b, shapely.intersection(arr[a], arr[b])):
        for part in getattr(inter, "geoms", [inter]):
            if part.geom_type == "Point":
                add[i].append((part.x, part.y))
                add[j].append((part.x, part.y))
                n_cross += 1

    for i, pts in add.items():
        geoms[i] = _insert(geoms[i], pts)
    g["geometry"] = geoms
    return g, n_cross, len(ends)