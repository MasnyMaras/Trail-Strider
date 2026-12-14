/**
 * A single place returned by `GET /api/places/search`.
 */
export interface PlaceSearchResult {
    /** Row id in `app.search_places` (sent as a string). */
    id: string;
    name: string;
    /** Polish category label, e.g. "Miejscowość", "Turystyka", "szlak". */
    category: string;
    /** Human-readable region name, e.g. "województwo małopolskie". */
    region: string;
    /** Region key used to switch the map to the matching region. */
    region_id: "malopolskie" | "pomorskie" | "maramures";
    /** WGS 84 longitude in degrees. */
    longitude: number;
    /** WGS 84 latitude in degrees. */
    latitude: number;
}

/**
 * Runtime type guard for one search result coming from the backend.
 *
 * @param value - Any value parsed from the JSON response.
 * @returns `true` when all fields exist with the expected types, `region_id`
 * is one of the three supported regions and coordinates are finite numbers.
 */
function isPlaceSearchResult(value: unknown): value is PlaceSearchResult {
    if (!value || typeof value !== "object") return false;
    const place = value as Record<string, unknown>;
    return (
        typeof place.id === "string" &&
        typeof place.name === "string" &&
        typeof place.category === "string" &&
        typeof place.region === "string" &&
        (place.region_id === "malopolskie" ||
            place.region_id === "pomorskie" ||
            place.region_id === "maramures") &&
        typeof place.longitude === "number" &&
        Number.isFinite(place.longitude) &&
        typeof place.latitude === "number" &&
        Number.isFinite(place.latitude)
    );
}

/**
 * Searches places by name (autocomplete in the search bar).
 *
 * @param query - Text typed by the user; it is URL-encoded before sending.
 * The backend requires at least 2 characters.
 * @param signal - Optional `AbortSignal` used to cancel an outdated request
 * when the user keeps typing.
 * @returns Up to 12 places, best matches first.
 * @throws Error with the backend `detail` message (or a generic Polish message)
 * when the request fails, or when the response has an unexpected format.
 * An aborted request rejects with the browser's `AbortError`.
 */
export async function searchPlaces(
    query: string,
    signal?: AbortSignal,
): Promise<PlaceSearchResult[]> {
    const response = await fetch(`/api/places/search?q=${encodeURIComponent(query)}`, { signal });
    const body: unknown = await response.json().catch(() => null);

    if (!response.ok) {
        const error = body as { detail?: unknown } | null;
        throw new Error(
            typeof error?.detail === "string"
                ? error.detail
                : "Nie udało się wyszukać miejsc.",
        );
    }

    if (!Array.isArray(body) || !body.every(isPlaceSearchResult)) {
        throw new Error("Backend zwrócił nieprawidłowy format wyników wyszukiwania.");
    }

    return body;
}
