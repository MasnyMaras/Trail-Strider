import { useCallback, useEffect, useRef } from "react"
// import { Map, NavigationControl, setWorkerUrl, Popup, Marker } from "maplibre-gl"    // SEBKUC
import { Map, NavigationControl, setWorkerUrl, Popup, Marker, type GeoJSONSource, type FilterSpecification } from "maplibre-gl" // SEBKUC [mapa-regiony]
import "maplibre-gl/dist/maplibre-gl.css"
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { ScaleControl } from "./Scale"
import { LayerToggleControl, ICONS } from "./LayerToggle"
import { MARTIN_URL, REGIONS, type RegionId } from "./Regions" // SEBKUC [mapa-regiony]
import { DAY_COLORS, type Coordinates, type RoutePoint, type RouteGeoJson, type SinglePointRole, type ParsedDaySegment } from "@/types/route"
import type { PlaceSearchResult } from "@/api/places"
import { INFO_LAYERS, featureInfo } from "./FeatureInfo"

const LODGING_BED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 20v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8"/><path d="M5 10V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4"/><path d="M3 18h18"/></svg>`

const REGION_SOURCE_NAMES: Record<RegionId, string> = {
    malopolskie: "województwo małopolskie",
    pomorskie: "województwo pomorskie",
    maramures: "Maramureș",
}

setWorkerUrl(maplibreWorkerUrl)
/** Props of {@link MapView}. */
interface MapViewProps {
    isSidebarOpen: boolean
    regionId: RegionId // SEBKUC [mapa-regiony]
    onRegionChange: (regionId: RegionId) => void
    isRouteLoading: boolean
    singlePointRole: SinglePointRole
    isAutoMode: boolean
    automaticWaypoints?: Coordinates[]
    points: RoutePoint[]
    selectedPlace: PlaceSearchResult | null
    onAddPoint: (coords: [number, number], mode: "start" | "end" | "middle") => void
    onRemovePoint: (id: string) => void
    routeGeoJson?: RouteGeoJson
    splitDays?: ParsedDaySegment[] | null
    parkIds?: number[]   // id parków narodowych na trasie (app.parki) - ich obrys jest widoczny
}

// SEBKUC
// export function MapView({ isSidebarOpen, points, onAddPoint, onRemovePoint }: MapViewProps) {
//     const mapContainerRef = useRef<HTMLDivElement>(null)
//     const mapRef = useRef<Map | null>(null)
//     const activeMarkersRef = useRef<Marker[]>([])
//     const tempMarkerRef = useRef<Marker | null>(null)
//     const pointsRef = useRef(points)
//     useEffect(() => {
//         pointsRef.current = points
//     }, [points])

// SEBKUC
/**
 * Interactive MapLibre map with the route, its points and the region switcher.
 *
 * Responsibilities:
 * - loads the Martin style and tiles of the selected region and keeps the view
 *   inside that region,
 * - lets the user click the map (inside the active region) to set the start,
 *   end or a stop through a popup,
 * - draws numbered markers for route points (A = start, B = end; in automatic
 *   mode stops are numbered in the optimized order),
 * - shows the place selected in the search bar, the route (per-day colors
 *   after the day split), lodgings and national parks on the route.
 *
 * The map instance is created once; props that event handlers need are mirrored
 * in refs so the handlers always see current values.
 */
