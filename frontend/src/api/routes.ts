import type {
    RouteRequest,
    RouteResponse,
    ElevationCoordinates,
    ElevationPoint,
    LodgingsRawResponse,
    PlanRequest,
    ParsedDaySegment,
    ParkOnRoute,
    SplitSummary,
    RouteGeoJson,
} from "@/types/route"

/**
 * Runtime type guard for the `POST /api/route` response.
 *
 * Checks only the fields the UI relies on (`route`, `elevation_profile`,
 * distance, duration and `gpx`), so an older backend version is detected
 * before the map tries to draw it.
 *
 * @param value - Parsed JSON body of the response.
 * @returns `true` when the body has the current {@link RouteResponse} shape.
 */
function isRouteResponse(value: unknown): value is RouteResponse {
    if (!value || typeof value !== "object") return false

    const response = value as Record<string, unknown>
    return (
        typeof response.route === "object" &&
        response.route !== null &&
        Array.isArray(response.elevation_profile) &&
        typeof response.total_distance_meters === "number" &&
        typeof response.estimated_duration_seconds === "number" &&
        typeof response.gpx === "string"
    )
}

/**
 * Requests a walking route through the given points from the backend.
 *
 * @param request - Points as `[lon, lat]`, mode (`"m"` manual order,
 * `"a"` automatic order optimized by TSP) and optional BRouter profile
 * (`"n"` trails only, `"w"` with off-trail sections).
 * @param signal - Optional `AbortSignal` to cancel the request, e.g. when the
 * points change before the previous route has arrived.
 * @returns Route geometry with elevation, elevation profile, total distance,
 * estimated walking time and a GPX string.
 * @throws Error with the backend `detail` message (or a generic Polish message)
 * on an HTTP error, or when the response does not match {@link RouteResponse}.
 */
export async function calculateRoute(
    request: RouteRequest,
    signal?: AbortSignal,
): Promise<RouteResponse> {
    const response = await fetch("/api/route", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        signal,
        body: JSON.stringify(request),
    })

    const body: unknown = await response.json().catch(() => null)

    if (!response.ok) {
        const error = body as { detail?: unknown } | null
        throw new Error(
            typeof error?.detail === "string"
                ? error.detail
                : "Nie udało się wyznaczyć trasy.",
        )
    }

    if (!isRouteResponse(body)) {
        throw new Error(
            "Backend zwrócił starszy format odpowiedzi. Integracja trasy będzie dostępna po aktualizacji backendu.",
        )
    }

    return body
}
/**
 * Great-circle distance between two route vertices (haversine formula).
 *
 * @param c1 - First vertex `[lon, lat, elevation]`.
 * @param c2 - Second vertex `[lon, lat, elevation]`.
 * @returns Distance in meters (elevation is ignored).
 */
function haversineMeters(c1: ElevationCoordinates, c2: ElevationCoordinates): number {
    const R = 6371000
    const toRad = (deg: number) => (deg * Math.PI) / 180
    const dLat = toRad(c2[1] - c1[1])
    const dLon = toRad(c2[0] - c1[0])
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(c1[1])) * Math.cos(toRad(c2[1])) * Math.sin(dLon / 2) ** 2
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Turns the `/api/plan` response into one segment per day.
 *
 * The full path is cut at the vertex nearest to each chosen lodging
 * (searching forward from the previous cut). Each day gets its geometry,
 * elevation profile, the backend distance and time, and its lodging.
 *
 * @param raw - Response body of `POST /api/plan`.
 * @returns Day segments in day order.
 */
