import subprocess
import time
from pathlib import Path

import geopandas as gpd

DATA = Path("data")

REGIONS = {
    "malopolskie": dict(country="poland", crs=2180,
                        pbf=DATA / "malopolskie-latest.osm.pbf", slope=DATA / "slope_malopolskie.tif"),
    "pomorskie":   dict(country="poland", crs=2180,
                        pbf=DATA / "pomorskie-latest.osm.pbf", slope=DATA / "slope_pomorskie.tif"),
    "maramures":   dict(country="romania", crs=3844,
                        pbf=DATA / "maramures.osm.pbf", slope=DATA / "slope_maramures.tif"),
}
BASE = {"poland": DATA / "poland-latest.osm.pbf", "romania": DATA / "romania-latest.osm.pbf"}

TYPE_ORDER = ["power_line", "stream"]
TAGS = ["highway", "off-trail", "off-trail:type", "off-trail:tier", "foot"]

HIGHWAYS = ("w/highway=track,path,footway,bridleway,cycleway,unclassified,residential,"
            "tertiary,secondary,primary,service,living_street,pedestrian,steps")

LAYERS = {  # name: (osmium filter, geometry type)
    "power": (["w/power=line,minor_line"], "linestring"),
    "streams": (["w/waterway=stream"], "linestring"),
    "forest": (["a/landuse=forest", "a/natural=wood"], "polygon"),
    "excl_areas": (["a/boundary=national_park", "a/protect_class=2", "a/access=private",
                    "a/access=no", "a/landuse=residential", "a/landuse=farmyard",
                    "a/landuse=industrial", "a/landuse=military"], "polygon"),
    "barriers": (["w/highway=motorway,motorway_link,trunk,trunk_link",
                  "w/railway=rail", "w/waterway=river"], "linestring"),
}

_t0 = time.time()


def log(msg):
    print(f"[{time.time() - _t0:6.0f}s] {msg}", flush=True)


def run(cmd):
    cmd = [str(c) for c in cmd]
    res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0:
        print(res.stderr)
        raise SystemExit(f"command failed: {' '.join(cmd)}")


def region_dir(region):
    return DATA / region


def osm_dir(region):
    d = DATA / region / "osm"
    d.mkdir(parents=True, exist_ok=True)
    return d


def layer(region, name):
    out = osm_dir(region) / f"{name}.geojson"
    if out.exists():
        return out
    filters, geom = LAYERS[name]
    pbf = osm_dir(region) / f"{name}.osm.pbf"
    run(["osmium", "tags-filter", REGIONS[region]["pbf"], *filters, "-o", pbf, "--overwrite"])
    run(["osmium", "export", pbf, "-f", "geojson", f"--geometry-types={geom}",
         "-o", out, "--overwrite"])
    return out


def buildings(region):
    """GeoPackage with buildings for removing paths that go over property"""
    out = osm_dir(region) / "buildings.gpkg"
    if out.exists():
        return out
    pbf = osm_dir(region) / "buildings.osm.pbf"
    run(["osmium", "tags-filter", REGIONS[region]["pbf"], "a/building", "-o", pbf, "--overwrite"])
    run(["ogr2ogr", "-f", "GPKG", out, pbf, "multipolygons", "-select", "building",
         "--config", "OSM_MAX_TMPFILE_SIZE", "1000"])
    return out


def empty_gdf(crs):
    return gpd.GeoDataFrame(geometry=[], crs=crs)