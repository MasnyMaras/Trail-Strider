#!/usr/bin/env python3
"""

python utils/snap_and_export_b.py --inp data/<region>/paths_final.geojson \
   --roads data/<region>/osm/roads.osm.pbf --out data/build/<name>/<region>.osc
"""
import argparse
import time
from collections import defaultdict
from xml.sax.saxutils import quoteattr

import numpy as np
import geopandas as gpd
import osmium
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point

from noding import node_paths

TAGS = ["highway", "off-trail", "off-trail:type", "off-trail:tier", "foot"]
STAMP = 'timestamp="2026-01-01T00:00:00Z"'
REUSE_M = 1.5   # within this distance of an existing road node, reuse that node


def log(msg, t0=[time.time()]):
    print(f"[{time.time() - t0[0]:6.0f}s] {msg}", flush=True)


def cell(lon, lat):
    return (int(lon * 100), int(lat * 100))


def on_structure(tags):
    """Bridges, tunnels and covered ways: paths must not connect to them."""
    return any(tags.get(k, "no") != "no" for k in ("bridge", "tunnel", "covered"))


def load_roads(pbf, cells):
    """Only roads with a node in the cells near the paths (saves RAM)."""
    roads = {}
    fp = osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY).with_locations()
    for o in fp:
        if not o.is_way():
            continue
        pts = [(n.ref, n.lon, n.lat) for n in o.nodes]
        if len(pts) < 2 or not any(cell(p[1], p[2]) in cells for p in pts):
            continue
        roads[o.id] = {"v": o.version, "tags": {t.k: t.v for t in o.tags}, "pts": pts}
    return roads


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--inp", required=True)
    ap.add_argument("--roads", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--radius", type=float, default=25.0, help="path end -> road snap distance")
    ap.add_argument("--path-radius", type=float, default=4.0, help="path end -> path snap distance")
    ap.add_argument("--crs", type=int, default=2180)
    ap.add_argument("--node-offset", type=int, default=0)
    ap.add_argument("--way-offset", type=int, default=0)
    a = ap.parse_args()

    c = gpd.read_file(a.inp).to_crs(a.crs).explode(index_parts=False)
    c = c[c.geometry.type == "LineString"].reset_index(drop=True)
    log(f"paths: {len(c)} / {c.length.sum()/1000:.0f} km")
    c, n_pc, n_pe = node_paths(c, a.path_radius)
    log(f"path noding: {n_pc} path crossings, {n_pe} ends joined to another path")

    to_m = Transformer.from_crs(4326, a.crs, always_xy=True)
    to_ll = Transformer.from_crs(a.crs, 4326, always_xy=True)

    # 0.01 deg cells (with neighbors) around path vertices
    cells = set()
    for g in c.to_crs(4326).geometry:
        for lon, lat in g.coords:
            ci, cj = cell(lon, lat)
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    cells.add((ci + di, cj + dj))
    roads = load_roads(a.roads, cells)

    wids, lines = [], []
    n_struct = 0
    for wid, r in roads.items():
        if on_structure(r["tags"]):
            n_struct += 1
            continue
        lon = np.array([p[1] for p in r["pts"]])
        lat = np.array([p[2] for p in r["pts"]])
        x, y = to_m.transform(lon, lat)
        r["xy"] = np.c_[x, y]
        r["cum"] = np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
        r["line"] = LineString(r["xy"])
        wids.append(wid)
        lines.append(r["line"])
    tree = shapely.STRtree(lines)
    log(f"roads near paths: {len(wids)} (skipped bridges/tunnels: {n_struct})")

    newn = {}          # negative id -> (lon, lat)
    key2id = {}
    ins = defaultdict(dict)   # wid -> {round(d,1): (id, d)}
    road_new = set()   # negative ids of nodes inserted into roads

    def new_node(x, y, key):
        if key in key2id:
            return key2id[key]
        lon, lat = to_ll.transform(x, y)
        nid = -(len(newn) + 1)
        newn[nid] = (lon, lat)
        key2id[key] = nid
        return nid

    def road_node(wid, P):
        r = roads[wid]
        d = r["line"].project(P)
        k = int(np.argmin(np.abs(r["cum"] - d)))
        if abs(r["cum"][k] - d) <= REUSE_M:
            return r["pts"][k][0], r["xy"][k][0], r["xy"][k][1]
        q = r["line"].interpolate(d)
        dk = round(d, 1)
        if dk in ins[wid]:
            nid = ins[wid][dk][0]
        else:
            nid = new_node(q.x, q.y, ("road", wid, dk))
            ins[wid][dk] = (nid, d)
            road_new.add(nid)
        return nid, q.x, q.y

    ways = []
    n_cross = n_end = 0
    for geom, row in zip(c.geometry, c.to_dict("records")):
        xy = np.array(geom.coords)[:, :2]
        pcum = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
        items = [(pcum[i], None, xy[i, 0], xy[i, 1]) for i in range(len(xy))]

        # crossings along the path
        for ridx in tree.query(geom, predicate="intersects"):
            wid = wids[ridx]
            inter = geom.intersection(roads[wid]["line"])
            for g in getattr(inter, "geoms", [inter]):
                if g.geom_type == "Point":
                    ref, qx, qy = road_node(wid, g)
                    items.append((geom.project(g), ref, qx, qy))
                    n_cross += 1

        # ends -> nearest point on a road
        for E, dpos in ((Point(xy[0]), -1.0), (Point(xy[-1]), geom.length + 1.0)):
            idx, dist = tree.query_nearest(E, max_distance=a.radius,
                                           return_distance=True, all_matches=False)
            if len(idx):
                wid = wids[idx[0]]
                P = roads[wid]["line"].interpolate(roads[wid]["line"].project(E))
                ref, qx, qy = road_node(wid, P)
                items.append((dpos, ref, qx, qy))
                n_end += 1

        items.sort(key=lambda t: t[0])
        refs, pts = [], []
        for _, ref, x, y in items:
            if ref is None:
                ref = new_node(x, y, ("p", round(x, 2), round(y, 2)))
            if refs and refs[-1] == ref:
                continue
            refs.append(ref)
            pts.append((x, y))
        if len(refs) >= 2:
            ways.append({"refs": refs, "xy": pts, "tags": {k: row[k] for k in TAGS}})
    log(f"road crossings: {n_cross}, ends joined to a road: {n_end}/{2*len(c)}")

    # components: keep those that touch a road
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for w in ways:
        r0 = find(w["refs"][0])
        for ref in w["refs"][1:]:
            parent[find(ref)] = r0
    touch = set()
    for w in ways:
        for ref in w["refs"]:
            if ref > 0 or ref in road_new:
                touch.add(find(ref))
    kept = [w for w in ways if find(w["refs"][0]) in touch]
    dropped = [w for w in ways if find(w["refs"][0]) not in touch]

    def to_gdf(ws):
        rows = []
        for w in ws:
            ll = [to_ll.transform(x, y) for x, y in w["xy"]]
            rows.append({**w["tags"], "geometry": LineString(ll)})
        return gpd.GeoDataFrame(rows, crs=4326)

    gk, gd = to_gdf(kept), (to_gdf(dropped) if dropped else None)
    log(f"kept: {len(kept)} ways / {gk.to_crs(a.crs).length.sum()/1000:.0f} km"
        + (f" | dropped: {len(dropped)} / {gd.to_crs(a.crs).length.sum()/1000:.0f} km" if dropped else ""))
    base = a.out.rsplit(".", 1)[0]
    gk.to_file(f"{base}_kept.geojson", driver="GeoJSON")
    if gd is not None:
        gd.to_file(f"{base}_dropped.geojson", driver="GeoJSON")

    used = {ref for w in kept for ref in w["refs"]}

    def oid(ref):  # negative ids shifted by the region offset
        return ref - a.node_offset if ref < 0 else ref

    with open(a.out, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n<osmChange version="0.6" generator="wild_paths">\n<create>\n')
        for nid in sorted(r for r in used if r < 0):
            lon, lat = newn[nid]
            f.write(f'<node id="{oid(nid)}" version="1" {STAMP} lat="{lat:.7f}" lon="{lon:.7f}"/>\n')
        for k, w in enumerate(kept, start=1):
            f.write(f'<way id="{-k - a.way_offset}" version="1" {STAMP}>\n')
            for ref in w["refs"]:
                f.write(f'<nd ref="{oid(ref)}"/>\n')
            for tk, tv in w["tags"].items():
                f.write(f'<tag k={quoteattr(tk)} v={quoteattr(str(tv))}/>\n')
            f.write("</way>\n")
        f.write("</create>\n<modify>\n")
        n_mod = 0
        for wid, d in ins.items():
            add = [(dd, nid) for nid, dd in d.values() if nid in used]
            if not add:
                continue
            r = roads[wid]
            seq = [(r["cum"][i], p[0]) for i, p in enumerate(r["pts"])] + add
            seq.sort(key=lambda t: t[0])
            f.write(f'<way id="{wid}" version="{r["v"] + 1}" {STAMP}>\n')
            for _, ref in seq:
                f.write(f'<nd ref="{oid(ref)}"/>\n')
            for tk, tv in r["tags"].items():
                f.write(f'<tag k={quoteattr(tk)} v={quoteattr(tv)}/>\n')
            f.write("</way>\n")
            n_mod += 1
        f.write("</modify>\n</osmChange>\n")
    log(f"saved {a.out}: {sum(1 for r in used if r < 0)} new nodes, "
        f"{len(kept)} new ways, {n_mod} modified roads")


if __name__ == "__main__":
    main()