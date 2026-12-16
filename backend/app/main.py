from typing import Literal, Any
import json
import logging

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import OperationalError, ProgrammingError

from app.db import engine
from app.lodgings import lodgings_near_route
from app.parks import parks_on_route
from app.places import search_places as search_places_in_database
from app.routing_client import get_route, get_lodgings


app = FastAPI(title="Trail-Strider API")
logger = logging.getLogger(__name__)

MAX_LODGING_BUFFER_M = 15000
MAX_DAYS = 10
BUFFER_FACTORS = (1, 2, 3)

PARK_WARNING = "Trasa przechodzi przez park narodowy – w parku prowadzimy wyłącznie szlakami, tryb „na dziko” został wyłączony dla tej trasy."


def _crosses_national_park(geometry: dict) -> bool:
    """True when the route crosses a national park (natural parks such as Parcul Natural ... are skipped)."""
    return any("Natural" not in p["name"] for p in parks_on_route(geometry))


def _is_no_lodgings(e: HTTPException) -> bool:
    return isinstance(e.detail, dict) and e.detail.get("code") == "no_lodgings"

class RouteRequest(BaseModel):
    points: list[tuple[float, float]]       # [[lon, lat], ...]
    mode: Literal["m", "a"] = "m"           # m - manual, a - automatic
    profile_flag: Literal["w", "n"] = "n"   # w - off-trail, n - normal

class PlanRequest(BaseModel):
    path: dict[str, Any]    # GeoJSON from /api/route
    points: list[tuple[float, float]] | None = None  # route points
    n: int = Field(ge=1, le=MAX_DAYS)    # number of days
    tmax: float = Field(gt=0)    # max time for one fragment [h]
    beta: float = Field(0.15, ge=0.0, le=0.5)  # safety margin
    level: Literal["b", "i", "a"] = "i"
    profile_flag: Literal["w", "n"] = "n"
    buffer_m: int = Field(1000, ge=0, le=5000)
    types: list[str] | None = None

@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/health/db")
def health_db():
    try:
        with engine.connect() as conn:
            postgis = conn.execute(text("SELECT postgis_lib_version()")).scalar_one()
    except OperationalError:
        raise HTTPException(status_code=503, detail="database unavailable")
    return {"db": "ok", "postgis": postgis}


@app.get("/api/places/search")
def search_places(q: str = Query(min_length=2, max_length=100)):
    """Search places by name for the frontend search bar (autocomplete).

    Args:
        q: Search text, 2-100 characters. Leading/trailing spaces are ignored.

    Returns:
        Up to 12 matches as returned by ``app.places.search_places``
        (name, category, region, region_id, longitude, latitude, score).

    Raises:
        HTTPException: 422 when fewer than 2 non-space characters are given;
            503 when the database is unreachable or the search table has not
            been created yet.
    """
    query = q.strip()
    if len(query) < 2:
        raise HTTPException(status_code=422, detail="Wpisz co najmniej 2 znaki.")
    try:
        return search_places_in_database(query)
    except OperationalError:
        raise HTTPException(status_code=503, detail="database unavailable")
    except ProgrammingError:
        logger.exception("place search is not initialized")
        raise HTTPException(
            status_code=503,
            detail="Wyszukiwanie nie jest skonfigurowane. Uruchom db/sql/search_places.sql "
                   "oraz skrypty tworzące dane miejsc, noclegów i szlaków.",
        )


@app.post("/api/route")
def plan_route(req: RouteRequest):
    route = get_route(req.points, req.mode, req.profile_flag)
    warning = None
    if req.profile_flag == "w":
        try:
            geometry = route["route"]["features"][0]["geometry"]
        except (KeyError, IndexError, TypeError):
            geometry = None
        if geometry and _crosses_national_park(geometry):
            # off-trail inside national parks is not allowed: recompute with the trails-only profile
            route = get_route(req.points, req.mode, "n")
            warning = PARK_WARNING
    try:
        feature = route["route"]["features"][0]
        feature["properties"] = {}
        feature["geometry"]["coordinates"] = [
            [lon, lat, round(ele)] for lon, lat, ele in feature["geometry"]["coordinates"]
        ]
        route["elevation_profile"] = [
            {"distance_meters": round(p["distance_meters"]), "elevation_meters": round(p["elevation_meters"])}
            for p in route["elevation_profile"]
        ]
        route["total_distance_meters"] = round(route["total_distance_meters"])
        route["estimated_duration_seconds"] = round(route["estimated_duration_seconds"])
        route["warning"] = warning
    except (KeyError, IndexError, TypeError, ValueError) as e:
        logger.warning("invalid route from routing: %r", e)
        raise HTTPException(status_code=502, detail="invalid route from routing service")
    return route


def _route_geometry(geojson: dict) -> dict:
    try:
        return geojson["features"][0]["geometry"]
    except (KeyError, IndexError, TypeError):
        raise HTTPException(status_code=422, detail="invalid path geojson")

def _plan_path(req: PlanRequest) -> dict:
    if req.profile_flag == "n":
        return req.path
    if not req.points or len(req.points) < 2:
        raise HTTPException(status_code=422, detail="Do wyznaczenia trasy na dziko potrzebne są co najmniej 2 punkty trasy.")
    route = get_route(req.points, "m", req.profile_flag)
    try:
        geojson = route["route"]
        _ = geojson["features"][0]["geometry"]["coordinates"]
    except (KeyError, IndexError, TypeError):
        raise HTTPException(status_code=502, detail="invalid route from routing service")
    return geojson

@app.post("/api/plan")
def plan_lodgings(req: PlanRequest):
    path = req.path
    geometry = _route_geometry(path)
    # spurs to lodgings must not go off-trail inside a national park either
    profile_flag = "n" if req.profile_flag == "w" and _crosses_national_park(geometry) else req.profile_flag
    buffers = list(dict.fromkeys(min(req.buffer_m * f, MAX_LODGING_BUFFER_M) for f in BUFFER_FACTORS))
    last_error, prev_count = None, -1
    for buffer_m in buffers:
        try:
            db_lodgings = lodgings_near_route(geometry, buffer_m, req.types)
        except OperationalError:
            raise HTTPException(status_code=503, detail="database unavailable")
        except ProgrammingError:
            raise HTTPException(status_code=503, detail="lodgings unavailable: run db/sql/noclegi.sql")

        if len(db_lodgings) == prev_count:
            continue
        prev_count = len(db_lodgings)

        db_lodgings = json.loads(json.dumps(db_lodgings, default=float))
        try:
            result = get_lodgings(path, db_lodgings, req.n, req.tmax, req.beta, req.level, profile_flag)
        except HTTPException as e:
            if _is_no_lodgings(e):
                last_error = e
                continue
            raise
        result["buffer_m_used"] = buffer_m
        return result

    raise HTTPException(status_code=422, detail=last_error.detail["message"] if last_error else "Nie znaleziono noclegów.")


class ParksRequest(BaseModel):
    path: dict[str, Any]

@app.post("/api/parks")
def route_parks(req: ParksRequest):
    """Return the national parks the route passes through."""
    return parks_on_route(_route_geometry(req.path))
