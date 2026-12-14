"""Place-name search backed by the ``app.search_places`` table.

The table and its trigram/prefix indexes are built by ``db/sql/search_places.sql``.
Both the stored names and incoming queries are lower-cased and stripped of
Polish and Romanian diacritics, so "zakopane" matches "Zakopane" and
"sighetu" matches "Sighetu Marmației".
"""

from sqlalchemy import text

from app.db import engine


#: Query for 3+ character input: substring match or trigram similarity
#: (``%`` operator, threshold set per transaction in ``search_places``).
#: Ordering: exact match, then prefix match, then place priority
#: (city before village before other objects), then similarity score.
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

#: Query for short (2-character) input: prefix match only. Trigrams are unreliable
#: for such short strings, so the score is fixed at 0.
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
    """Find up to 12 named places matching the user's query.

    The query is trimmed, lower-cased and stripped of diacritics
    (``ąćęłńóśźżăâîșț``) the same way ``search_name`` is built in the database.
    Queries shorter than 3 characters use prefix matching only; longer ones also
    tolerate typos through ``pg_trgm`` similarity (threshold 0.2).

    Args:
        query: Text typed by the user, e.g. ``"Turbacz"`` or ``"zakopne"``.

    Returns:
        List of dicts with keys ``id`` (str), ``name``, ``category``, ``region``,
        ``region_id`` (``"malopolskie"``, ``"pomorskie"`` or ``"maramures"``),
        ``longitude``, ``latitude`` (WGS 84) and ``score`` (trigram similarity,
        0.0 for short queries), best matches first.

    Raises:
        sqlalchemy.exc.OperationalError: The database is unreachable.
        sqlalchemy.exc.ProgrammingError: ``app.search_places`` does not exist
            (``db/sql/search_places.sql`` was not run).
    """
    normalized_query = query.strip().lower().translate(str.maketrans(
        "ąćęłńóśźżăâîșț",
        "acelnoszzaaist",
    ))
    with engine.begin() as connection:
        connection.execute(text("SET LOCAL pg_trgm.similarity_threshold = 0.2"))
        statement = SEARCH_PLACES_SHORT if len(normalized_query) < 3 else SEARCH_PLACES
        rows = connection.execute(statement, {"query": normalized_query})
        return [dict(row) for row in rows.mappings()]
