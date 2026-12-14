-- search_places.sql
-- Builds app.search_places: one compact table of named objects used by the
-- place-search bar (GET /api/places/search, backend/app/places.py).
--
-- Sources: OSM points/lines/polygons/routes (osm2pgsql), app.miejsca,
-- app.noclegi and app.trails, clipped to app.map_regions.
-- Re-run after every data import; the script drops and rebuilds the table.
--
-- Usage: psql -d <db> -f db/sql/search_places.sql
-- Requires: pg_trgm (created below), app.map_regions and the tables above.

\timing on
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Remove indexes from the first implementation; searching now uses one compact
-- table instead of evaluating tags and geometries for every keystroke.
DROP INDEX IF EXISTS points_name_search_trgm_idx;
DROP INDEX IF EXISTS lines_name_search_trgm_idx;
DROP INDEX IF EXISTS polygons_name_search_trgm_idx;
DROP INDEX IF EXISTS routes_name_search_trgm_idx;
DROP INDEX IF EXISTS app.miejsca_name_search_trgm_idx;
DROP INDEX IF EXISTS app.noclegi_name_search_trgm_idx;
DROP INDEX IF EXISTS app.trails_name_search_trgm_idx;

-- One row per searchable name.
--   name         display name (OSM name, falling back to name:pl, name:en)
--   search_name  lower-case name without diacritics; the column that is matched
--   category     Polish label shown in the search results
--   region_id    malopolskie | pomorskie | maramures (used to switch the map)
--   priority     lower = shown first (city 0 ... borough 9, other place 10,
--                app objects 11, other OSM objects 20)
DROP TABLE IF EXISTS app.search_places;
CREATE TABLE app.search_places (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL,
    search_name text NOT NULL,
    category text NOT NULL,
    region text NOT NULL,
    region_id text NOT NULL,
    longitude double precision NOT NULL,
    latitude double precision NOT NULL,
    priority smallint NOT NULL
);

