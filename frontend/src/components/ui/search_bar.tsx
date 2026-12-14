import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { searchPlaces, type PlaceSearchResult } from "@/api/places";

/** Props of {@link SearchBar}. */
interface SearchBarProps {
    /** Shifts the bar next to the sidebar on desktop and hides it on phones. */
    isSidebarOpen: boolean;
    /** Called with the place the user picked from the results. */
    onSelectPlace: (place: PlaceSearchResult) => void;
}

/**
 * Place search with autocomplete, shown over the map.
 *
 * Requests are sent 250 ms after the user stops typing (min. 2 characters),
 * and an outdated request is aborted. Enter picks the first result, Escape or
 * a click outside closes the list. On phones (< md) the bar is collapsed to a
 * search icon and expands on tap.
 */
export default function SearchBar({ isSidebarOpen, onSelectPlace }: SearchBarProps) {
    const [searchValue, setSearchValue] = useState("");
    const [results, setResults] = useState<PlaceSearchResult[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    // Na telefonie (< md) pasek jest zwinięty do ikony pod wyborem regionu i rozwija się po kliknięciu.
    const [isMobileExpanded, setIsMobileExpanded] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        // Closes the results and the mobile bar on any click outside the component.
        const handlePointerDown = (event: PointerEvent) => {
            if (containerRef.current?.contains(event.target as Node)) return;
            setIsDropdownOpen(false);
            setIsMobileExpanded(false);
        };
        document.addEventListener("pointerdown", handlePointerDown);
        return () => document.removeEventListener("pointerdown", handlePointerDown);
    }, []);

    /** Expands the collapsed mobile bar, focuses the input and opens the results. */
    const expandOnMobile = () => {
        // flushSync, żeby focus był w tym samym kliknięciu (iOS inaczej nie pokaże klawiatury)
        flushSync(() => setIsMobileExpanded(true));
        inputRef.current?.focus();
        setIsDropdownOpen(true);
    };

    /** Closes the results, collapses the mobile bar and hides the keyboard. */
    const collapse = () => {
        setIsDropdownOpen(false);
        setIsMobileExpanded(false);
        inputRef.current?.blur();
    };

    // Debounced search (250 ms); the cleanup cancels the timer and the request.
    useEffect(() => {
        const query = searchValue.trim();
        if (query.length < 2) {
            setResults([]);
            setIsLoading(false);
            setError(null);
            return;
        }

        setResults([]);
        setError(null);
        const controller = new AbortController();
        const timeoutId = window.setTimeout(async () => {
            setIsLoading(true);
            setError(null);
            try {
                const places = await searchPlaces(query, controller.signal);
                setResults(places);
            } catch (searchError) {
                if (!controller.signal.aborted) {
                    setResults([]);
                    setError(
                        searchError instanceof Error
                            ? searchError.message
                            : "Nie udało się wyszukać miejsc.",
                    );
                }
            } finally {
                if (!controller.signal.aborted) setIsLoading(false);
            }
        }, 250);

        return () => {
            window.clearTimeout(timeoutId);
            controller.abort();
        };
    }, [searchValue]);

    /**
     * Puts the chosen name into the input, closes the list and reports the place.
     *
     * @param place - Result clicked or picked with Enter.
     */
    const selectPlace = (place: PlaceSearchResult) => {
        setSearchValue(place.name);
        setResults([]);
        collapse();
        onSelectPlace(place);
    };

    const mobileClasses = isSidebarOpen
        ? "hidden"
        : isMobileExpanded
            ? "left-3 right-14"
            : "left-3";
    const desktopClasses = isSidebarOpen
        ? "md:block md:left-4 md:right-[400px] lg:right-[570px]"
        : "md:left-[22rem] md:right-20";

    return (
        <div
            ref={containerRef}
            className={`absolute top-32 z-30 md:top-20 md:mx-auto md:max-w-xl ${mobileClasses} ${desktopClasses}`}
        >
            <div className="relative">
                {!isMobileExpanded && (
                    <button
                        type="button"
                        onClick={expandOnMobile}
                        className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200/80 bg-white/95 text-green-700 shadow-lg backdrop-blur-md md:hidden"
                        aria-label="Szukaj miejsca"
                    >
                        <Search size={20} />
                    </button>
                )}
                <div
                    className={`${isMobileExpanded ? "flex" : "hidden md:flex"} h-12 w-full min-w-0 items-center gap-3 rounded-2xl border border-slate-200/80 bg-white/95 px-4 shadow-lg backdrop-blur-md transition-shadow focus-within:shadow-xl`}
                >
                    <Search size={20} className="shrink-0 text-green-700" />
                    <input
                        ref={inputRef}
                        type="search"
                        value={searchValue}
                        onChange={(event) => {
                            setSearchValue(event.target.value);
                            setIsDropdownOpen(true);
                        }}
                        onFocus={() => setIsDropdownOpen(true)}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") collapse();
                            if (event.key === "Enter" && results[0]) {
                                event.preventDefault();
                                selectPlace(results[0]);
                            }
                        }}
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={isDropdownOpen && searchValue.trim().length >= 2}
                        aria-controls="place-search-results"
                        placeholder="Szukaj miejscowości, szlaku lub miejsca..."
                        className="h-full min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400 max-md:[&::-webkit-search-cancel-button]:appearance-none"
                    />
                    {isLoading && (
                        <span
                            className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-green-700 border-t-transparent"
                            aria-label="Wyszukiwanie"
                        />
                    )}
                    {isMobileExpanded && (
                        <button
                            type="button"
                            onClick={collapse}
                            className="shrink-0 rounded-full p-1 text-slate-400 hover:text-slate-700 md:hidden"
                            aria-label="Zamknij wyszukiwanie"
                        >
                            <X size={18} />
                        </button>
                    )}
                </div>
                {isDropdownOpen && searchValue.trim().length >= 2 && (
                    <div
                        id="place-search-results"
                        role="listbox"
                        className="absolute left-0 right-0 top-full mt-2 max-h-80 overflow-y-auto rounded-2xl border border-slate-200 bg-white py-2 shadow-xl"
                    >
                        {error ? (
                            <p className="px-4 py-3 text-sm text-rose-700">{error}</p>
                        ) : isLoading && results.length === 0 ? (
                            <p className="px-4 py-3 text-sm text-slate-500">Szukam...</p>
                        ) : results.length === 0 ? (
                            <p className="px-4 py-3 text-sm text-slate-500">Brak pasujących miejsc.</p>
                        ) : (
                            results.map((place) => (
                                <button
                                    key={place.id}
                                    type="button"
                                    role="option"
                                    aria-selected="false"
                                    onClick={() => selectPlace(place)}
                                    className="flex w-full flex-col items-start gap-0.5 px-4 py-2 text-left transition-colors hover:bg-green-50 focus:bg-green-50 focus:outline-none"
                                >
                                    <span className="text-sm font-semibold text-slate-800">{place.name}</span>
                                    <span className="text-xs text-slate-500">
                                        {place.category.replaceAll("_", " ")} · {place.region}
                                    </span>
                                </button>
                            ))
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}