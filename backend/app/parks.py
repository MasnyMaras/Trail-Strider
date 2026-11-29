import json

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.db import engine

# parki narodowe, przez które przechodzi trasa
PARKS_ON_ROUTE = text("""
    SELECT p.id, p.nazwa AS name, p.www AS website
    FROM app.parki p
    WHERE ST_Intersects(p.geom, ST_Transform(ST_SetSRID(ST_Force2D(ST_GeomFromGeoJSON(:geom)), 4326), 3857))
    ORDER BY p.nazwa
""")


def parks_on_route(geometry: dict) -> list[dict]:
    """Parki na trasie (geometry: GeoJSON LineString); pusta lista, gdy nie ma bazy albo tabeli app.parki."""
    try:
        with engine.connect() as conn:
            rows = conn.execute(PARKS_ON_ROUTE, {"geom": json.dumps(geometry)})
            return [dict(r) for r in rows.mappings()]
    except SQLAlchemyError:
        return []
