//import { Button } from "@/components/ui/button"
import Header from "@/components/ui/header"
import MapView from "@/components/map/MapView"
import Footer from "@/components/ui/footer"
import Sidebar from "@/components/ui/sidebar"
import TrailPreferences, { type TrailPreferencesValue } from "@/components/ui/trail_preferences"
import SaveRoute from "@/components/ui/save_route"
import NotFound from "@/components/ui/not_found"
import SearchBar from "@/components/ui/search_bar"
import ElevationProfile from "@/components/ui/elevation_profile.tsx";
import type { RegionId } from "@/components/map/Regions"
import { searchPlaces, type PlaceSearchResult } from "@/api/places"
import { calculateRoute, splitRouteByDays, getParksOnRoute } from "@/api/routes"
import { useEffect, useState, useCallback, useRef } from "react";
import type { RoutePoint, RouteResponse, SinglePointRole, ParsedDaySegment, ParkOnRoute, RouteGeoJson, SplitSummary } from "@/types/route"

export type RoutePreferences = TrailPreferencesValue;
export interface DayStat {
    distance?: number;
    time?: string;
}
interface CachedSegment {
    coords: [number, number, number][];
    elevation: { distance_meters: number; elevation_meters: number }[];
    distance: number;
    duration: number;
}

const getSegmentKey = (p1: [number, number], p2: [number, number]) =>
    `${p1[0]},${p1[1]}->${p2[0]},${p2[1]}`;

function splitResponseIntoSegments(
    subPoints: [number, number][],
    response: RouteResponse
): CachedSegment[] {
    const allCoords = response.route.features[0].geometry.coordinates;
    const allElev = response.elevation_profile || [];
    const totalDist = response.total_distance_meters || 0;
    const totalDur = response.estimated_duration_seconds || 0;

    if (subPoints.length === 2) {
        return [{
            coords: allCoords,
            elevation: allElev,
            distance: totalDist,
            duration: totalDur,
        }];
    }

    const splitIndices: number[] = [0];
    let searchFrom = 0;

    for (let i = 1; i < subPoints.length - 1; i++) {
        const [lon, lat] = subPoints[i];
        let bestIdx = searchFrom;
        let minDist = Infinity;

        for (let j = searchFrom; j < allCoords.length; j++) {
            const d = Math.hypot(allCoords[j][0] - lon, allCoords[j][1] - lat);
            if (d < minDist) {
                minDist = d;
                bestIdx = j;
            }
        }
        splitIndices.push(bestIdx);
        searchFrom = bestIdx;
    }
    splitIndices.push(allCoords.length - 1);

    const segments: CachedSegment[] = [];
    for (let i = 0; i < splitIndices.length - 1; i++) {
        const startIdx = splitIndices[i];
        const endIdx = splitIndices[i + 1];

        const segCoords = allCoords.slice(startIdx, endIdx + 1);
        const startDist = allElev[startIdx]?.distance_meters ?? 0;
        const endDist = allElev[endIdx]?.distance_meters ?? totalDist;
        const segDist = Math.max(0, endDist - startDist);

        const segElev = allElev.slice(startIdx, endIdx + 1).map((p) => ({
            distance_meters: p.distance_meters - startDist,
            elevation_meters: p.elevation_meters,
        }));

        const segDur = totalDist > 0 ? totalDur * (segDist / totalDist) : 0;

        segments.push({
            coords: segCoords,
            elevation: segElev,
            distance: segDist,
            duration: segDur,
        });
    }

    return segments;
}
const DIFFICULTY_TO_LEVEL: Record<number, "b" | "i" | "a"> = {
    1: "b",
    2: "i",
    3: "a",
};
const LEVEL_TIME_LIMITS: Record<"b" | "i" | "a", { label: string; tmin: number; tmax: number }> = {
    b: { label: "początkujący", tmin: 4, tmax: 6 },
    i: { label: "średni", tmin: 5, tmax: 8 },
    a: { label: "zaawansowany", tmin: 7, tmax: 15 },
};

