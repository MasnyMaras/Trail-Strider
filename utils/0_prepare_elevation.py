#!/usr/bin/env python3
"""Elevation tiles (.bef) for the rd5 build, from Copernicus GLO-30.

"""
import argparse
import json
import math
import random
import subprocess
from pathlib import Path

import numpy as np
import rasterio
import requests
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from rasterio.windows import Window

from utils.utils_for_utils.common import REGIONS, BASE, DATA, log, run

JAR = Path.home() / "zsd2/brouter/brouter-1.7.10/brouter-1.7.10-all.jar"
URL = "https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif"
OUT = DATA / "elevation"
N = 3601
STEP = 1 / 3600
NODATA = -32768
_missing = set()


def pbf_bbox(pbf):
    def info(*extra):
        res = subprocess.run(["osmium", "fileinfo", "-j", *extra, str(pbf)],
                             capture_output=True, text=True, check=True)
        return json.loads(res.stdout)
    boxes = info()["header"]["boxes"] or [info("-e")["data"]["bbox"]]
    b = np.array(boxes, float)
    return b[:, 0].min(), b[:, 1].min(), b[:, 2].max(), b[:, 3].max()


def tiles5(bbox):
    x0, y0, x1, y1 = bbox
    return {(lon, lat)
            for lon in range(5 * math.floor(x0 / 5), math.ceil(x1), 5)
            for lat in range(5 * math.floor(y0 / 5), math.ceil(y1), 5)}


def bef_name(lon0, lat0):
    # CGIAR naming used by PosUnifier (UseRasterRd5FileName = false)
    return f"srtm_{(lon0 + 180) // 5 + 1:02d}_{(60 - lat0) // 5:02d}"


def cop_name(lon, lat):
    return f"Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM"


def fetch(lon, lat, dl):
    name = cop_name(lon, lat)
    hit = next(DATA.glob(f"dem*/{name}.tif"), None) or next(OUT.glob(f"glo30/{name}.tif"), None)
    if hit or name in _missing:
        return hit
    r = requests.get(URL.format(n=name), stream=True, timeout=120)
    if r.status_code in (403, 404):
        _missing.add(name)
        with open(dl / "missing.txt", "a") as f:
            f.write(name + "\n")
        return None
    r.raise_for_status()
    tmp = dl / f"{name}.part"
    with open(tmp, "wb") as f:
        for chunk in r.iter_content(1 << 20):
            f.write(chunk)
    return tmp.rename(dl / f"{name}.tif")


def paste(dst, path, lon, lat):
    with rasterio.open(path) as s:
        l, b, r, t = s.bounds
        x = lon + np.arange(N) * STEP
        y = lat + 1 - np.arange(N) * STEP
        cols = np.nonzero((x > l) & (x < r))[0]
        rows = np.nonzero((y > b) & (y < t))[0]
        if not len(cols) or not len(rows):
            return
        c0, c1, r0, r1 = cols[0], cols[-1] + 1, rows[0], rows[-1] + 1
        sub = np.full((r1 - r0, c1 - c0), np.nan, np.float32)
        sub_tr = from_origin(x[c0] - STEP / 2, y[r0] + STEP / 2, STEP, STEP)
        # source window around the target area, 2 px margin
        inv = ~s.transform
        ca, ra = inv * (x[c0] - STEP, y[r0] + STEP)
        cb, rb = inv * (x[c1 - 1] + STEP, y[r1 - 1] - STEP)
        sc0, sr0 = max(math.floor(ca) - 2, 0), max(math.floor(ra) - 2, 0)
        sc1, sr1 = min(math.ceil(cb) + 2, s.width), min(math.ceil(rb) + 2, s.height)
        win = Window(sc0, sr0, sc1 - sc0, sr1 - sr0)
        reproject(s.read(1, window=win).astype(np.float32), sub,
                  src_transform=s.window_transform(win), src_crs=s.crs, src_nodata=s.nodata,
                  dst_transform=sub_tr, dst_crs="EPSG:4326", dst_nodata=np.nan,
                  resampling=Resampling.bilinear)
        view = dst[r0:r1, c0:c1]
        ok = np.isfinite(sub)
        view[ok] = sub[ok]


