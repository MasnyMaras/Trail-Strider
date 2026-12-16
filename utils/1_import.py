#!/usr/bin/env python3
"""Stage 1: candidate paths of a given type in a given region.


python utils/1_import.py --region malopolskie --type power_line
"""
import argparse

import numpy as np
import pandas as pd
import geopandas as gpd
import shapely
import shapely.ops

from common import REGIONS, layer, log, region_dir

MIN_LEN_M = 50
OVERLAP_M = 10
CROSS_MAX_M = 30


# ---- helpers -----------------------------------------------------------------

def col(g, key):
    """Tag column, all NaN if no feature has the tag"""
    return g[key] if key in g else pd.Series(np.nan, index=g.index)


def is_set(g, key):
    v = col(g, key)
    return v.notna() & (v != "no")


def osm_lines(region, name, skip=("highway", "tunnel"), open_only=False):
    """Lines of a layer in the region CRS, without ways having any `skip` tag"""
    g = gpd.read_file(layer(region, name))
    g = g[g.geometry.type.isin(["LineString", "MultiLineString"])]
    for k in skip:
        g = g[~is_set(g, k)]
    if open_only:
        g = g[~g.geometry.is_closed]
    return g.to_crs(REGIONS[region]["crs"])


def forest(region):
    f = gpd.read_file(layer(region, "forest"))[["geometry"]].to_crs(REGIONS[region]["crs"])
    f["geometry"] = shapely.make_valid(f.geometry.values)
    return f[f.geometry.type.isin(["Polygon", "MultiPolygon"])]


def roads(region):
    """All OSM highways of the region"""
    g = gpd.read_file(layer(region, "highways"), columns=["highway"])
    return g.to_crs(REGIONS[region]["crs"]).geometry.values


def drop_along(geoms, near, dist=OVERLAP_M, keep_max=CROSS_MAX_M):
    """Remove parts of geoms running within `dist` of `near`"""
    out = np.array(geoms, dtype=object)
    if not len(out) or not len(near):
        return out
    li, ni = shapely.STRtree(near).query(out, predicate="dwithin", distance=dist)
    if not len(li):
        return shapely.line_merge(out)
    order = np.argsort(li, kind="stable")
    li, ni = li[order], ni[order]
    starts = np.r_[0, np.nonzero(np.diff(li))[0] + 1]
    for s, e in zip(starts, np.r_[starts[1:], len(li)]):
        i = li[s]
        mask = shapely.union_all(shapely.buffer(near[ni[s:e]], dist))
        inside = shapely.get_parts(shapely.intersection(out[i], mask))
        short = [p for p in inside if p.geom_type == "LineString" and p.length <= keep_max]
        out[i] = shapely.union_all([shapely.difference(out[i], mask), *short])
    return shapely.line_merge(out)


def finish(g, tier):
    g = g[["geometry"]].explode(index_parts=False)
    g = g[g.geometry.type == "LineString"].copy()
    g["tier"] = tier
    return g[g.length >= MIN_LEN_M].copy()


def empty(region):
    return gpd.GeoDataFrame(geometry=[], crs=REGIONS[region]["crs"])


# ---- linear types ------------------------------------------------------------

def import_stream(region):
    """Tier 3: waterway=stream, excluding tunnels and very short pieces."""
    s = osm_lines(region, "streams", skip=("tunnel",))
    s = s[["geometry"]].explode(index_parts=False)
    s["tier"] = 3
    return s[s.length >= 100].copy()


def max_voltage(v):
    try:
        return max(float(x) for x in str(v).split(";"))
    except (ValueError, TypeError):
        return np.nan


def import_power_line(region):
    """Tier 1: power=line >= 110 kV (or no voltage).
    Tier 2: minor_line 15-30 kV (or no voltage), forest parts only."""
    crs = REGIONS[region]["crs"]
    p = gpd.read_file(layer(region, "power")).to_crs(crs)
    p = p[p.geometry.type.isin(["LineString", "MultiLineString"])].copy()
    p["v"] = p["voltage"].map(max_voltage) if "voltage" in p else np.nan

    t1 = p[(p.power == "line") & ((p.v >= 110000) | p.v.isna())][["geometry"]].copy()
    t1["tier"] = 1
    t2 = p[(p.power == "minor_line") &
           (((p.v >= 15000) & (p.v <= 30000)) | p.v.isna())][["geometry"]].copy()
    t2 = gpd.overlay(t2, forest(region), how="intersection", keep_geom_type=True)
    t2["tier"] = 2

    c = gpd.GeoDataFrame(pd.concat([t1, t2], ignore_index=True), crs=crs).explode(index_parts=False)
    c = c[c.geometry.type == "LineString"]
    return c[c.length >= MIN_LEN_M].copy()


