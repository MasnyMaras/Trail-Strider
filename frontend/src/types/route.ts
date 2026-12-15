/**
 * One row of the point list in the sidebar (start, stop or end).
 */
export interface RoutePoint {
    /** Stable client-side id, used as React key and for drag & drop. */
    id: string
    /** Text shown in the input: a place name or formatted coordinates. */
    value: string
    /** Position on the map; `undefined` until the user picks a place. */
    coordinates?: Coordinates
}

/**
 * Role of the only point left after one of two points is removed:
 * `"start"` or `"end"` keeps its marker and label; `null` in every other case.
 */
export type SinglePointRole = "start" | "end" | null

/** Map position as `[longitude, latitude]` in WGS 84 degrees (GeoJSON order). */
export type Coordinates = [
    longitude: number,
    latitude: number,
]

/** Route vertex as `[longitude, latitude, elevation]`; elevation in meters. */
export type ElevationCoordinates = [
    longitude: number,
    latitude: number,
    elevation: number,
]

/** BRouter profile: `"n"` trails and paths only, `"w"` with off-trail sections. */
export type ProfileFlag = "n" | "w"

/**
 * Body of `POST /api/route`.
 */
export interface RouteRequest {
    /** Points in visiting order (manual) or with fixed start/end (automatic). */
    points: Coordinates[]
    /** `"m"` keeps the given order, `"a"` lets the backend optimize it (TSP). */
    mode: "m" | "a"
    profile_flag?: ProfileFlag
}

/** One sample of the elevation profile chart. */
export interface ElevationPoint {
    distance_meters: number
    elevation_meters: number
}

/** GeoJSON LineString of the route, with elevation in every vertex. */
export interface RouteGeometry {
    type: "LineString"
    coordinates: ElevationCoordinates[]
}

/** GeoJSON Feature wrapping the route geometry. */
export interface RouteFeature {
    type: "Feature"
    geometry: RouteGeometry
    properties: Record<string, unknown>
}

/** GeoJSON FeatureCollection with the route as its first feature. */
export interface RouteGeoJson {
    type: "FeatureCollection"
    features: RouteFeature[]
}

/**
 * Response of `POST /api/route`.
 */
export interface RouteResponse {
    /** Input points; in automatic mode in the optimized order. */
    waypoints: Coordinates[]
    /** Route geometry for the map. */
    route: RouteGeoJson
    /** Distance/elevation samples for the elevation chart. */
    elevation_profile: ElevationPoint[]
    /** Total route length in meters. */
    total_distance_meters: number
    /** Walking time estimated with DIN 33466, in seconds. */
    estimated_duration_seconds: number
    /** The route as a GPX document (XML string). */
    gpx: string
}
/** National park crossed by the route (response item of `POST /api/parks`). */
export interface ParkOnRoute {
    id: number
    name: string
    website: string | null
}
/** Lodging chosen for the end of a day (row of `app.noclegi` returned by `/api/plan`). */
export interface LodgingItem {
    name?: string
    lat: number
    lon: number
    /** Position along the route [km]. */
    route_km: number
    /** Distance from the route [m]. */
    distance_m: number
    [key: string]: unknown
}

/**
 * Body of `POST /api/plan`.
 */
export interface PlanRequest {
    /** Route to split, as returned by `/api/route`. */
    path: RouteGeoJson
    /** Profile the route was computed with; also used for detours to lodgings. */
    profile_flag?: ProfileFlag
    /** Number of days (1-10). */
    n: number
    /** Maximum walking time of one day [h]. */
    tmax: number
    /** Safety margin added to day times (default 0.15). */
    beta?: number
    /** `"b"` beginner, `"i"` intermediate, `"a"` advanced. */
    level: "b" | "i" | "a"
    /** Lodging search distance from the route [m]. */
    buffer_m?: number
    /** Lodging types (`app.noclegi.rodzaj`); `null` means all types. */
    types?: string[] | null
}

/**
 * Response of `POST /api/plan` (routing `planner.lodgings`).
 */
export interface LodgingsRawResponse {
    /** Total distance of the final route [m]. */
    dL: number
    /** Distance of each day [m]. */
    lengths: number[]
    /** Walking time of each day [h]. */
    times: number[]
    /** Walking time of the whole route for the chosen level [h]. */
    approx_t: number
    /** Target time of one day [h]. */
    target_time: number
    /** Cost of the chosen partition (lower is more even). */
    total_cost: number
    /** Total ascent [m]. */
    asc: number
    /** Total descent [m]. */
    desc: number
    elevation_profile?: ElevationPoint[]
    /** Final route, including detours to lodgings. */
    path: RouteGeoJson
    gpx: string
    lodgings: LodgingItem[]
}

/** Totals of the whole route after the day split (shown in the sidebar instead of the plain route totals). */
export interface SplitSummary {
    totalDistanceMeters: number
    totalDurationSeconds: number
    ascentMeters: number
    descentMeters: number
    elevationProfile: ElevationPoint[]
}

/** One day of the split route, ready for the sidebar and the map. */
export interface ParsedDaySegment {
    day: number
    distanceMeters: number
    durationHours: number
    lodging: LodgingItem | null
    elevationProfile: ElevationPoint[]
    geojson: RouteGeoJson
}
/** Route and marker colors of days 1-10 (repeated for more days). */
export const DAY_COLORS = [
    "#15803d", // Dzień 1 - zielony
    "#2563eb", // Dzień 2 - niebieski
    "#d97706", // Dzień 3 - pomarańczowy
    "#9333ea", // Dzień 4 - fioletowy
    "#e11d48", // Dzień 5 - czerwony
    "#0891b2", // Dzień 6 - cyjan
    "#65a30d", // Dzień 7 - limonkowy
    "#db2777", // Dzień 8 - różowy
    "#4f46e5", // Dzień 9 - indygo
    "#78350f", // Dzień 10 - brązowy
]