-- tagged_features: all osm2pgsql geometries with their tags
-- source_records:  named OSM objects + app objects, each with category,
--                  region and priority
-- located:         one representative point per object + normalized name
-- deduplicated:    the same name in the same region within ~100 m (EPSG:3857
--                  grid) is kept once, with the best priority
WITH tagged_features AS (
    SELECT tags, geom::geometry AS geom FROM points
    UNION ALL
    SELECT tags, geom::geometry FROM lines
    UNION ALL
    SELECT tags, geom::geometry FROM polygons
    UNION ALL
    SELECT tags, geom::geometry FROM routes
),
source_records AS (
    SELECT
        coalesce(nullif(btrim(t.tags->>'name'), ''),
                 nullif(btrim(t.tags->>'name:pl'), ''),
                 nullif(btrim(t.tags->>'name:en'), '')) AS name,
        CASE
            WHEN t.tags->>'place' IN (
                'city', 'town', 'village', 'hamlet', 'isolated_dwelling',
                'locality', 'suburb', 'quarter', 'neighbourhood', 'borough'
            ) THEN 'Miejscowość'
            WHEN t.tags->>'place' IS NOT NULL THEN 'Miejsce'
            WHEN t.tags->>'tourism' IS NOT NULL THEN 'Turystyka'
            WHEN t.tags->>'natural' IS NOT NULL THEN 'Przyroda'
            WHEN t.tags->>'historic' IS NOT NULL THEN 'Zabytek'
            WHEN t.tags->>'waterway' IS NOT NULL THEN 'Woda'
            WHEN t.tags->>'amenity' IS NOT NULL THEN 'Usługi'
            WHEN t.tags->>'leisure' IS NOT NULL THEN 'Rekreacja'
            ELSE 'Obiekt OSM'
        END AS category,
        r.name AS region,
        CASE r.name
            WHEN 'województwo małopolskie' THEN 'malopolskie'
            WHEN 'województwo pomorskie' THEN 'pomorskie'
            WHEN 'Maramureș' THEN 'maramures'
        END AS region_id,
        t.geom,
        CASE
            WHEN t.tags->>'place' = 'city' THEN 0
            WHEN t.tags->>'place' = 'town' THEN 1
            WHEN t.tags->>'place' = 'village' THEN 2
            WHEN t.tags->>'place' = 'hamlet' THEN 3
            WHEN t.tags->>'place' = 'isolated_dwelling' THEN 4
            WHEN t.tags->>'place' = 'locality' THEN 5
            WHEN t.tags->>'place' = 'suburb' THEN 6
            WHEN t.tags->>'place' = 'quarter' THEN 7
            WHEN t.tags->>'place' = 'neighbourhood' THEN 8
            WHEN t.tags->>'place' = 'borough' THEN 9
            WHEN t.tags->>'place' IS NOT NULL THEN 10
            ELSE 20
        END AS priority
    FROM tagged_features t
    JOIN app.map_regions r ON ST_Intersects(t.geom, r.geom)
    WHERE coalesce(nullif(btrim(t.tags->>'name'), ''),
                   nullif(btrim(t.tags->>'name:pl'), ''),
                   nullif(btrim(t.tags->>'name:en'), '')) IS NOT NULL

    UNION ALL

    SELECT m.nazwa, m.rodzaj, r.name,
           CASE r.name
               WHEN 'województwo małopolskie' THEN 'malopolskie'
               WHEN 'województwo pomorskie' THEN 'pomorskie'
               WHEN 'Maramureș' THEN 'maramures'
           END,
           m.geom, 11
    FROM app.miejsca m
    JOIN app.map_regions r ON ST_Intersects(m.geom, r.geom)
    WHERE nullif(btrim(m.nazwa), '') IS NOT NULL

    UNION ALL

    SELECT n.nazwa, n.rodzaj, r.name,
           CASE r.name
               WHEN 'województwo małopolskie' THEN 'malopolskie'
               WHEN 'województwo pomorskie' THEN 'pomorskie'
               WHEN 'Maramureș' THEN 'maramures'
           END,
           n.geom, 11
    FROM app.noclegi n
    JOIN app.map_regions r ON ST_Intersects(n.geom, r.geom)
    WHERE nullif(btrim(n.nazwa), '') IS NOT NULL

    UNION ALL

    SELECT t.name, 'szlak', r.name,
           CASE r.name
               WHEN 'województwo małopolskie' THEN 'malopolskie'
               WHEN 'województwo pomorskie' THEN 'pomorskie'
               WHEN 'Maramureș' THEN 'maramures'
           END,
           t.geom, 11
    FROM app.trails t
    JOIN app.map_regions r ON ST_Intersects(t.geom, r.geom)
    WHERE nullif(btrim(t.name), '') IS NOT NULL
),
located AS (
    SELECT
        name,
        translate(lower(btrim(name)), 'ąćęłńóśźżăâîșț', 'acelnoszzaaist') AS search_name,
        category,
        region,
        region_id,
        ST_PointOnSurface(geom) AS location,
        priority
    FROM source_records
    WHERE name IS NOT NULL AND btrim(name) <> ''
),
deduplicated AS (
    SELECT *,
        row_number() OVER (
            PARTITION BY search_name, region_id,
                         round(ST_X(location) / 100), round(ST_Y(location) / 100)
            ORDER BY priority
        ) AS duplicate_rank
    FROM located
)
INSERT INTO app.search_places
    (name, search_name, category, region, region_id, longitude, latitude, priority)
SELECT
    name,
    search_name,
    category,
    region,
    region_id,
    ST_X(ST_Transform(location, 4326)),
    ST_Y(ST_Transform(location, 4326)),
    priority
FROM deduplicated
WHERE duplicate_rank = 1;

-- Trigram index: typo-tolerant search (% operator, similarity()) and
-- LIKE '%text%' for queries of 3+ characters.
CREATE INDEX search_places_name_trgm_idx
    ON app.search_places USING gin (search_name gin_trgm_ops);
-- B-tree with text_pattern_ops: fast LIKE 'text%' prefix search, used for
-- short (2-character) queries.
CREATE INDEX search_places_name_prefix_idx
    ON app.search_places (search_name text_pattern_ops);

ANALYZE app.search_places;

COMMENT ON TABLE app.search_places IS
    'Lokalny indeks wyszukiwania nazw OSM i obiektów aplikacji; przebuduj db/sql/search_places.sql po aktualizacji danych.';

SELECT region_id, count(*) AS searchable_names
FROM app.search_places
GROUP BY region_id
ORDER BY region_id;

COMMIT;