def import_cutline(region):
    """Tier 1: man_made=cutline."""
    return finish(osm_lines(region, "cutline"), 1)


def import_forest_compartment(region):
    """Tier 1: compartment borders, shared borders once, duplicates of roads/cutlines dropped"""
    crs = REGIONS[region]["crs"]
    g = gpd.read_file(layer(region, "forest_compartment"))
    if g.empty:
        return finish(empty(region), 1)
    g = g[~is_set(g, "highway")].to_crs(crs)
    if g.empty:
        return finish(empty(region), 1)
    geoms = shapely.make_valid(g.geometry.values)
    polys = shapely.get_type_id(geoms) >= 3
    edges = np.concatenate([shapely.boundary(geoms[polys]), geoms[~polys]])
    lines = shapely.get_parts(shapely.line_merge(shapely.union_all(edges)))
    lines = lines[shapely.get_type_id(lines) == 1]
    near = np.concatenate([roads(region), osm_lines(region, "cutline", skip=()).geometry.values])
    return finish(gpd.GeoDataFrame(geometry=drop_along(lines, near), crs=crs), 1)


def railway_old(region):
    g = osm_lines(region, "railway_old", skip=("highway", "tunnel", "bridge"))
    rw, ab, du = col(g, "railway"), col(g, "abandoned:railway"), col(g, "disused:railway")
    abandoned = rw.isin(["abandoned", "dismantled"]) | ab.isin(["rail", "narrow_gauge", "construction", "yes"])
    disused = ~abandoned & (rw.eq("disused") | du.isin(["rail", "narrow_gauge"]))
    return g, abandoned, disused


def import_railway_abandoned(region):
    """Tier 1: old rails"""
    g, ab, _ = railway_old(region)
    return finish(g[ab], 1)


def import_railway_disused(region):
    """Tier 2: rails out of service"""
    g, _, du = railway_old(region)
    return finish(g[du], 2)


def import_pipeline(region):
    """Tier 2: underground pipelines, in forest only."""
    g = osm_lines(region, "pipeline")
    loc = col(g, "location")
    g = g[loc.isna() | loc.eq("underground")]
    if g.empty:
        return finish(empty(region), 2)
    g = gpd.overlay(g[["geometry"]], forest(region), how="intersection", keep_geom_type=True)
    return finish(g, 2)


def import_dyke(region):
    """Tier 2: man_made=dyke"""
    return finish(osm_lines(region, "dyke"), 2)


def import_piste_downhill(region):
    """Tier 2: downhill pistes as open ways"""
    g = osm_lines(region, "piste", open_only=True)
    g = g[~col(g, "area").eq("yes")]
    return finish(g, 2)


# ---- open areas: meadow (crossed) and field_edge (walked along) ---------------

MEADOW_MIN_M2 = 5_000
AXIS_MAX_W = 200            # inscribed circle: below -> medial axis, above -> network
ACCESS_M = 25               # outline this close to a highway -> entry
ENTRY_STEP = 25
ENTRY_GAP = 300
ENTRY_MERGE_M = 20
GROUP_M = 1000              # one entry group per this length of road
NET_MAX_M = 1500
HUG_M = 30                  # drop network lines with middle this close to outline/road
SHORTCUT = 2.0              # keep extra line if tree path is this many times longer
NET_ALL_PAIRS = 60          # above: Delaunay edges only
EDGE_STEP = 10
EDGE_ROAD_M = 10
EDGE_FOREST_M = 10
EDGE_FILL_M = 150           # max gap filled next to a forest edge
GRASS_AS_MEADOW = {"maramures"}


