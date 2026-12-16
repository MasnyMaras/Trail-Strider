"""Plot all roads of the Małopolskie voivodeship from PostGIS in 3 classes."""
import os
import time
from pathlib import Path

import geopandas as gpd
import matplotlib.pyplot as plt
from dotenv import load_dotenv
from sqlalchemy import URL, create_engine

# credentials come from .env
load_dotenv()
engine = create_engine(URL.create(
    "postgresql+psycopg",
    username=os.environ["POSTGRES_USER"],
    password=os.environ["POSTGRES_PASSWORD"],
    host="127.0.0.1", port=5432,
    database=os.environ["POSTGRES_DB"],
))

# roads split into 3 classes (different line widths)
DROGI = """
    WITH w AS MATERIALIZED (   -- compute the boundary once
        SELECT ST_BuildArea(geom) AS geom FROM boundaries
        WHERE tags->>'name' = 'województwo małopolskie' AND tags->>'admin_level' = '4'
    )
    SELECT l.geom,
           CASE
             WHEN l.tags->>'highway' IN ('motorway','motorway_link','trunk','trunk_link',
                                         'primary','primary_link') THEN 'glowne'
             WHEN l.tags->>'highway' IN ('secondary','secondary_link',
                                         'tertiary','tertiary_link') THEN 'srednie'
             ELSE 'lokalne'
           END AS klasa
    FROM lines l, w
    WHERE l.tags->>'highway' IN (
          'motorway','motorway_link','trunk','trunk_link',
          'primary','primary_link','secondary','secondary_link',
          'tertiary','tertiary_link','unclassified','residential',
          'living_street','service')
      AND ST_Intersects(l.geom, w.geom)
"""

GRANICA = """
    SELECT ST_BuildArea(geom) AS geom FROM boundaries
    WHERE tags->>'name' = 'województwo małopolskie' AND tags->>'admin_level' = '4'
"""

# class: (colour, width); dict order = drawing order, main roads on top
STYL = {"lokalne": ("lightgray", 0.2), "srednie": ("gray", 0.6), "glowne": ("black", 1.2)}

# fetch data
t = time.perf_counter()
drogi = gpd.read_postgis(DROGI, engine, geom_col="geom")
granica = gpd.read_postgis(GRANICA, engine, geom_col="geom")
print(f"Pobrano z bazy w {time.perf_counter() - t:.1f} s ({len(drogi):,} odcinków dróg)")

# plot
fig, ax = plt.subplots(figsize=(16, 14))
for klasa, (kolor, grubosc) in STYL.items():
    drogi[drogi["klasa"] == klasa].plot(ax=ax, color=kolor, linewidth=grubosc)
granica.boundary.plot(ax=ax, color="blue", linewidth=1.5)
ax.set_title("Województwo małopolskie – drogi z bazy PostGIS", fontsize=18)
ax.text(0.99, 0.01, "© OpenStreetMap contributors", transform=ax.transAxes,
        ha="right", fontsize=10)
ax.set_axis_off()

Path("output").mkdir(exist_ok=True)
plt.savefig("output/malopolskie_drogi.png", dpi=200, bbox_inches="tight")
print("Zapisano output/malopolskie_drogi.png")
