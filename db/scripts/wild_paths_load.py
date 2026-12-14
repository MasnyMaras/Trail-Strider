# Ścieżki „na dziko” (off-trail) - tabela app.wild_paths dla Martin.
# Wymaga pliku data/wild_paths.geojson (dysk). Uruchamiać z głównego folderu repozytorium, w db/.venv:
#   python db/scripts/wild_paths_load.py
import json
import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv

SOURCE = Path("data/wild_paths.geojson")

features = json.loads(SOURCE.read_text(encoding="utf-8"))["features"]
rows = [(f["properties"]["off-trail:type"], int(f["properties"]["off-trail:tier"]), json.dumps(f["geometry"]))
        for f in features]
print("w pliku:", len(rows))

load_dotenv()
with psycopg.connect(host="127.0.0.1", port=5432, user=os.environ["POSTGRES_USER"],
                     password=os.environ["POSTGRES_PASSWORD"], dbname=os.environ["POSTGRES_DB"]) as conn:
    conn.execute("CREATE SCHEMA IF NOT EXISTS app")
    conn.execute("DROP TABLE IF EXISTS app.wild_paths")
    conn.execute("""
        CREATE TABLE app.wild_paths (
            id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            type text NOT NULL,       -- off-trail:type, np. stream, power_line, meadow
            tier smallint NOT NULL,   -- off-trail:tier: 1, 2, 3 (niższy = ważniejszy w pipeline Artura)
            geom geometry(LineString, 3857) NOT NULL
        )""")
    # GeoJSON (EPSG:4326) -> geometria w układzie bazy (EPSG:3857)
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO app.wild_paths (type, tier, geom) "
                        "VALUES (%s, %s, ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326), 3857))", rows)
    conn.execute("CREATE INDEX wild_paths_geom_idx ON app.wild_paths USING gist (geom)")
    conn.execute("ANALYZE app.wild_paths")
    # komentarz w formacie JSON: Martin dołącza go do opisu źródła (TileJSON)
    conn.execute("""COMMENT ON TABLE app.wild_paths IS '{"description": "Ścieżki na dziko (off-trail) z utils/; db/scripts/wild_paths_load.py", "attribution": "© OpenStreetMap contributors"}'""")

    print("w bazie:", conn.execute("SELECT count(*) FROM app.wild_paths").fetchone()[0])
    for tier, typ, n, km in conn.execute("""
            SELECT tier, type, count(*), round(sum(ST_Length(ST_Transform(geom, 4326)::geography)) / 1000)
            FROM app.wild_paths GROUP BY 1, 2 ORDER BY 1, 3 DESC"""):
        print(f"  {tier}  {typ:20} {n:>7}  {km:>6} km")