def open_areas(region):
    """Open-area polygons with cls = meadow, pasture or farmland"""
    g = gpd.read_file(layer(region, "open_areas"))
    lu, nat, mdw, piste = col(g, "landuse"), col(g, "natural"), col(g, "meadow"), col(g, "piste:type")
    meadow = nat.isin(["grassland", "heath", "fell"]) | (lu.eq("meadow") & ~mdw.eq("pasture")) \
        | piste.eq("downhill")
    if region in GRASS_AS_MEADOW:
        meadow |= lu.eq("grass")
    pasture = lu.eq("pasture") | (lu.eq("meadow") & mdw.eq("pasture"))
    g["cls"] = np.select([lu.eq("farmland"), pasture, meadow], ["farmland", "pasture", "meadow"], "")
    g = g[g.cls != ""].to_crs(REGIONS[region]["crs"])
    g["geometry"] = shapely.make_valid(g.geometry.values)
    return g[g.geometry.type.isin(["Polygon", "MultiPolygon"])]


def width_m(geoms):
    if hasattr(shapely, "maximum_inscribed_circle"):
        return 2 * shapely.length(shapely.maximum_inscribed_circle(geoms, tolerance=2.0))
    return 2 * shapely.area(geoms) / shapely.length(geoms)


def run_picks(near, step, group):
    n = len(near)
    if not near.any():
        return []
    r = int(np.argmin(near)) if not near.all() else 0   # start on a False sample
    a = np.roll(near, -r)
    picks, i, g = [], 0, 0
    while i < n:
        if not a[i]:
            i += 1
            continue
        j = i
        while j + 1 < n and a[j + 1]:
            j += 1
        for c0 in range(i, j + 1, group):
            c1 = min(c0 + group, j + 1) - 1
            k = c1 - c0 + 1
            idx = [c0 + k // 2] if k <= step else list(range(c0 + step // 2, c1 + 1, step))
            picks += [((p + r) % n, g) for p in idx]
            g += 1
        i = j + 1
    return picks


def entries(poly, road_tree, wild_tree, wild):
    pts, grp, g0 = [], [], 0
    for ring in shapely.get_rings(poly):
        p = shapely.line_interpolate_point(ring, np.arange(0, ring.length, ENTRY_STEP))
        near = np.zeros(len(p), bool)
        near[np.unique(road_tree.query(p, predicate="dwithin", distance=ACCESS_M)[0])] = True
        picks = run_picks(near, ENTRY_GAP // ENTRY_STEP, GROUP_M // ENTRY_STEP)
        pts += [p[k] for k, _ in picks]
        grp += [g0 + g for _, g in picks]
        g0 += len(picks) + 1
    if wild_tree is not None:
        bnd = poly.boundary
        for j in wild_tree.query(bnd, predicate="intersects"):
            for q in shapely.get_parts(shapely.intersection(bnd, wild[j])):
                if q.geom_type == "Point":
                    pts.append(q)
                    grp.append(g0)
                    g0 += 1
    kept, kg = [], []
    for q, g in zip(pts, grp):
        if all(q.distance(k) >= ENTRY_MERGE_M for k in kept):
            kept.append(q)
            kg.append(g)
    return kept, kg


def prune(lines, min_len, rounds=8):
    """Remove dead-end branches shorter than min_len"""
    for _ in range(rounds):
        parts = list(shapely.get_parts(lines))
        if len(parts) <= 1:
            break
        deg = {}
        for p in parts:
            for c in (p.coords[0], p.coords[-1]):
                deg[c] = deg.get(c, 0) + 1
        keep = [p for p in parts
                if p.length >= min_len or (deg[p.coords[0]] > 1 and deg[p.coords[-1]] > 1)]
        if len(keep) == len(parts):
            break
        lines = shapely.line_merge(shapely.union_all(keep))
    return lines


def medial_axis(poly, width):
    dense = shapely.segmentize(poly, float(np.clip(width / 5, 3, 20)))
    pts = shapely.multipoints(np.unique(shapely.get_coordinates(dense), axis=0))
    edges = shapely.get_parts(shapely.voronoi_polygons(pts, only_edges=True))
    shapely.prepare(poly)
    edges = edges[shapely.covered_by(edges, poly)]
    if not len(edges):
        return shapely.LineString()
    ax = prune(shapely.line_merge(shapely.union_all(edges)), width)
    return shapely.simplify(ax, max(2.0, width / 20))


def connectors(poly, ents, ax):
    """Straight line from each entry to the nearest axis point, if inside the polygon"""
    out = []
    zone = poly.buffer(1)
    for e in ents:
        q = ax.interpolate(ax.project(e))
        seg = shapely.LineString([e, q])
        if seg.length > 1 and zone.covers(seg):
            out.append(seg)
    return out


def network(poly, ents, groups, width, road_tree):
    """Shortest valid line per pair of entry groups, thinned to MST + shortcuts"""
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import minimum_spanning_tree, shortest_path

    n = len(ents)
    gid = {g: k for k, g in enumerate(dict.fromkeys(groups))}
    gk = [gid[g] for g in groups]
    ng = len(gid)
    if ng < 2:
        return []
    zone = poly.buffer(1)
    shapely.prepare(zone)
    bnd = poly.boundary
    hug = min(HUG_M, width / 4)
    if n <= NET_ALL_PAIRS:
        pairs = [(i, j) for i in range(n) for j in range(i + 1, n)]
    else:
        key = {(round(p.x, 3), round(p.y, 3)): k for k, p in enumerate(ents)}
        tri = shapely.get_parts(shapely.delaunay_triangles(shapely.multipoints(ents), only_edges=True))
        pairs = {tuple(sorted((key[(round(c[0][0], 3), round(c[0][1], 3))],
                               key[(round(c[1][0], 3), round(c[1][1], 3))])))
                 for c in (t.coords for t in tri)}
    best = {}
    for i, j in pairs:
        a, b = sorted((gk[i], gk[j]))
        if a == b:
            continue
        seg = shapely.LineString([ents[i], ents[j]])
        if ((a, b) not in best or seg.length < best[(a, b)].length) and seg.length <= NET_MAX_M \
                and zone.covers(seg):
            mid = seg.interpolate(0.5, normalized=True)
            if bnd.distance(mid) >= hug and not len(road_tree.query(mid, predicate="dwithin", distance=hug)):
                best[(a, b)] = seg
    if not best:
        return []
    keys = list(best)
    w = csr_matrix(([best[k].length for k in keys], ([k[0] for k in keys], [k[1] for k in keys])),
                   shape=(ng, ng))
    mst = minimum_spanning_tree(w)
    tree = {tuple(sorted(e)) for e in zip(*mst.nonzero())}
    dist = shortest_path(mst, directed=False)
    return [best[(a, b)] for a, b in keys
            if (a, b) in tree or (np.isfinite(dist[a, b]) and dist[a, b] >= SHORTCUT * best[(a, b)].length)]


def other_lines(region):
    """Candidates of the other types (their crossings with a meadow outline are entries)"""
    crs = REGIONS[region]["crs"]
    files = [f for f in region_dir(region).glob("candidates_*.geojson")
             if f.stem not in ("candidates_meadow", "candidates_field_edge")]
    if not files:
        return np.array([], dtype=object)
    return np.concatenate([gpd.read_file(f).to_crs(crs).geometry.values for f in files])


def import_meadow(region):
    """Tier 2: lines across meadows (axis or network). Import the other types first"""
    crs = REGIONS[region]["crs"]
    a = open_areas(region)
    m = a[a.cls == "meadow"]
    if m.empty:
        return finish(empty(region), 2)
    areas = shapely.get_parts(shapely.union_all(m.geometry.values))
    areas = areas[shapely.area(areas) >= MEADOW_MIN_M2]
    rd = roads(region)
    road_tree = shapely.STRtree(rd)
    wild = other_lines(region)
    wild_tree = shapely.STRtree(wild) if len(wild) else None

    lines, n_axis, n_net = [], 0, 0
    for poly, w in zip(areas, width_m(areas)):
        ents, groups = entries(poly, road_tree, wild_tree, wild)
        if not ents:
            continue
        ax = medial_axis(poly, w) if w < AXIS_MAX_W else shapely.LineString()
        if not ax.is_empty and ax.length >= MIN_LEN_M:
            lines += list(shapely.get_parts(ax)) + connectors(poly, ents, ax)
            n_axis += 1
        else:
            net = network(poly, ents, groups, w, road_tree)
            lines += net
            n_net += bool(net)
    log(f"{region} meadow: {len(areas)} areas, {n_axis} axes, {n_net} networks")

    near = np.concatenate([rd, osm_lines(region, "streams", skip=()).geometry.values,
                           osm_lines(region, "cutline", skip=()).geometry.values])
    return finish(gpd.GeoDataFrame(geometry=drop_along(lines, near), crs=crs), 2)


def keep_runs(lines, masks):
    if not len(lines):
        return []
    length = shapely.length(lines)
    n = np.maximum((length // EDGE_STEP).astype(int), 1) + 1          # samples incl. both ends
    idx = np.repeat(np.arange(len(lines)), n)
    start = np.r_[0, np.cumsum(n)[:-1]]
    pos = (np.arange(n.sum()) - np.repeat(start, n)) * np.repeat(length / (n - 1), n)
    ok, fill = masks(shapely.line_interpolate_point(lines[idx], pos))
    fill = fill & ~ok if fill is not None else np.zeros(len(ok), bool)
    max_fill = EDGE_FILL_M // EDGE_STEP
    out = []
    for k, (s, cnt) in enumerate(zip(start, n)):
        o, f, d = ok[s:s + cnt].copy(), fill[s:s + cnt], pos[s:s + cnt]
        i = 0
        while i < cnt:                                      # short gaps next to kept parts
            if not f[i]:
                i += 1
                continue
            j = i
            while j + 1 < cnt and f[j + 1]:
                j += 1
            touches = (i > 0 and ok[s + i - 1]) or (j + 1 < cnt and ok[s + j + 1])
            if touches and j - i + 1 <= max_fill:
                o[i:j + 1] = True
            i = j + 1
        i = 0
        while i < cnt:
            if not o[i]:
                i += 1
                continue
            j = i
            while j + 1 < cnt and o[j + 1]:
                j += 1
            if j > i:
                out.append(shapely.ops.substring(lines[k], d[i], d[j]))
            i = j + 1
    return out


def near_mask(targets, dist):
    tree = shapely.STRtree(targets)

    def f(pts):
        hit = np.zeros(len(pts), bool)
        hit[np.unique(tree.query(pts, predicate="dwithin", distance=dist)[0])] = True
        return hit
    return f


def import_field_edge(region):
    """Tier 3: farmland edges at a forest and all pasture edges, not along highways."""
    crs = REGIONS[region]["crs"]
    a = open_areas(region)
    on_road = near_mask(roads(region), EDGE_ROAD_M)
    by_forest = near_mask(forest(region).geometry.values, EDGE_FOREST_M)

    def farmland(p):
        free = ~on_road(p)
        return by_forest(p) & free, free

    def pasture(p):
        return ~on_road(p), None

    out = []
    for cls, masks in (("farmland", farmland), ("pasture", pasture)):
        part = a[a.cls == cls]
        if part.empty:
            continue
        edges = shapely.line_merge(shapely.union_all(shapely.boundary(part.geometry.values)))
        out += keep_runs(shapely.get_parts(edges), masks)
    return finish(gpd.GeoDataFrame(geometry=out, crs=crs), 3)


TYPES = {
    "power_line": import_power_line,
    "stream": import_stream,
    "cutline": import_cutline,
    "forest_compartment": import_forest_compartment,
    "railway_abandoned": import_railway_abandoned,
    "railway_disused": import_railway_disused,
    "pipeline": import_pipeline,
    "dyke": import_dyke,
    "piste_downhill": import_piste_downhill,
    "meadow": import_meadow,
    "field_edge": import_field_edge,
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--region", required=True, choices=REGIONS)
    ap.add_argument("--type", required=True, choices=TYPES)
    a = ap.parse_args()

    crs = REGIONS[a.region]["crs"]
    c = TYPES[a.type](a.region)

    keep = gpd.GeoDataFrame(geometry=c.geometry.values, crs=crs)
    keep["highway"] = "path"
    keep["off-trail"] = "yes"
    keep["off-trail:type"] = a.type
    keep["off-trail:tier"] = c["tier"].astype(int).values
    keep["foot"] = "yes"

    out = region_dir(a.region) / f"candidates_{a.type}.geojson"
    if keep.empty:
        out.unlink(missing_ok=True)
        log(f"{a.region} {a.type}: no candidates")
        return
    keep.to_crs(4326).to_file(out, driver="GeoJSON")
    log(f"saved {out}: {len(keep)} segments, {keep.length.sum() / 1000:.0f} km")


if __name__ == "__main__":
    main()