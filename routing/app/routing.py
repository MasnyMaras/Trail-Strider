import os
from collections.abc import Sequence
from typing import Any, Literal

import requests
from requests.adapters import HTTPAdapter
import gpxpy
import gpxpy.gpx
import numpy as np
from concurrent.futures import ThreadPoolExecutor
from ortools.constraint_solver import routing_enums_pb2
from ortools.constraint_solver import pywrapcp

from app.utils.utils import (
    t_din33466,
    calculate_route_profile,
    build_distance_matrix,
    normalize_route_coordinates,
)

_session = requests.Session()
_session.mount("http://", HTTPAdapter(pool_connections=1, pool_maxsize=8))

BROUTER_URL = os.getenv("BROUTER_URL", "http://brouter:17777/brouter")

PROFILES = {
    "n": "trail-strider-normal",
    "w": "trail-strider-offtrail",
}
DEFAULT_PROFILE = PROFILES["n"]


class InvalidRouteDataError(RuntimeError):
    """Raised when BRouter returns route geometry that cannot be used safely."""


def tsp_solution(distance_matrix: np.ndarray) -> list[int]:
    """
    Find a low-cost route through all nodes using Google OR-Tools.

    Args:
        distance_matrix (2D, array-like): represents the cost of traveling from node i to node j.
    Returns:
        order (list, integer): list of node indices in visitation order, including the start and destination.
    Raises:
        RuntimeError: If OR-Tools fails to find a solution.
    """
    n = len(distance_matrix)
    if n < 2: return list(range(n))

    manager = pywrapcp.RoutingIndexManager(n,1,[0],[n-1])
    routing = pywrapcp.RoutingModel(manager)

    def distance_callback(from_index: int, to_index: int) -> int:
        from_node = manager.IndexToNode(from_index)
        to_node = manager.IndexToNode(to_index)
        return int(distance_matrix[from_node][to_node])

    callback_index = routing.RegisterTransitCallback(distance_callback)
    routing.SetArcCostEvaluatorOfAllVehicles(callback_index)

    search_parameters = pywrapcp.DefaultRoutingSearchParameters()
    search_parameters.first_solution_strategy = (
        routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    )
    search_parameters.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    )
    search_parameters.time_limit.seconds = 1

    solution = routing.SolveWithParameters(search_parameters)
    if solution is None:
        raise RuntimeError("OR-Tools: no solution found.")

    order = []
    index = routing.Start(0)

    while not routing.IsEnd(index):
        order.append(manager.IndexToNode(index))
        index = solution.Value(routing.NextVar(index))

    order.append(manager.IndexToNode(index))
    return order

def brouter_response(coordinates: Sequence[Sequence[float]], profile: str = DEFAULT_PROFILE) -> dict[str, Any]:
    """
    Uses brouter to designate a route based on given coordinates.

    Args:
        coordinates (list, array_like): list of [lon, lat] points in DD (Decimal Degrees) form.
        profile (str, optional): Profile name. Defaults to DEFAULT_PROFILE.
    Returns:
        dict: GeoJSON with the generated path.
    """
    points = "|".join(f"{lon},{lat}" for lon, lat in coordinates)

    response = _session.get(
        BROUTER_URL,
        params={
            "lonlats": f"{points}",
            "profile": profile,
            "alternativeidx": 0,
            "format": "geojson",
        },
        timeout = 10,
    )
    response.raise_for_status()
    return response.json()

def brouter_parallel(coordinates: Sequence[Sequence[float]], max_workers: int = 8,
                     profile: str = DEFAULT_PROFILE)-> dict[str, Any]:
    """
    Generates a route by requesting each consecutive pair of coordinates
    from BRouter in parallel and merging the resulting route segments.

    Args:
        coordinates (list, array_like): list of [lon, lat] points in DD (Decimal Degrees) form.
        max_workers (int): Maximum number of worker threads used to calculate route segments. Defaults to 8.

    Returns:
        dict: GeoJSON FeatureCollection containing the merged route.
    """
    if len(coordinates) <= 2:
        return brouter_response(coordinates, profile)

    legs = [coordinates[i:i + 2] for i in range(len(coordinates) - 1)]
    with ThreadPoolExecutor(max_workers) as ex:
        results = list(ex.map(lambda leg: brouter_response(leg, profile), legs))

    merged = []
    total_length = 0
    for i, res in enumerate(results):
        feature = res["features"][0]
        coords = feature["geometry"]["coordinates"]
        merged.extend(coords if i == 0 else coords[1:])
        total_length += int(feature.get("properties", {}).get("track-length", 0))

    first = results[0]["features"][0]
    return {
        "type": "FeatureCollection",
        "features": [{
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": merged},
            "properties": {**first.get("properties", {}), "track-length": str(total_length)},
        }],
    }