export function MapView({ isSidebarOpen, regionId, onRegionChange, isRouteLoading, singlePointRole, isAutoMode, automaticWaypoints, points, selectedPlace, onAddPoint, onRemovePoint, routeGeoJson, splitDays, parkIds }: MapViewProps) { // [mapa-regiony]
    const mapContainerRef = useRef<HTMLDivElement>(null)
    const mapRef = useRef<Map | null>(null)
    const regionRequestRef = useRef(0)
    const regionMoveEndRef = useRef<(() => void) | null>(null)
    const regionIdRef = useRef(regionId)
    const regionReadyRef = useRef(false)
    const selectedPlaceRef = useRef(selectedPlace)
    const singlePointRoleRef = useRef(singlePointRole)
    const activeMarkersRef = useRef<Marker[]>([])
    const lodgingMarkersRef = useRef<Marker[]>([])
    const searchMarkerRef = useRef<Marker | null>(null)
    const tempMarkerRef = useRef<Marker | null>(null)
    const pointsRef = useRef(points)
    useEffect(() => {
        pointsRef.current = points
    }, [points])
    useEffect(() => {
        regionIdRef.current = regionId
    }, [regionId])
    useEffect(() => {
        singlePointRoleRef.current = singlePointRole
    }, [singlePointRole])

    /**
     * Puts a green marker with a popup on a search result and flies to it.
     * Ignored until the active region has finished loading, and for places from
     * another region (they are shown after the region switch completes).
     */
    const focusSearchPlace = useCallback((place: PlaceSearchResult) => {
        const map = mapRef.current
        if (!map || !regionReadyRef.current || place.region_id !== regionIdRef.current) return

        searchMarkerRef.current?.remove()
        const popupContent = document.createElement("div")
        popupContent.className = "p-1"
        const name = document.createElement("p")
        name.className = "text-xs font-bold text-slate-800"
        name.textContent = place.name
        const details = document.createElement("p")
        details.className = "text-[10px] text-slate-500"
        details.textContent = `${place.category.replaceAll("_", " ")} · ${place.region}`
        popupContent.append(name, details)

        const popup = new Popup({ offset: 15, closeButton: false }).setDOMContent(popupContent)
        searchMarkerRef.current = new Marker({ color: "#15803d" })
            .setLngLat([place.longitude, place.latitude])
            .setPopup(popup)
            .addTo(map)
        searchMarkerRef.current.togglePopup()
        map.flyTo({
            center: [place.longitude, place.latitude],
            zoom: Math.max(map.getZoom(), 14),
        })
    }, [])

    useEffect(() => {
        selectedPlaceRef.current = selectedPlace
        if (!selectedPlace) {
            searchMarkerRef.current?.remove()
            searchMarkerRef.current = null
            return
        }
        if (regionReadyRef.current && selectedPlace.region_id === regionIdRef.current) {
            focusSearchPlace(selectedPlace)
        }
    }, [selectedPlace, focusSearchPlace])
// END SEBKUC

    // Creates the map once: controls, invisible region layer used for hit
    // testing, and the click handler that opens the "set as start/end/stop" popup.
    useEffect(() => {
        if (!mapContainerRef.current) return
        if (mapRef.current) return

        // SEBKUC
        // const styleUrl =
        //     import.meta.env.VITE_MAP_STYLE_URL ||
        //     "https://tiles.openfreemap.org/styles/liberty" // only for testing

        const map = new Map({
            container: mapContainerRef.current,
            // style: styleUrl, // SEBKUC
            style: `${MARTIN_URL}/style/liberty`, // SEBKUC [mapa-regiony]
            center: [19.9449, 49.6091],
            zoom: 9,
        })

        map.addControl(new NavigationControl({ visualizePitch: true }), "top-right")
        map.addControl(new LayerToggleControl({ layerId: "trails", label: "szlaki", icon: ICONS.signpost }), "top-right")
        map.addControl(new LayerToggleControl({ layerId: "wild_paths", label: "ścieżki na dziko", icon: ICONS.footprints }), "top-right")
        map.addControl(new LayerToggleControl({ layerId: "noclegi", label: "noclegi", icon: ICONS.bed }), "top-right")
        map.addControl(new LayerToggleControl({ layerId: "miejsca", label: "ciekawe miejsca", icon: ICONS.mountain }), "top-right")
        map.addControl(new ScaleControl(), "bottom-left")

        // zmiana kursora przy klikaniu na obiekt
        for (const layerId of INFO_LAYERS) {
            map.on("mouseenter", layerId, () => { map.getCanvas().style.cursor = "pointer" })
            map.on("mouseleave", layerId, () => { map.getCanvas().style.cursor = "" })
        }

        map.on("load", () => {
            map.resize()
            if (!map.getLayer("region-click-area")) {
                map.addLayer({
                    id: "region-click-area",
                    type: "fill",
                    source: "map_regions",
                    "source-layer": "map_regions",
                    paint: {
                        "fill-opacity": 0,
                    },
                })
            }
            const topRightControls = document.querySelector('.maplibregl-ctrl-top-right');
            if (topRightControls) {
                topRightControls.classList.add('mt-18', 'mr-2');
            }
        })

        map.on("click", (e) => {
            const target = e.originalEvent.target as HTMLElement
            if (target.closest(".maplibregl-marker") || target.closest(".maplibregl-popup")) {
                return
            }
            const currentPoints = pointsRef.current
            const hasStart = currentPoints.length === 1 ? singlePointRoleRef.current === "start" : Boolean(currentPoints[0]?.coordinates)
            const hasEnd = currentPoints.length >= 2 && Boolean(currentPoints[currentPoints.length - 1]?.coordinates)

            // klikanie w nocleg albo miejsce wystrwietla okno zamiast dodac pkt dfo trasy
            const infoLayers = INFO_LAYERS.filter((layerId) => map.getLayer(layerId))
            const feature = infoLayers.length > 0 ? map.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: infoLayers })[0] : undefined
            if (feature && feature.geometry.type === "Point") {
                const [featureLng, featureLat] = feature.geometry.coordinates as [number, number]
                tempMarkerRef.current?.remove()
                const content = featureInfo(feature)
                const button = document.createElement("button")
                button.className = "mt-2 w-full rounded-md bg-green-700 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-green-800 transition"
                button.textContent = !hasStart ? "Ustaw jako Start" : !hasEnd ? "Ustaw jako Cel" : "Dodaj do trasy"
                content.append(button)
                const popup = new Popup({ offset: 12, closeButton: false }).setLngLat([featureLng, featureLat]).setDOMContent(content).addTo(map)
                button.addEventListener("click", () => { onAddPoint([featureLng, featureLat], !hasStart ? "start" : !hasEnd ? "end" : "middle"); popup.remove() })
                return
            }

            const lng = e.lngLat.lng
            const lat = e.lngLat.lat
            const regionFeature = map.queryRenderedFeatures(e.point, {
                layers: ["region-click-area"],
            })[0]

            if (regionFeature?.properties?.name !== REGION_SOURCE_NAMES[regionIdRef.current]) return

            if (tempMarkerRef.current) {
                tempMarkerRef.current.remove()
            }

            const el = document.createElement("div")
            el.className = "relative flex items-center justify-center cursor-pointer"
            el.innerHTML = `
                <span class="absolute h-6 w-6 rounded-full bg-green-500/30 animate-ping"></span>
                <span class="relative h-4 w-4 rounded-full border-2 border-white bg-green-700 shadow-md"></span>
      `

            const popupNode = document.createElement("div")
            popupNode.className = "p-1 font-sans text-slate-800"

            popupNode.innerHTML = `
                <div class="mb-2">
                  <p class="text-[11px] font-bold uppercase tracking-wider text-green-700">Wybrany punkt</p>
                  <p class="text-xs font-mono text-slate-500">${lat.toFixed(5)}, ${lng.toFixed(5)}</p>
                </div>
                <div class="flex flex-col gap-1.5 pt-1 border-t border-slate-100">
                  ${
                !hasStart
                    ? `<button id="btn-start" class="w-full rounded-md bg-green-700 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-green-800 transition">Ustaw jako Start</button>`
                    : !hasEnd
                        ? `
                        <button id="btn-end" class="w-full rounded-md bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 transition">Ustaw jako Cel</button>
                      `
                        : `
                        <button id="btn-middle" class="w-full rounded-md bg-green-700 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-green-800 transition">Dodaj do trasy</button>
                        <button id="btn-end" class="w-full rounded-md bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 transition">Zmień cel na ten punkt</button>
                      `
            }
                </div>
      `

            const popup = new Popup({ offset: 12, closeButton: false })
                .setDOMContent(popupNode)
                .setLngLat([lng, lat])

            const tempMarker = new Marker({ element: el })
                .setLngLat([lng, lat])
                .setPopup(popup)
                .addTo(map)

            tempMarker.togglePopup()
            tempMarkerRef.current = tempMarker

            setTimeout(() => {
                popupNode.querySelector("#btn-start")?.addEventListener("click", () => {
                    onAddPoint([lng, lat], "start")
                    tempMarker.remove()
                })
                popupNode.querySelector("#btn-end")?.addEventListener("click", () => {
                    onAddPoint([lng, lat], "end")
                    tempMarker.remove()
                })
                popupNode.querySelector("#btn-middle")?.addEventListener("click", () => {
                    onAddPoint([lng, lat], "middle")
                    tempMarker.remove()
                })
            }, 0)
        })
        mapRef.current = map

        return () => {
            searchMarkerRef.current?.remove()
            searchMarkerRef.current = null
            map.remove()
            mapRef.current = null
        }
    }, [])

    // SEBKUC [mapa-regiony] pokazanie wybranego regionu i ograniczenie widoku do jego prostokąta
    useEffect(() => {
        const map = mapRef.current
        if (!map) return
        let active = true
        const requestId = ++regionRequestRef.current
        const url = `${MARTIN_URL}/${regionId}`
        const abortController = new AbortController()

        regionReadyRef.current = false
        map.setMaxBounds(null)
        if (regionMoveEndRef.current) {
            map.off("moveend", regionMoveEndRef.current)
            regionMoveEndRef.current = null
        }
        map.stop()
        fetch(url, { signal: abortController.signal })
            .then((res) => {
                if (!res.ok) throw new Error(`Nie udało się załadować regionu (${res.status})`)
                return res.json()
            })
            .then(({ bounds }) => {
                if (!active || requestId !== regionRequestRef.current) return
                // Swaps the vector tile source to the selected region's tiles.
                const showRegion = () => {
                    if (!active || requestId !== regionRequestRef.current) return
                    const currentStyle = map.getStyle()
                    const openMapTilesSource = currentStyle.sources.openmaptiles
                    if (!openMapTilesSource || openMapTilesSource.type !== "vector") {
                        console.error("Region: brak wektorowego źródła openmaptiles")
                        return
                    }

                    map.setStyle({
                        ...currentStyle,
                        sources: {
                            ...currentStyle.sources,
                            openmaptiles: {
                                ...openMapTilesSource,
                                url,
                            },
                        },
                    }, { diff: false })
                }
                const padding = { top: 140, bottom: 40, left: 20, right: 20 }
                // After the new style is loaded: re-adds the region hit-test layer
                // and animates the view to the region bounds.
                const moveToRegion = () => {
                    if (!active || requestId !== regionRequestRef.current) return
                    if (!map.getLayer("region-click-area")) {
                        map.addLayer({
                            id: "region-click-area",
                            type: "fill",
                            source: "map_regions",
                            "source-layer": "map_regions",
                            paint: {
                                "fill-opacity": 0,
                            },
                        })
                    }
                    map.stop()
                    map.fitBounds(bounds, { animate: true, duration: 1100, padding })
                    // Locks panning to the region, marks it ready and shows a pending
                    // search result. Stale requests (user switched again) are ignored.
                    const handleMoveEnd = () => {
                        if (requestId === regionRequestRef.current) {
                            map.setMaxBounds(map.getBounds())
                            regionReadyRef.current = true
                            const place = selectedPlaceRef.current
                            if (place?.region_id === regionId) focusSearchPlace(place)
                        }
                        regionMoveEndRef.current = null
                    }
                    regionMoveEndRef.current = handleMoveEnd
                    map.once("moveend", handleMoveEnd)
                }

                map.once("styledata", moveToRegion)
                showRegion()
            })
            .catch((err: unknown) => {
                if (err instanceof DOMException && err.name === "AbortError") return
                if (active) {
                    console.error("Region:", err)
                }
            })

        return () => {
            active = false
            if (regionMoveEndRef.current) {
                map.off("moveend", regionMoveEndRef.current)
                regionMoveEndRef.current = null
            }
            map.stop()
            abortController.abort()
        }
    }, [regionId, focusSearchPlace])
    // END SEBKUC

    // Redraws route point markers whenever points or the automatic order change.
    useEffect(() => {
        const map = mapRef.current
        if (!map) return

        // Usuwamy stare markery
        activeMarkersRef.current.forEach((m) => m.remove())
        activeMarkersRef.current = []

        points.forEach((pt, index) => {
            if (!pt.coordinates) return
            const isStart = index === 0
            const isEnd = index === points.length - 1 && points.length > 1
            const automaticIndex = isAutoMode
                ? automaticWaypoints?.findIndex(([longitude, latitude]) =>
                    Math.abs(longitude - pt.coordinates![0]) < 0.000001
                    && Math.abs(latitude - pt.coordinates![1]) < 0.000001,
                )
                : -1
            const displayIndex = automaticIndex !== undefined && automaticIndex >= 0
                ? automaticIndex
                : index

            const el = document.createElement("div")
            el.className =
                "flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow-lg cursor-pointer hover:ring-2 hover:ring-slate-900"

            if (isStart) {
                el.className += " bg-green-700"
                el.innerText = "A"
            } else if (isEnd) {
                el.className += " bg-rose-600"
                el.innerText = "B"
            } else {
                el.className += " bg-slate-800 text-[10px]"
                el.innerText = displayIndex.toString()
            }

            const popup = new Popup({ offset: 15 }).setHTML(`
                <div class="p-1">
                  <p class="font-bold text-xs text-slate-800">${isStart ? "Początek trasy" : isEnd ? "Koniec trasy" : `Przystanek ${displayIndex}`}</p>
                  <p class="text-[10px] text-slate-500 font-mono">${pt.value}</p>
                </div>
      `)

            const marker = new Marker({ element: el })
                .setLngLat(pt.coordinates)
                .setPopup(popup)
                .addTo(map)

            activeMarkersRef.current.push(marker)
        })
    }, [points, onRemovePoint, isAutoMode, automaticWaypoints])

    useEffect(() => {
        const map = mapRef.current
        if (!map) return

        const sourceId = "route-source"
        const layerId = "route-layer"
        lodgingMarkersRef.current.forEach((m) => m.remove())
        lodgingMarkersRef.current = []
        if (splitDays && splitDays.length > 0) {
            splitDays.forEach((dayData, index) => {
                if (!dayData.lodging) return

                const dayColor = DAY_COLORS[index % DAY_COLORS.length]
                const el = document.createElement("div")
                el.className = "flex h-8 w-8 items-center justify-center rounded-full border-2 border-white text-white shadow-lg cursor-pointer"
                el.style.backgroundColor = dayColor
                el.innerHTML = LODGING_BED_SVG

                const popup = new Popup({ offset: 15 }).setHTML(`
                    <div class="p-1 font-sans">
                        <p class="text-[10px] font-bold uppercase tracking-wider" style="color: ${dayColor}">
                            Nocleg po Dniu ${dayData.day}
                        </p>
                        <p class="text-xs font-bold text-slate-800">
                            ${dayData.lodging.name || "Proponowany nocleg"}
                        </p>
                        <p class="text-[10px] font-mono text-slate-500">
                            ${dayData.lodging.lat.toFixed(4)}, ${dayData.lodging.lon.toFixed(4)}
                        </p>
                    </div>
                `)

                const marker = new Marker({ element: el })
                    .setLngLat([dayData.lodging.lon, dayData.lodging.lat])
                    .setPopup(popup)
                    .addTo(map)

                lodgingMarkersRef.current.push(marker)
            })
        }
        const updateRoute = () => {
            let data: RouteGeoJson

            if (splitDays && splitDays.length > 0) {
                data = {
                    type: "FeatureCollection",
                    features: splitDays.flatMap((dayData, index) =>
                        dayData.geojson.features.map((f) => ({
                            ...f,
                            properties: {
                                ...f.properties,
                                color: DAY_COLORS[index % DAY_COLORS.length],
                            },
                        }))
                    ),
                }
            } else if (routeGeoJson) {
                data = {
                    type: "FeatureCollection",
                    features: routeGeoJson.features.map((f) => ({
                        ...f,
                        properties: {
                            ...f.properties,
                            color: "#15803d",
                        },
                    })),
                }
            } else {
                data = { type: "FeatureCollection", features: [] }
            }

            const existingSource = map.getSource(sourceId) as GeoJSONSource | undefined
            if (existingSource) {
                existingSource.setData(data)
            } else if (map.isStyleLoaded()) {
                map.addSource(sourceId, {
                    type: "geojson",
                    data,
                })
            } else {
                return
            }

            if (!map.getLayer(layerId)) {
                map.addLayer({
                    id: layerId,
                    type: "line",
                    source: sourceId,
                    layout: {
                        "line-join": "round",
                        "line-cap": "round",
                    },
                    paint: {
                        "line-color": ["coalesce", ["get", "color"], "#15803d"],
                        "line-width": 4.5,
                        "line-opacity": 0.9,
                    },
                })
            } else {
                map.setPaintProperty(layerId, "line-color", ["coalesce", ["get", "color"], "#15803d"])
            }
        }

        if (map.getSource(sourceId) || map.isStyleLoaded()) {
            updateRoute()
        }

        map.on("styledata", updateRoute)
        map.on("load", updateRoute)
        return () => {
            map.off("styledata", updateRoute)
            map.off("load", updateRoute)
        }
    }, [routeGeoJson, splitDays])

    // obrys parków narodowych na trasie
    const parkIdsKey = (parkIds ?? []).join(",")
    useEffect(() => {
        const map = mapRef.current
        if (!map) return
        const ids = parkIdsKey ? parkIdsKey.split(",").map(Number) : []
        const filter = ["in", ["id"], ["literal", ids]] as FilterSpecification
        const updateParks = () => {
            if (map.getLayer("parki") && JSON.stringify(map.getFilter("parki")) !== JSON.stringify(filter)) {
                map.setFilter("parki", filter)
            }
        }
        updateParks()
        map.on("styledata", updateParks)   // po zmianie regionu styl wczytuje się od nowa
        return () => { map.off("styledata", updateParks) }
    }, [parkIdsKey])

    useEffect(() => {
        const rightControls = document.querySelectorAll('.maplibregl-ctrl-top-right');

        const updateTransform = () => {
            rightControls.forEach((ctrl) => {
                const element = ctrl as HTMLElement;
                element.style.transition = 'transform 0.3s ease-in-out';

                if (isSidebarOpen) {
                    if (window.innerWidth >= 1024) {
                        element.style.transform = 'translateX(-500px)';
                    } else if (window.innerWidth >= 768) {
                        element.style.transform = 'translateX(-340px)';
                    } else {
                        // Na telefonie sidebar zajmuje prawie cały ekran, więc kontrolki zostają pod nim
                        element.style.transform = 'translateX(0)';
                    }
                } else {
                    element.style.transform = 'translateX(0)';
                }
            });
        };

        updateTransform();
        window.addEventListener('resize', updateTransform);

        return () => window.removeEventListener('resize', updateTransform);
    }, [isSidebarOpen])

    return (
        <div className="absolute inset-0 h-full w-full">
            <div
                ref={mapContainerRef}
                className={`h-full w-full transition-opacity duration-300 ${isRouteLoading ? "opacity-75" : "opacity-100"}`}
            />
            {isRouteLoading && (
                <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-white/95 px-4 py-2 text-xs font-semibold text-slate-700 shadow-lg backdrop-blur-sm">
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-green-700 border-t-transparent" />
                    Wyznaczanie trasy...
                </div>
            )}
            <div
                className={`region-switcher absolute left-3 top-20 z-10 w-max max-w-[calc(100vw-1.5rem)] rounded-xl border border-white/70 bg-white/90 p-1 shadow-xl shadow-slate-900/10 backdrop-blur-xl transition-transform duration-300 ease-out sm:left-5 sm:top-20 sm:w-auto sm:min-w-0 sm:max-w-none sm:rounded-2xl sm:p-1.5 ${isSidebarOpen ? "lg:-translate-x-[500px] md:-translate-x-[340px] -translate-x-[260px]" : ""}`}
                aria-label="Wybór regionu"
            >
                <div className="hidden items-center gap-1 sm:flex">
                    {REGIONS.map((region) => {
                        const isActive = region.id === regionId

                        return (
                            <button
                                key={region.id}
                                type="button"
                                aria-pressed={isActive}
                                onClick={() => onRegionChange(region.id)}
                                className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-all duration-300 sm:flex-none sm:rounded-xl sm:px-3 sm:py-2 sm:text-xs ${
                                    isActive
                                        ? "bg-green-700 text-white shadow-md shadow-green-900/20"
                                        : "text-slate-600 hover:bg-green-50 hover:text-green-800"
                                }`}
                            >
                                {region.name}
                            </button>
                        )
                    })}
                </div>
                <label className="flex w-max items-center gap-1.5 whitespace-nowrap px-1.5 py-0.5 sm:hidden">
                    <span className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">Region</span>
                    <select
                        value={regionId}
                        onChange={(event) => onRegionChange(event.target.value as RegionId)}
                        className="w-auto bg-transparent py-0.5 text-xs font-semibold text-slate-800 outline-none"
                        aria-label="Wybierz region mapy"
                    >
                        {REGIONS.map((region) => (
                            <option key={region.id} value={region.id}>{region.name}</option>
                        ))}
                    </select>
                </label>
            </div>
        </div>
    )
}

export default MapView