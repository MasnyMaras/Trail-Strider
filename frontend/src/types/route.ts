export interface RoutePoint {
    id: string
    value: string
    coordinates?: Coordinates
}

export type SinglePointRole = "start" | "end" | null

export type Coordinates = [
    longitude: number,
    latitude: number,
]

export type ElevationCoordinates = [
    longitude: number,
    latitude: number,
    elevation: number,
]

export type ProfileFlag = "n" | "w"

export interface RouteRequest {
    points: Coordinates[]
    mode: "m" | "a"
    profile_flag?: ProfileFlag
}

export interface ElevationPoint {
    distance_meters: number
    elevation_meters: number
}

export interface RouteGeometry {
    type: "LineString"
    coordinates: ElevationCoordinates[]
}

export interface RouteFeature {
    type: "Feature"
    geometry: RouteGeometry
    properties: Record<string, unknown>
}

export interface RouteGeoJson {
    type: "FeatureCollection"
    features: RouteFeature[]
}

export interface RouteResponse {
    waypoints: Coordinates[]
    route: RouteGeoJson
    elevation_profile: ElevationPoint[]
    total_distance_meters: number
    estimated_duration_seconds: number
    gpx: string
}
// park narodowy na trasie
export interface ParkOnRoute {
    id: number
    name: string
    website: string | null
}
export interface LodgingItem {
    name?: string
    lat: number
    lon: number
    route_km: number
    distance_m: number
    [key: string]: unknown
}

export interface PlanRequest {
    path: RouteGeoJson
    points?: Coordinates[]
    profile_flag?: ProfileFlag
    n: number
    tmax: number
    beta?: number
    level: "b" | "i" | "a"
    buffer_m?: number
    types?: string[] | null
}

export interface LodgingsRawResponse {
    dL: number
    lengths: number[]
    times: number[]
    approx_t: number
    target_time: number
    total_cost: number
    asc: number
    desc: number
    elevation_profile?: ElevationPoint[]
    path: RouteGeoJson
    gpx: string
    lodgings: LodgingItem[]
}

export interface SplitSummary {
    totalDistanceMeters: number
    totalDurationSeconds: number
    ascentMeters: number
    descentMeters: number
    elevationProfile: ElevationPoint[]
}

export interface ParsedDaySegment {
    day: number
    distanceMeters: number
    durationHours: number
    lodging: LodgingItem | null
    elevationProfile: ElevationPoint[]
    geojson: RouteGeoJson
}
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