const BACKEND_MAX_TMAX = 24;
const ACCOMMODATION_ID_TO_TYPES: Record<number, string[]> = {
    1: ["hotel", "kwatera", "hostel"],
    2: ["schronisko", "chatka"],
    3: ["pole_namiotowe", "miejsce_biwakowe"],
    4: ["zanocuj_w_lesie", "dziko"],
};
function escapeXml(value: string): string {
    return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;");
}
function buildTrackXml(name: string, coords: [number, number, number][]): string {
    const trkpts = coords
        .map(
            ([lon, lat, ele]) =>
                `      <trkpt lat="${lat}" lon="${lon}">${
                    Number.isFinite(ele) ? `<ele>${ele}</ele>` : ""
                }</trkpt>`
        )
        .join("\n");

    return `  <trk>\n    <name>${escapeXml(name)}</name>\n    <trkseg>\n${trkpts}\n    </trkseg>\n  </trk>`;
}
function createGpxFromDays(days: ParsedDaySegment[]): string {
    const tracks = days
        .map((dayData) => {
            const coords = dayData.geojson.features[0]?.geometry.coordinates ?? [];
            return buildTrackXml(`Dzień ${dayData.day}`, coords);
        })
        .join("\n");

    const waypoints = days
        .filter((d) => d.lodging !== null)
        .map((d) => {
            const lod = d.lodging!;
            const name = escapeXml(lod.name || `Nocleg ${d.day}`);
            return `  <wpt lat="${lod.lat}" lon="${lod.lon}">\n    <name>${name}</name>\n  </wpt>`;
        })
        .join("\n");

    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Trail-Strider" xmlns="http://www.topografix.com/GPX/1/1">\n${waypoints}${waypoints ? "\n" : ""}${tracks}\n</gpx>`;
}
function createGpxFromRoute(route: RouteResponse["route"]): string {
    const coords = route.features[0]?.geometry.coordinates ?? [];
    const track = buildTrackXml("Trasa", coords);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Trail-Strider" xmlns="http://www.topografix.com/GPX/1/1">\n${track}\n</gpx>`;
}
export function App() {
    const [isSidebarOpen, setIsSidebarOpen] = useState(false)
    const [isAutoMode, setIsAutoMode] = useState(false)
    const [isPreferencesOpen, setIsPreferencesOpen] = useState(false)
    const [routePreferences, setRoutePreferences] = useState<RoutePreferences | null>(null)
    const [routeStats, setRouteStats] = useState<DayStat[] | null>(null)
    const [splitDays, setSplitDays] = useState<ParsedDaySegment[] | null>(null)
    const [splitGpx, setSplitGpx] = useState<string | null>(null)
    const [splitSummary, setSplitSummary] = useState<SplitSummary | null>(null)
    const [splitPath, setSplitPath] = useState<RouteGeoJson | null>(null)
    const [isSaveRouteOpen, setIsSaveRouteOpen] = useState(false)
    const [routeResponse, setRouteResponse] = useState<RouteResponse | null>(null)
    const [routeError, setRouteError] = useState<string | null>(null)
    const [routeWarning, setRouteWarning] = useState<string | null>(null)
    const [parksResult, setParksResult] = useState<{ path: RouteGeoJson; parks: ParkOnRoute[] } | null>(null)
    const [isRouteLoading, setIsRouteLoading] = useState(false)
    const [regionId, setRegionId] = useState<RegionId>("malopolskie")
    const [selectedPlace, setSelectedPlace] = useState<PlaceSearchResult | null>(null)
    const [singlePointRole, setSinglePointRole] = useState<SinglePointRole>(null)
    const routeRequestRef = useRef<AbortController | null>(null)
    const segmentCacheRef = useRef(new Map<string, CachedSegment>())

    const clearSplit = () => {
        setSplitDays(null)
        setSplitGpx(null)
        setSplitSummary(null)
        setSplitPath(null)
    }

    const parksPath = splitPath ?? routeResponse?.route
    const routeParks = parksPath && parksResult?.path === parksPath ? parksResult.parks : []
    useEffect(() => {
        if (!parksPath) return
        const abortController = new AbortController()
        getParksOnRoute(parksPath, abortController.signal)
            .then((parks) => setParksResult({ path: parksPath, parks }))
            .catch(() => { if (!abortController.signal.aborted) setParksResult({ path: parksPath, parks: [] }) })
        return () => abortController.abort()
    }, [parksPath])

    const [points, setPoints] = useState<RoutePoint[]>([
        { id: "start-initial", value: "" },
        { id: "end-initial", value: "" },
    ])

    /**
     * Adds a point clicked on the map to the route.
     *
     * The point gets its coordinates formatted as "lat, lon" as its label.
     * `"start"` and `"end"` fill the first/last tile when it is still empty,
     * otherwise they insert a new tile before/after the list. `"middle"`
     * inserts a stop just before the end point.
     *
     * @param coords - Clicked position as `[lon, lat]`.
     * @param mode - Where to put the point: start, end or a stop in between.
     */
    const handleAddPoint = (coords: [number, number], mode: "start" | "end" | "middle") => {
        const defaultName = `${coords[1].toFixed(4)}, ${coords[0].toFixed(4)}`
        const newPoint: RoutePoint = {
            id: `point-${Date.now()}`,
            value: defaultName,
            coordinates: coords,
        }
        setSinglePointRole(null)

        setPoints((prev) => {
            const copy = [...prev]

            if (mode === "start") {
                if (copy.length > 0 && !copy[0].coordinates) {
                    copy[0] = { ...copy[0], value: defaultName, coordinates: coords }
                    return copy
                }
                return [newPoint, ...copy]
            }

            if (mode === "end") {
                const lastIdx = copy.length - 1
                if (lastIdx >= 0 && !copy[lastIdx].coordinates) {
                    copy[lastIdx] = { ...copy[lastIdx], value: defaultName, coordinates: coords }
                    return copy
                }
                return [...copy, newPoint]
            }

            const insertIdx = Math.max(1, copy.length - 1)
            copy.splice(insertIdx, 0, newPoint)
            return copy
        })
    }
    /**
     * Removes a point from the route while keeping the start/end tiles usable.
     *
     * - From two filled points, removing one leaves a single point and stores
     *   whether it is the start or the end in `singlePointRole`.
     * - With only two tiles, the tile is cleared instead of being deleted.
     * - Removing the last point resets the list to an empty start and end.
     *
     * @param id - {@link RoutePoint.id} of the point to remove.
     */
    const handleRemovePoint = (id: string) => {
        setPoints((prev) => {
            const removedIndex = prev.findIndex((point) => point.id === id)
            const nextPoints = prev.filter((point) => point.id !== id)
            const hadTwoCoordinates = prev.length === 2 && prev.every((point) => point.coordinates)

            if (hadTwoCoordinates && nextPoints.length === 1) {
                setSinglePointRole(removedIndex === 0 ? "end" : "start")
                return nextPoints
            }

            setSinglePointRole(null)

            // Usunięto ostatni punkt: wracamy do pustego startu i końca
            if (nextPoints.length === 0) {
                return [
                    { id: "start-initial", value: "" },
                    { id: "end-initial", value: "" },
                ]
            }
            // Przy dwóch polach nie usuwamy kafelka, tylko go czyścimy, żeby zostały pola start i koniec
            if (prev.length === 2) {
                return prev.map((point) => (point.id === id ? { id: point.id, value: "" } : point))
            }

            return nextPoints
        })
    }

    /**
     * Switches the map to another region and resets the whole plan.
     *
     * Points, route, statistics, day split, warnings, the selected search
     * result and the route segment cache are cleared, because a route cannot
     * cross regions. Does nothing when the region is already active.
     *
     * @param nextRegionId - Region selected in the region switcher or implied
     * by a search result.
     */
    const handleRegionChange = (nextRegionId: RegionId) => {
        if (nextRegionId === regionId) return

        setRegionId(nextRegionId)
        setSelectedPlace(null)
        setSinglePointRole(null)
        setPoints([
            { id: "start-initial", value: "" },
            { id: "end-initial", value: "" },
        ])
        setRouteResponse(null)
        setRouteError(null)
        setRouteStats(null)
        clearSplit()
        setRouteWarning(null)
        segmentCacheRef.current.clear()
    }

    /**
     * Shows a place picked in the search bar on the map.
     *
     * When the place lies in another region, the region is switched first
     * (which resets the current plan). The map then flies to the place.
     *
     * @param place - Search result chosen by the user.
     */
    const handlePlaceSelect = (place: PlaceSearchResult) => {
        if (place.region_id !== regionId) handleRegionChange(place.region_id)
        setSelectedPlace(place)
    }

    /**
     * Updates the text typed into a sidebar tile.
     *
     * Editing the text detaches the point from its old position, so its
     * coordinates are cleared until a place is chosen again (Enter).
     *
     * @param id - {@link RoutePoint.id} of the edited tile.
     * @param newValue - New text of the input.
     */
    const handleUpdatePointValue = (id: string, newValue: string) => {
        setPoints((prev) =>
            prev.map((p) =>
                p.id === id
                    ? {
                        ...p,
                        value: newValue,
                        coordinates: undefined,
                    }
                    : p
            )
        )
    }
    /**
     * Resolves a name typed into a sidebar tile (Enter) to a map position.
     *
     * Calls the place search and takes the first result from the current
     * region. Shows an error message in the sidebar when nothing is found or
     * the request fails. Queries shorter than 2 characters are ignored.
     *
     * @param id - {@link RoutePoint.id} of the tile.
     * @param value - Text typed by the user.
     */
    const handleSubmitPointValue = async (id: string, value: string) => {
        const query = value.trim()
        if (query.length < 2) return

        try {
            const places = await searchPlaces(query)
            const place = places.find((candidate) => candidate.region_id === regionId)
            if (!place) {
                setRouteError(`Nie znaleziono miejsca „${query}” w wybranym regionie.`)
                return
            }
            setRouteError(null)
            setSinglePointRole(null)
            setPoints((prev) =>
                prev.map((point) =>
                    point.id === id
                        ? { ...point, value: place.name, coordinates: [place.longitude, place.latitude] }
                        : point
                )
            )
        } catch (error) {
            setRouteError(error instanceof Error ? error.message : "Nie udało się wyszukać miejsca.")
        }
    }

    /**
     * Inserts an empty stop tile into the point list.
     *
     * @param insertIndex - Position in the list where the new tile goes.
     */
    const handleAddStop = (insertIndex: number) => {
        const newPoint: RoutePoint = {
            id: `point-${Date.now()}`,
            value: "",
        }
        setPoints((prev) => {
            const copy = [...prev]
            copy.splice(insertIndex, 0, newPoint)
            return copy
        })
    }

    const handlePreferencesSubmit = async (preferencesData: RoutePreferences) => {
        if (!routeResponse?.route) {
            setRouteError("Najpierw wyznacz trasę.");
            setIsPreferencesOpen(false);
            return;
        }
        setRoutePreferences(preferencesData);
        setIsPreferencesOpen(false);
        setRouteStats(null);
        setIsRouteLoading(true);
        setRouteError(null);
        setRouteWarning(null);

        const level = DIFFICULTY_TO_LEVEL[preferencesData.difficulty] ?? "i";
        const limits = LEVEL_TIME_LIMITS[level];
        const totalHours = (routeResponse.estimated_duration_seconds ?? 0) / 3600;
        const avgDayHours = totalHours / preferencesData.days;

        const mappedTypes =
            preferencesData.accommodation.length === 4
                ? null
                : preferencesData.accommodation.flatMap(
                    (id) => ACCOMMODATION_ID_TO_TYPES[id] ?? []
                );

        const profileFlag = preferencesData.offTrail ? "w" as const : "n" as const;
        const orderedPoints = routeResponse.waypoints;

        const basePayload = {
            path: routeResponse.route,
            points: orderedPoints,
            profile_flag: profileFlag,
            n: preferencesData.days,
            beta: 0.15,
            level,
            buffer_m: 5000,
            types: mappedTypes,
        };

        try {
            let result;
            const relaxedTmax = Math.min(
                BACKEND_MAX_TMAX,
                Math.max(limits.tmax * 1.6, Math.ceil(avgDayHours * 2.5), 16),
            );

            if (avgDayHours * 1.15 <= limits.tmax) {
                try {
                    result = await splitRouteByDays({ ...basePayload, tmax: limits.tmax });
                } catch {
                    result = await splitRouteByDays({ ...basePayload, tmax: relaxedTmax });
                }
            } else {
                result = await splitRouteByDays({ ...basePayload, tmax: relaxedTmax });
            }

            setSplitDays(result.days);
            setSplitGpx(result.gpx);
            setSplitSummary(result.summary);
            setSplitPath(result.fullPath);

            const dayTimes = result.days.map((d) => d.durationHours);
            const maxDay = Math.max(...dayTimes);
            const minDay = Math.min(...dayTimes);

            if (maxDay > limits.tmax && minDay < limits.tmin) {
                setRouteWarning(
                    `Część dni wykracza poza zalecany czas dla poziomu ${limits.label} (${limits.tmin}–${limits.tmax} h/dzień).`
                );
            } else if (maxDay > limits.tmax) {
                setRouteWarning(
                    `Trasa jest zbyt długa dla poziomu ${limits.label}. Zalecamy ${limits.tmin}–${limits.tmax} h/dzień. Aby lepiej dopasować trasę do swojego poziomu, skróć trasę lub zwiększ liczbę dni.`
                );
            } else if (minDay < limits.tmin) {
                setRouteWarning(
                    `Trasa jest zbyt krótka dla poziomu ${limits.label}. Zalecane ${limits.tmin}–${limits.tmax} h/dzień. Aby lepiej dopasować trasę do swojego poziomu, wydłuż trasę lub zmniejsz liczbę dni.`
                );
            }
        } catch (error) {
            clearSplit();
            setRouteError(
                error instanceof Error
                    ? error.message
                    : "Nie udało się podzielić trasy na dni."
            );
        } finally {
            setIsRouteLoading(false);
        }
    };

    const handleSaveGpx = (selectedDayIndices: number[], baseFileName = "trasa") => {
        const safeBaseName =
            baseFileName
                .trim()
                .replace(/\.gpx$/i, "")
                .replace(/[<>:"/\\|?*]+/g, "_") || "trasa";

        let gpxContent: string | undefined;
        let fileName = "trasa.gpx";

        if (splitDays && splitDays.length > 0 && selectedDayIndices.length > 0) {
            const sortedIndices = [...selectedDayIndices].sort((a, b) => a - b);
            const selectedSegments = sortedIndices
                .map((idx) => splitDays[idx])
                .filter((seg): seg is ParsedDaySegment => seg !== undefined);

            if (selectedSegments.length === splitDays.length && splitGpx) {
                gpxContent = splitGpx;
                fileName = `${safeBaseName}.gpx`;
            } else if (selectedSegments.length > 0) {
                gpxContent = createGpxFromDays(selectedSegments);
                fileName =
                    selectedSegments.length === 1
                        ? `${safeBaseName}_dzien_${selectedSegments[0].day}.gpx`
                        : `${safeBaseName}_dni_${selectedSegments.map((d) => d.day).join("_")}.gpx`;
            }
        } else if (routeResponse) {
            gpxContent = routeResponse.gpx || createGpxFromRoute(routeResponse.route);
            fileName = `${safeBaseName}.gpx`;
        }

        if (!gpxContent) {
            alert("Najpierw wyznacz trasę.");
            return;
        }

        const blob = new Blob([gpxContent], { type: "application/gpx+xml" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleCalculateRoute = useCallback(async () => {
        const coordinates = points
            .map((point) => point.coordinates)
            .filter((coordinate): coordinate is [number, number] => coordinate !== undefined)

        if (coordinates.length < 2) {
            setRouteError("Wybierz co najmniej dwa punkty trasy.")
            setRouteResponse(null)
            return
        }
        if (routeRequestRef.current) {
            routeRequestRef.current.abort()
        }
        const abortController = new AbortController()
        routeRequestRef.current = abortController

        setIsRouteLoading(true)
        setRouteError(null)

        try {
            if (isAutoMode || coordinates.length === 2) {
                const response = await calculateRoute({
                    points: coordinates,
                    mode: isAutoMode ? "a" : "m",
                }, abortController.signal)

                if (!abortController.signal.aborted) {
                    setRouteResponse(response)
                }
                return
            }
            if (coordinates.length === 3) {
                const response = await calculateRoute({
                    points: coordinates,
                    mode: "m",
                }, abortController.signal)

                if (!abortController.signal.aborted) {
                    setRouteResponse(response)
                }
                return


            }

            const numSegments = coordinates.length - 1
            const missingIndices: number[] = []

            for (let i = 0; i < numSegments; i++) {
                const key = getSegmentKey(coordinates[i], coordinates[i + 1])
                if (!segmentCacheRef.current.has(key)) {
                    missingIndices.push(i)
                }
            }

            const missingChains: [number, number][][] = []
            if (missingIndices.length > 0) {
                let currentChain: [number, number][] = [
                    coordinates[missingIndices[0]],
                    coordinates[missingIndices[0] + 1],
                ]

                for (let k = 1; k < missingIndices.length; k++) {
                    const prevSegIdx = missingIndices[k - 1]
                    const currSegIdx = missingIndices[k]

                    if (currSegIdx === prevSegIdx + 1) {
                        currentChain.push(coordinates[currSegIdx + 1])
                    } else {
                        missingChains.push(currentChain)
                        currentChain = [coordinates[currSegIdx], coordinates[currSegIdx + 1]]
                    }
                }
                missingChains.push(currentChain)
            }

            await Promise.all(
                missingChains.map(async (chainPoints) => {
                    const res = await calculateRoute({
                        points: chainPoints,
                        mode: "m",
                    }, abortController.signal)

                    const extractedSegments = splitResponseIntoSegments(chainPoints, res)
                    for (let i = 0; i < chainPoints.length - 1; i++) {
                        const key = getSegmentKey(chainPoints[i], chainPoints[i + 1])
                        segmentCacheRef.current.set(key, extractedSegments[i])
                    }
                })
            )

            if (abortController.signal.aborted) return

            const mergedCoords: [number, number, number][] = []
            const mergedElevation: { distance_meters: number; elevation_meters: number }[] = []
            let totalDistance = 0
            let totalDuration = 0

            for (let i = 0; i < numSegments; i++) {
                const key = getSegmentKey(coordinates[i], coordinates[i + 1])
                const seg = segmentCacheRef.current.get(key)!

                mergedCoords.push(...(i === 0 ? seg.coords : seg.coords.slice(1)))

                const elevToAdd = (i === 0 ? seg.elevation : seg.elevation.slice(1)).map((p) => ({
                    distance_meters: p.distance_meters + totalDistance,
                    elevation_meters: p.elevation_meters,
                }))
                mergedElevation.push(...elevToAdd)

                totalDistance += seg.distance
                totalDuration += seg.duration
            }

            const combinedResponse: RouteResponse = {
                waypoints: coordinates,
                total_distance_meters: totalDistance,
                estimated_duration_seconds: totalDuration,
                gpx: "",
                route: {
                    type: "FeatureCollection",
                    features: [{
                        type: "Feature",
                        properties: { "track-length": String(Math.round(totalDistance)) },
                        geometry: {
                            type: "LineString",
                            coordinates: mergedCoords,
                        },
                    }],
                },
                elevation_profile: mergedElevation,
            }

            setRouteResponse(combinedResponse)
        } catch (error) {
            if (abortController.signal.aborted) return
            setRouteError(
                error instanceof Error
                    ? error.message
                    : "Nie udało się wyznaczyć trasy.",
            )
        } finally {
            if (routeRequestRef.current === abortController) {
                setIsRouteLoading(false)
                routeRequestRef.current = null
            }
        }
    },[points, isAutoMode])

    useEffect(() => {
        const validCoords = points.filter(p => p.coordinates !== undefined);

        const timeoutId = setTimeout(() => {
            setSplitDays(null);
            setSplitGpx(null);
            setSplitSummary(null);
            setSplitPath(null);
            setRouteWarning(null);
            setRoutePreferences(null);
            if (validCoords.length >= 2) {
                void handleCalculateRoute();
            } else {
                setRouteResponse(null)
            }
        }, 400);

        return () => clearTimeout(timeoutId);
    }, [points, isAutoMode, handleCalculateRoute]);

    const [currentPath, setCurrentPath] = useState(
        () => window.location.pathname.replace(/\/+$/, "") || "/"
    );
    useEffect(() => {
        const handleLocationChange = () => {
            setCurrentPath(
                window.location.pathname.replace(/\/+$/, "") || "/"
            );
        };
        window.addEventListener("popstate", handleLocationChange);

        return () => {
            window.removeEventListener("popstate", handleLocationChange);
        };
    }, []);

    const isNotFoundView = currentPath !== "/";
    const handleGoHome = () => {
        window.history.pushState({}, "", "/");
        setCurrentPath("/");
    };

    return (
        <div className="flex min-h-screen flex-col overflow-hidden bg-slate-50">
            <Header />
            <main className="relative flex-1 w-full h-full">
                {/*Developer mode for debugging single component*/}
                {currentPath === "/dev" ? (
                    <div className="flex h-full w-full items-center justify-center p-8 bg-slate-100">
                        <div className="w-full max-w-2xl">
                            <h2 className="mb-4 text-xl font-bold text-slate-800">Podgląd Developerski</h2>
                            {/*Debug any component */}
                            <ElevationProfile data={routeResponse?.elevation_profile} />
                        </div>
                    </div>
                    //================================
                ) : isNotFoundView ? (
                    <NotFound onGoHome={handleGoHome} />
                ) : (
                    <>
                        <SearchBar
                            isSidebarOpen={isSidebarOpen}
                            onSelectPlace={handlePlaceSelect}
                        />
                        <MapView
                            isSidebarOpen={isSidebarOpen}
                            regionId={regionId}
                            onRegionChange={handleRegionChange}
                            selectedPlace={selectedPlace}
                            isRouteLoading={isRouteLoading}
                            singlePointRole={singlePointRole}
                            isAutoMode={isAutoMode}
                            automaticWaypoints={routeResponse?.waypoints}
                            points={points}
                            onAddPoint={handleAddPoint}
                            onRemovePoint={handleRemovePoint}
                            routeGeoJson={routeResponse?.route}
                            splitDays={splitDays}
                            parkIds={routeParks.map((park) => park.id)}
                        />
                        <Sidebar
                            isOpen={isSidebarOpen}
                            onToggle={() => setIsSidebarOpen(!isSidebarOpen)}
                            points={points}
                            onAddStop={handleAddStop}
                            onRemoveStop={handleRemovePoint}
                            onUpdatePointValue={handleUpdatePointValue}
                            onSubmitPointValue={handleSubmitPointValue}
                            onReorderPoints={setPoints}
                            singlePointRole={singlePointRole}
                            isAutoMode={isAutoMode}
                            onAutoModeToggle={setIsAutoMode}
                            onOpenPreferences={() => setIsPreferencesOpen(true)}
                            onOpenSaveRoute={() => setIsSaveRouteOpen(true)}
                            routePreferences={routePreferences}
                            routeStats={routeStats}
                            onCalculateRoute={handleCalculateRoute}
                            isRouteLoading={isRouteLoading}
                            routeError={routeError}
                            elevationProfile={splitSummary?.elevationProfile ?? routeResponse?.elevation_profile}
                            totalDistanceMeters={splitSummary?.totalDistanceMeters ?? routeResponse?.total_distance_meters}
                            totalDurationSeconds={splitSummary?.totalDurationSeconds ?? routeResponse?.estimated_duration_seconds}
                            splitDays={splitDays}
                            routeWarning={routeWarning}
                            parks={routeParks}
                        />
                        <TrailPreferences
                            key={isPreferencesOpen ? "preferences-open" : "preferences-closed"}
                            initialPreferences={routePreferences}
                            isOpen={isPreferencesOpen}
                            onClose={() => setIsPreferencesOpen(false)}
                            onSubmit={handlePreferencesSubmit}/>
                        <SaveRoute
                            key={String(isSaveRouteOpen)}
                            isOpen={isSaveRouteOpen}
                            onClose={() => setIsSaveRouteOpen(false)}
                            daysCount={splitDays?.length || 0}
                            onSave={handleSaveGpx}/>
                    </>
                )}
                <Footer />
            </main>
        </div>
    )
}

export default App