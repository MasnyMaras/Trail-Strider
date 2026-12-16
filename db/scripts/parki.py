"""Load national park boundaries (from Overpass) into app.parki."""
import json
import os
import urllib.parse
import urllib.request

import psycopg
from dotenv import load_dotenv

OVERPASS = "https://overpass-api.de/api/interpreter"

# park websites missing in OSM
STRONY = {
    "Babiogórski Park Narodowy": "https://bgpn.gov.pl/",
    "Ojcowski Park Narodowy": "https://opn.gov.pl/",
    "Pieniński Park Narodowy": "https://piepn.gov.pl/",
    "Parcul Național Munții Rodnei": "https://www.parcrodna.ro/",
    "Parcul Natural Munții Maramureșului": "https://www.muntiimaramuresului.ro/",
}

# relation ids of national parks present in the database
PARKI_W_BAZIE = """
WITH r AS (
    SELECT ST_BuildArea(geom) AS geom FROM boundaries
    WHERE tags->>'admin_level' = '4'
      AND tags->>'name' IN ('województwo małopolskie', 'województwo pomorskie', 'Maramureș')
)
SELECT DISTINCT b.relation_id
FROM boundaries b, r
WHERE (b.tags->>'boundary' = 'national_park' OR b.tags->>'protect_class' = '2')
  AND b.tags->>'name' IS NOT NULL
  AND ST_Intersects(b.geom, r.geom)
"""


def pobierz_granice(ids):
    """Fetch relations from Overpass with full boundary geometry (out geom)."""
    zapytanie = f"[out:json][timeout:180];rel(id:{','.join(map(str, ids))});out geom;"
    dane = urllib.parse.urlencode({"data": zapytanie}).encode()
    req = urllib.request.Request(OVERPASS, data=dane, headers={"User-Agent": "Trail-Strider (projekt studencki)"})
    with urllib.request.urlopen(req, timeout=300) as odp:
        return json.load(odp)["elements"]


def linie_wkt(relacja):
    """Return the relation boundary ways as a WKT MULTILINESTRING (lon lat)."""
    linie = []
    for m in relacja["members"]:
        punkty = [p for p in m.get("geometry") or [] if p]
        if m["type"] == "way" and len(punkty) >= 2:
            linie.append("(" + ",".join(f"{p['lon']} {p['lat']}" for p in punkty) + ")")
    return "MULTILINESTRING(" + ",".join(linie) + ")"


load_dotenv()
with psycopg.connect(host="127.0.0.1", user=os.environ["POSTGRES_USER"],
                     password=os.environ["POSTGRES_PASSWORD"], dbname=os.environ["POSTGRES_DB"]) as conn:
    ids = [r[0] for r in conn.execute(PARKI_W_BAZIE).fetchall()]
    print(f"parki w bazie: {len(ids)}")
    relacje = pobierz_granice(ids)
    print(f"pobrane z Overpass: {len(relacje)}")

    conn.execute("CREATE SCHEMA IF NOT EXISTS app")
    conn.execute("DROP TABLE IF EXISTS app.parki")
    conn.execute("CREATE TABLE app.parki (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "
                 "nazwa text NOT NULL, www text, geom geometry(MultiPolygon, 3857) NOT NULL)")

    # build the park area from its boundary lines
    for rel in relacje:
        tagi = rel.get("tags", {})
        nazwa = tagi.get("name")
        www = tagi.get("website") or tagi.get("contact:website") or tagi.get("url") or STRONY.get(nazwa)
        conn.execute("INSERT INTO app.parki (nazwa, www, geom) SELECT %s, %s, g FROM "
                     "(SELECT ST_Multi(ST_BuildArea(ST_Transform(ST_GeomFromText(%s, 4326), 3857))) AS g) x "
                     "WHERE g IS NOT NULL", (nazwa, www, linie_wkt(rel)))

    # for duplicate names keep the largest area
    conn.execute("DELETE FROM app.parki a USING app.parki b "
                 "WHERE a.nazwa = b.nazwa AND ST_Area(a.geom) < ST_Area(b.geom)")
    conn.execute("CREATE INDEX parki_geom_idx ON app.parki USING gist (geom)")
    conn.execute("ANALYZE app.parki")
    conn.execute("""COMMENT ON TABLE app.parki IS '{"description": "Parki narodowe z OSM (granice z Overpass API); db/scripts/parki.py", "attribution": "© OpenStreetMap contributors"}'""")

    for nazwa, www, km2 in conn.execute(
            "SELECT nazwa, www, round(ST_Area(ST_Transform(geom, 3035)) / 1e6) FROM app.parki ORDER BY nazwa"):
        print(f"  {nazwa:45} {km2:>6} km²  {www or ''}")