def make_hgt(lon, lat, srcs, out):
    dst = np.full((N, N), np.nan, np.float32)
    for p in srcs:
        paste(dst, p, lon, lat)
    z = np.rint(dst)
    # the converter turns every 0 into NODATA
    low = (z == 0) & (dst != 0)
    z[low] = np.where(dst[low] < 0, -1, 1)
    z[~np.isfinite(dst) | (dst == 0)] = NODATA
    z.astype(">i2").tofile(out)

# post build checks
def check_bef(bef_dir, hgt_dir, tiles, k=4):
    """Elevation read back through PosUnifier at random land points vs the hgt value."""
    diffs, missing = [], 0
    for lon0, lat0 in sorted(tiles):
        hgts = [p for p in hgt_dir.glob("N*E*.hgt")
                if lon0 <= int(p.stem[4:]) < lon0 + 5 and lat0 <= int(p.stem[1:3]) < lat0 + 5]
        for p in random.sample(hgts, min(k, len(hgts))):
            z = np.fromfile(p, ">i2").reshape(N, N)
            rr, cc = np.nonzero(z[100:-100, 100:-100] != NODATA)
            if not len(rr):
                continue
            i = random.randrange(len(rr))
            row, col = rr[i] + 100, cc[i] + 100
            lon, lat = int(p.stem[4:]) + col * STEP, int(p.stem[1:3]) + 1 - row * STEP
            res = subprocess.run(["java", "-cp", JAR, "btools.mapcreator.PosUnifier",
                                  bef_dir, f"{lon:.6f}", f"{lat:.6f}"],
                                 capture_output=True, text=True)
            line = [ln for ln in res.stdout.splitlines() if "selv for bef" in ln][-1]
            ele = float(line.rsplit("=", 1)[1])
            if ele <= NODATA / 4:
                missing += 1
            else:
                diffs.append(abs(ele - z[row, col]))
    log(f"check: {len(diffs)} points, median |diff| {np.median(diffs):.1f} m, "
        f"max {max(diffs):.1f} m, no elevation: {missing}")
    if missing or not diffs:
        raise SystemExit("bef check failed")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--country", default="poland,romania")
    ap.add_argument("--all-tiles", action="store_true", help="every rd5 tile of the countries")
    a = ap.parse_args()

    countries = a.country.split(",")
    cboxes = [pbf_bbox(BASE[c]) for c in countries]
    if a.all_tiles:
        tiles = set().union(*(tiles5(b) for b in cboxes))
    else:
        tiles = set().union(*(tiles5(pbf_bbox(cfg["pbf"]))
                              for cfg in REGIONS.values() if cfg["country"] in countries))
    def in_country(lon, lat):
        return any(lon < x1 and lon + 1 > x0 and lat < y1 and lat + 1 > y0
                   for x0, y0, x1, y1 in cboxes)

    cells = sorted({(lon, lat) for lon0, lat0 in tiles
                    for lon in range(lon0, lon0 + 5) for lat in range(lat0, lat0 + 5)
                    if in_country(lon, lat)})
    log(f"rd5 tiles: {', '.join(bef_name(*t) for t in sorted(tiles))}; 1-deg cells: {len(cells)}")

    dl, hgt_dir, bef_dir = OUT / "glo30", OUT / "hgt1", OUT / "srtm1_bef"
    for d in (dl, hgt_dir, bef_dir):
        d.mkdir(parents=True, exist_ok=True)
    if (dl / "missing.txt").exists():
        _missing.update((dl / "missing.txt").read_text().split())

    for lon, lat in cells:
        out = hgt_dir / f"N{lat:02d}E{lon:03d}.hgt"
        if out.exists() or fetch(lon, lat, dl) is None:
            continue
        # neighbors fill the shared edge row/column of the hgt grid
        srcs = [p for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                if in_country(lon + dx, lat + dy) and (p := fetch(lon + dx, lat + dy, dl))]
        make_hgt(lon, lat, srcs, out)
    gone = sorted(n for n in _missing if any(n == cop_name(*c) for c in cells))
    log(f"cells without a GLO-30 tile: {gone or 'none'}")

    for t in sorted(tiles):
        bef = bef_dir / f"{bef_name(*t)}.bef"
        if not bef.exists():
            run(["java", "-Xmx3g", "-cp", JAR, "btools.mapcreator.ElevationRasterTileConverter",
                 bef_name(*t), hgt_dir, bef_dir, 1])
        if not bef.exists():
            raise SystemExit(f"converter produced no {bef}")
    log(f"bef: {bef_dir}")
    check_bef(bef_dir, hgt_dir, tiles)


if __name__ == "__main__":
    main()