function parseSplitResponse(raw: LodgingsRawResponse): ParsedDaySegment[] {
    const allCoords = raw.path.features[0]?.geometry.coordinates ?? []
    const lodgings = raw.lodgings ?? []
    const lengths = raw.lengths ?? []
    const times = raw.times ?? []

    const splitIndices: number[] = [0]
    let searchFrom = 0

    for (const lod of lodgings) {
        let bestIdx = searchFrom
        let minDist = Infinity

        for (let j = searchFrom; j < allCoords.length; j++) {
            const d = Math.hypot(allCoords[j][0] - lod.lon, allCoords[j][1] - lod.lat)
            if (d < minDist) {
                minDist = d
                bestIdx = j
            }
        }
        splitIndices.push(bestIdx)
        searchFrom = bestIdx
    }
    splitIndices.push(allCoords.length - 1)

    const days: ParsedDaySegment[] = []

    for (let i = 0; i < splitIndices.length - 1; i++) {
        const startIdx = splitIndices[i]
        const endIdx = splitIndices[i + 1]
        const dayCoords = allCoords.slice(startIdx, endIdx + 1)

        let cumDist = 0
        const elevationProfile: ElevationPoint[] = dayCoords.map((coord, idx) => {
            if (idx > 0) {
                cumDist += haversineMeters(dayCoords[idx - 1], coord)
            }
            return {
                distance_meters: cumDist,
                elevation_meters: coord[2] ?? 0,
            }
        })

        days.push({
            day: i + 1,
            distanceMeters: lengths[i] ?? cumDist,
            durationHours: times[i] ?? 0,
            lodging: lodgings[i] ?? null,
            elevationProfile,
            geojson: {
                type: "FeatureCollection",
                features: [
                    {
                        type: "Feature",
                        properties: { day: i + 1 },
                        geometry: {
                            type: "LineString",
                            coordinates: dayCoords,
                        },
                    },
                ],
            },
        })
    }

    return days
}

/**
 * Builds an elevation profile from route vertices.
 *
 * @param coords - Route vertices `[lon, lat, elevation]`.
 * @returns Cumulative distance and elevation for every vertex.
 */
function profileFromCoords(coords: ElevationCoordinates[]): ElevationPoint[] {
    let cumDist = 0
    return coords.map((coord, idx) => {
        if (idx > 0) cumDist += haversineMeters(coords[idx - 1], coord)
        return { distance_meters: cumDist, elevation_meters: coord[2] ?? 0 }
    })
}

/**
 * Totals of the whole split route, shown instead of the plain route totals.
 *
 * Distance, ascent/descent and time (DIN 33466 for the chosen level) come
 * from the backend; the elevation profile is taken from the response or
 * computed from the full path.
 *
 * @param raw - Response body of `POST /api/plan`.
 * @returns Summary of the whole route after the split.
 */
function parseSplitSummary(raw: LodgingsRawResponse): SplitSummary {
    const elevationProfile =
        raw.elevation_profile && raw.elevation_profile.length > 0
            ? raw.elevation_profile
            : profileFromCoords(raw.path.features[0]?.geometry.coordinates ?? [])
    const lastDistance = elevationProfile[elevationProfile.length - 1]?.distance_meters ?? 0
    return {
        totalDistanceMeters: raw.dL ?? lastDistance,
        totalDurationSeconds: (raw.approx_t ?? 0) * 3600,
        ascentMeters: raw.asc ?? 0,
        descentMeters: raw.desc ?? 0,
        elevationProfile,
    }
}

/**
 * Splits a route into days with lodgings (`POST /api/plan`).
 *
 * @param payload - Route GeoJSON, BRouter profile, number of days, `tmax`,
 * level, lodging search buffer and lodging types.
 * @param signal - Optional `AbortSignal` to cancel the request.
 * @returns Day segments, GPX of the whole split route, the full path
 * (including detours to lodgings) and the route summary.
 * @throws Error with the backend `detail` message (or a generic Polish
 * message) when the split cannot be computed.
 */
export async function splitRouteByDays(
    payload: PlanRequest,
    signal?: AbortSignal
): Promise<{ days: ParsedDaySegment[]; gpx: string; fullPath: LodgingsRawResponse["path"]; summary: SplitSummary }> {
    const response = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
    })

    if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}))
        throw new Error(
            typeof errorBody.detail === "string"
                ? errorBody.detail
                : "Nie udało się podzielić trasy na dni.",
        )
    }

    const raw: LodgingsRawResponse = await response.json()
    return {
        days: parseSplitResponse(raw),
        gpx: raw.gpx,
        fullPath: raw.path,
        summary: parseSplitSummary(raw),
    }
}

/**
 * National parks the route goes through (`POST /api/parks`).
 *
 * @param path - Route GeoJSON.
 * @param signal - Optional `AbortSignal` to cancel the request.
 * @returns Parks with id, name and website; an empty list on an HTTP error.
 */
export async function getParksOnRoute(path: RouteGeoJson, signal?: AbortSignal): Promise<ParkOnRoute[]> {
    const response = await fetch("/api/parks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
        signal,
    })
    if (!response.ok) return []
    return response.json()
}