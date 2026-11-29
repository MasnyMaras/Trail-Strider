from sqlalchemy import text

from app.db import engine


SEARCH_PLACES = text("""
    SELECT
        id::text,
        name,
        category,
        region,
        region_id,
        longitude,
        latitude,
        similarity(search_name, :query) AS score
    FROM app.search_places
    WHERE search_name LIKE '%' || :query || '%'
       OR search_name % :query
    ORDER BY
        (search_name = :query) DESC,
        (search_name LIKE :query || '%') DESC,
        priority,
        score DESC,
        name
    LIMIT 12
""")

SEARCH_PLACES_SHORT = text("""
    SELECT
        id::text,
        name,
        category,
        region,
        region_id,
        longitude,
        latitude,
        0.0 AS score
    FROM app.search_places
    WHERE search_name LIKE :query || '%'
    ORDER BY
        (search_name = :query) DESC,
        priority,
        name
    LIMIT 12
""")


def search_places(query: str) -> list[dict]:
    normalized_query = query.strip().lower().translate(str.maketrans(
        "ąćęłńóśźżăâîșț",
        "acelnoszzaaist",
    ))
    with engine.begin() as connection:
        connection.execute(text("SET LOCAL pg_trgm.similarity_threshold = 0.2"))
        statement = SEARCH_PLACES_SHORT if len(normalized_query) < 3 else SEARCH_PLACES
        rows = connection.execute(statement, {"query": normalized_query})
        return [dict(row) for row in rows.mappings()]