def create_gpx(route: dict[str, Any], splits: Sequence[int] | None = None,
               waypoints: Sequence[dict[str, Any]] | None = None, track_name: str = "day") -> str:
    """
    Converts GeoJSON route to GPX format. Does not save it as a file, but returns it as a dictionary instead.

    Args:
        route (dict): GeoJSON with the generated path.
        splits (list, optional): indices of route points where a day ends. Each one is the last
            point of one <trk> and the first point of the next. None means a single track.
        waypoints (list, optional): dicts with "lat", "lon" and optional "name" (e.g. lodgings).
        track_name (str): prefix of track names, used only when the route is split.
    Returns:
        str: generated path in GPX format.
    """
    features = route.get("features", [])
    if not features:
        raise ValueError("Invalid brouter response.")

    geometry = features[0].get("geometry", {})
    if geometry.get("type") != "LineString":
        raise ValueError("LineString geometry expected.")

    coordinates = geometry.get("coordinates", [])
    if not coordinates:
        raise ValueError("No coordinates found.")

    gpx = gpxpy.gpx.GPX()
    gpx.creator = "Trail-Strider"

    points = [
        gpxpy.gpx.GPXTrackPoint(latitude=c[1], longitude=c[0], elevation=c[2] if len(c) > 2 else None)
        for c in coordinates
    ]

    last = len(points) - 1
    cuts = sorted({int(s) for s in (splits or []) if 0 < s < last})
    bounds = [0, *cuts, last]

    for day, (a, b) in enumerate(zip(bounds[:-1], bounds[1:]), start=1):
        track = gpxpy.gpx.GPXTrack(name=f"{track_name} {day}" if cuts else None)
        track.segments.append(gpxpy.gpx.GPXTrackSegment(points=points[a:b + 1]))
        gpx.tracks.append(track)

    for i, w in enumerate(waypoints or [], start=1):
        gpx.waypoints.append(gpxpy.gpx.GPXWaypoint(
            latitude=w["lat"], longitude=w["lon"], name=w.get("name") or f"Nocleg {i}"))

    return gpx.to_xml()

def path(coordinates: Sequence[Sequence[float]], flag: Literal["m","a"] | None = "m",
         profile_flag: Literal["w", "n"] | None = "n") -> dict[str, Any]:
    """
    Generates path in selected mode.

    Args:
        coordinates (list, array_like): list of [lon, lat] points in DD (Decimal Degrees) form.
        flag (literal): "m" - manual mode, "a" - automatic mode. Defaults to "m".
        profile_flag (literal): "n" - normal routing, "w" - off-trail routing. Defaults to "n".
    Returns:
        dict: {
                "waypoints": input coordinates (if in auto mode - in optimized order),
                "json": GeoJSON including generated path.
                "gpx": generated path in GPX format.
            }
    Raises:
        ValueError: invalid arguments,
        requests.RequestException: brouter communication error.
    """
    if flag is None:
        flag = "m"
    if profile_flag is None:
        profile_flag = "n"
    if profile_flag not in PROFILES:
        raise ValueError("Unknown profile flag. Accepted values: 'w', 'n'.")
    profile = PROFILES[profile_flag]

    if not isinstance(coordinates, (list, tuple)):
        raise ValueError("Coordinates must be a list of points [lon, lat].")

    if len(coordinates) < 2:
        raise ValueError("Route must have at least 2 points.")

    for point in coordinates:
        if not isinstance(point, (list, tuple)) or len(point) != 2:
            raise ValueError("Each point must be [lon,lat].")

    if not isinstance(flag,str) or flag not in ("m", "a"):
        raise ValueError("Unknown flag. Accepted values: 'm', 'a'.")
    elif flag == "m":
        pass
    elif flag == "a":
        matrix = build_distance_matrix(coordinates)
        order = tsp_solution(matrix)
        coordinates = [coordinates[i] for i in order]
    else:
        raise ValueError("Unknown flag. Accepted values: 'm', 'a'.")

    route = brouter_parallel(coordinates, profile=profile)

    try:
        raw_coordinates = route["features"][0]["geometry"]["coordinates"]
    except (KeyError, IndexError, TypeError) as error:
        raise InvalidRouteDataError("BRouter returned invalid route geometry.") from error
    try:
        coords = normalize_route_coordinates(raw_coordinates)
    except ValueError as error:
        raise InvalidRouteDataError(str(error)) from error
    lengths, ups, downs, elevation = calculate_route_profile(coords)

    coords[:, 2] = elevation
    route["features"][0]["geometry"]["coordinates"] = coords.tolist()

    total_distance = float(lengths[-1])
    estimated_time = float(t_din33466(total_distance,float(ups[-1]),float(downs[-1])))
    time_s = estimated_time * 3600.0

    elevation_profile = [
        {
            "distance_meters": float(distance),
            "elevation_meters": float(height),
        }
        for distance, height in zip(lengths, elevation)
    ]

    gpx = create_gpx(route)

    return {
        "waypoints": coordinates,
        "route": route,
        "elevation_profile": elevation_profile,
        "total_distance_meters": total_distance,
        "estimated_duration_seconds": time_s,
        "gpx": gpx,
    }