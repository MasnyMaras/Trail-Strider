import { useEffect, useState} from "react";
import { ChevronLeft, ChevronRight, Plus, Menu, X,ChevronDown, ChevronUp, Download, Route } from "lucide-react";
import { DAY_COLORS, type RoutePoint, type ElevationPoint, type SinglePointRole, type ParsedDaySegment, type ParkOnRoute } from "@/types/route";
import type { RoutePreferences, DayStat } from "@/App";
import ElevationProfile from "@/components/ui/elevation_profile"

interface SidebarProps {
    isOpen: boolean;
    onToggle: () => void;
    points: RoutePoint[];
    onAddStop: (insertIndex: number) => void;
    onRemoveStop: (id: string) => void;
    onUpdatePointValue: (id: string, newValue: string) => void;
    onSubmitPointValue: (id: string, value: string) => void;
    onReorderPoints: (newPoints: RoutePoint[]) => void;
    singlePointRole: SinglePointRole;
    isAutoMode: boolean;
    onAutoModeToggle: (newState: boolean) => void;
    onOpenPreferences: () => void;
    onOpenSaveRoute: () => void;
    routePreferences: RoutePreferences | null;
    routeStats?: DayStat[] | null;
    onCalculateRoute: () => void;
    isRouteLoading: boolean;
    routeError: string | null;
    elevationProfile?: ElevationPoint[];
    totalDistanceMeters?: number;
    totalDurationSeconds?: number;
    splitDays?: ParsedDaySegment[] | null;
    routeWarning?: string | null;
    parks?: ParkOnRoute[];
}

export default function Sidebar({
                                    isOpen,
                                    onToggle,
                                    points,
                                    onAddStop,
                                    onRemoveStop,
                                    onUpdatePointValue,
                                    onSubmitPointValue,
                                    onReorderPoints,
                                    singlePointRole,
                                    isAutoMode,
                                    onAutoModeToggle,
                                    onOpenPreferences,
                                    onOpenSaveRoute,
                                    //routePreferences,
                                    //routeStats,
                                    //onCalculateRoute,
                                    isRouteLoading,
                                    routeError,
                                    elevationProfile,
                                    totalDistanceMeters,
                                    totalDurationSeconds,
                                    splitDays,
                                    routeWarning,
                                    parks = [],
                                }: SidebarProps) {


    const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
    // Local preview of the point order while dragging; sent to the parent only on drop.
    const [draggedPoints, setDraggedPoints] = useState<RoutePoint[] | null>(null);

    useEffect(() => {
        if (draggedIndex === null) {
            setDraggedPoints(null)
        }
    }, [points, draggedIndex])

    const addStop = (insertIndex: number) => {
        onAddStop(insertIndex);
    };

    const removeStop = (idToRemove: string) => {
        onRemoveStop(idToRemove);
    };

    const updatePointValue = (id: string, newValue: string) => {
        onUpdatePointValue(id, newValue);
    }

    /**
     * Starts dragging a tile by its handle; the whole tile is used as the drag image.
     *
     * @param e - Drag event from the handle.
     * @param index - Index of the dragged tile.
     */
    const handleDragStart = (e: React.DragEvent, index: number) => {
        // Przeciągamy za uchwyt, ale jako podgląd pokazujemy cały kafelek
        const tile = (e.currentTarget as HTMLElement).closest("[data-point-tile]");
        if (tile instanceof HTMLElement) {
            const rect = tile.getBoundingClientRect();
            e.dataTransfer.setDragImage(tile, e.clientX - rect.left, e.clientY - rect.top);
        }
        setDraggedIndex(index);
        setDraggedPoints(points)
        e.dataTransfer.effectAllowed = "move";
    };

    /**
     * Moves the dragged tile to the hovered position in the local preview.
     *
     * @param _e - Drag event (unused).
     * @param targetIndex - Index of the tile under the cursor.
     */
    const handleDragEnter = (_e: React.DragEvent, targetIndex: number) => {
        if (draggedIndex === null || draggedIndex === targetIndex) return;

        const newPoints = [...(draggedPoints ?? points)];
        const [moved] = newPoints.splice(draggedIndex, 1);
        newPoints.splice(targetIndex, 0, moved);

        setDraggedPoints(newPoints);
        setDraggedIndex(targetIndex);
    };

    /** Commits the previewed order to the parent (`onReorderPoints`) and clears the drag state. */
    const handleDragEnd = () => {
        if (draggedPoints) {
            onReorderPoints(draggedPoints)
        }
        setDraggedIndex(null);
        setDraggedPoints(null);
    };
    const handleAutoModeToggle = () => {
        const newState = !isAutoMode;
        onAutoModeToggle(newState);
        /*alert(`Tryb automatyczny: ${newState ? "włączony" : "wyłączony"}`);*/
    };
    const [expandedDays, setExpandedDays] = useState<number[]>([]);
    const toggleDay = (index: number) => {
        setExpandedDays(prev =>
            prev.includes(index)
                ? prev.filter(dayIndex => dayIndex !== index)
                : [...prev, index]
        );
    };
    function formatDurationHours(hours: number): string {
        const h = Math.floor(hours);
        const m = Math.round((hours - h) * 60);
        return m > 0 ? `${h}h ${m}m` : `${h}h`;
    }
    return (
        <aside
            className={`absolute right-0 top-20 bottom-10 z-20 flex w-[calc(100%-3rem)] flex-col rounded-l-2xl border border-white/50 bg-white/80 shadow-lg backdrop-blur-md md:bg-white/30 transition-transform duration-300 ease-in-out md:right-4 md:top-20 md:bottom-15 md:w-80 md:rounded-2xl lg:w-120 ${
                isOpen ? "translate-x-0" : "translate-x-full md:translate-x-[calc(100%+1rem)]"
            }`}
        >
            <button
                onClick={onToggle}
                className="absolute -left-10 top-1/2 flex h-16 w-10 -translate-y-1/2 items-center justify-center rounded-l-xl border-y border-l border-white/50 bg-white/60 text-slate-700 shadow-[-4px_0_10px_rgba(0,0,0,0.05)] backdrop-blur-md transition-all hover:bg-white hover:text-green-700 focus:bg-white focus:outline-none"
                aria-label={isOpen ? "Zwiń panel" : "Rozwiń panel"}
            >
                {isOpen ? <ChevronRight size={24} /> : <ChevronLeft size={24} />}
            </button>

            <div className="flex flex-1 flex-col overflow-hidden p-4 md:p-6">
                <h2 className="mb-6 text-center text-2xl font-['Luckiest_Guy'] tracking-wide text-green-700 drop-shadow-sm md:text-3xl">
                    Planowanie trasy
                </h2>
                <div className="mb-4 flex items-center justify-between rounded-xl bg-white/60 px-4 py-3 shadow-sm border border-white/60">
                    <span className="text-sm font-bold text-slate-700">Tryb automatyczny</span>
                    <button
                        type="button"
                        onClick={handleAutoModeToggle}
                        disabled={isRouteLoading}
                        className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-300 ease-in-out focus:outline-none ${
                            isRouteLoading
                                ? "cursor-wait border-slate-200 bg-slate-200 opacity-60"
                                : isAutoMode
                                    ? "border-green-700 bg-green-700"
                                    : "border-slate-300 bg-gray-300"
                        }`}
                        aria-pressed={isAutoMode}
                    >
                        <span
                            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-300 ease-in-out ${
                                isAutoMode ? "translate-x-6" : "translate-x-0.5"
                            }`}
                        />
                    </button>
                </div>
                <div
                    className="flex flex-1 flex-col overflow-y-auto pb-4 pr-2 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-green-700 [&::-webkit-scrollbar-thumb]:rounded-full [scrollbar-width:thin] [scrollbar-color:theme(colors.green.700)_transparent]"
                    onWheel={(e) => e.stopPropagation()}
                    onDragOver={(e) => e.preventDefault()}
                >
                    {isRouteLoading && (
                        <div className="mb-3 flex items-center justify-center gap-2 rounded-lg bg-green-50 px-3 py-2 text-xs font-medium text-green-800">
                            <span className="h-3 w-3 animate-spin rounded-full border-2 border-green-700 border-t-transparent" />
                            Aktualizowanie trasy...
                        </div>
                    )}
                    {(draggedPoints ?? points).map((point, index) => {
                        const isFirst = index === 0;
                        const isLast = index === points.length - 1;
                        // X jest przy każdym punkcie, który coś zawiera, i przy każdym, gdy punktów jest więcej niż 2.
                        // Ostatni punkt też da się usunąć (App wtedy czyści trasę do pustego startu i końca).
                        const canDelete = points.length > 2 || Boolean(point.coordinates) || point.value.trim() !== "";
                        const labelText = points.length === 1 && singlePointRole === "end"
                            ? "Koniec trasy"
                            : isFirst ? "Początek trasy" : isLast ? "Koniec trasy" : `Przystanek ${index}`;
                        const isDragged = draggedIndex === index;

                        return (
                            <div key={point.id} className="flex flex-col">

                                <div
                                    className="flex w-full items-center gap-2"
                                    onDragEnter={(e) => !isRouteLoading && handleDragEnter(e, index)}
                                    onDragOver={(e) => e.preventDefault()}
                                >

                                    <div
                                        data-point-tile
                                        className={`group flex flex-1 items-center rounded-xl bg-white px-3 py-1 shadow-sm border transition-all duration-300 focus-within:shadow-md focus-within:border-green-700 focus-within:hover:border-green-700 ${
                                            isDragged
                                                ? 'opacity-30 scale-95 border-dashed border-green-700 shadow-none'
                                                : 'border-white/60 hover:border-slate-300'
                                        }`}
                                    >
                                        <div className="flex-1">
                                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 md:text-xs cursor-default">
                                                {labelText}
                                            </label>
                                            <input
                                                type="text"
                                                value={point.value}
                                                onChange={(e) => updatePointValue(point.id, e.target.value)}
                                                placeholder={`Wpisz ${labelText.toLowerCase()}...`}
                                                className="w-full cursor-text bg-transparent text-sm font-medium text-slate-800 placeholder:text-slate-300 focus:outline-none"
                                                onKeyDown={(e) => {
                                                    if (e.key === "Enter") {
                                                        e.preventDefault();
                                                        onSubmitPointValue(point.id, e.currentTarget.value);
                                                    }
                                                }}
                                            />
                                        </div>

                                        <div className="ml-2 flex items-center text-slate-300">
                                            <div
                                                title="Chwyć i przenieś"
                                                draggable={!isRouteLoading}
                                                onDragStart={(e) => !isRouteLoading && handleDragStart(e, index)}
                                                onDragEnd={handleDragEnd}
                                                className="hover:text-slate-500 transition-colors p-1 cursor-grab active:cursor-grabbing"
                                            >
                                                <Menu size={16} />
                                            </div>
                                        </div>
                                    </div>

                                    {canDelete ? (
                                        <button
                                            onClick={() => removeStop(point.id)}
                                            disabled={isRouteLoading}
                                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/50 text-slate-500 shadow-sm transition-colors hover:bg-white hover:text-red-500"
                                            title="Usuń punkt"
                                        >
                                            <X size={16} />
                                        </button>
                                    ) : (
                                        <div className="h-8 w-8 shrink-0"></div>
                                    )}
                                </div>

                                {!isLast && (
                                    <div className={`relative my-1.5 flex items-center justify-center opacity-60 pr-10 transition-opacity ${isDragged ? 'opacity-0' : ''}`}>
                                        <div className="flex flex-col items-center gap-1">
                                            <span className="h-1 w-1 rounded-full bg-slate-800"></span>
                                            <span className="h-1 w-1 rounded-full bg-slate-800"></span>
                                            <span className="h-1 w-1 rounded-full bg-slate-800"></span>
                                        </div>

                                        <button
                                            onClick={() => addStop(index + 1)}
                                            disabled={isRouteLoading}
                                            className="absolute right-10 flex h-6 w-6 items-center justify-center rounded-full bg-white/70 text-green-700 shadow-sm transition-colors hover:bg-white border border-transparent hover:border-green-700"
                                            title="Dodaj przystanek tutaj"
                                        >
                                            <Plus size={14} />
                                        </button>
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    {/*<button*/}
                    {/*    onClick={onCalculateRoute}*/}
                    {/*    disabled={isRouteLoading}*/}
                    {/*    className="group relative mt-4 flex h-11 w-full shrink-0 items-center justify-center overflow-hidden rounded-full bg-green-700 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-green-800 disabled:cursor-wait disabled:opacity-60"*/}
                    {/*>*/}
                    {/*    {isRouteLoading ? "Wyznaczanie trasy..." : "Wyznacz trasę"}*/}
                    {/*</button>*/}
                    {routeError && (
                        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50/90 px-3 py-2.5 text-xs font-medium text-amber-900 shadow-xs">
                            {routeError}
                        </div>
                    )}
                    {routeWarning && (
                        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50/90 px-3 py-2.5 text-xs font-medium text-amber-900 shadow-xs">
                            {routeWarning}
                        </div>
                    )}
                    {parks.length > 0 && (
                        <div className="mt-3 rounded-xl border border-green-700/40 bg-green-50/90 px-3 py-2.5 text-xs text-green-900 shadow-xs">
                            <p className="font-semibold">Trasa przechodzi przez park narodowy</p>
                            <p className="mt-0.5 text-[11px]">Przed wyjściem zapoznaj się z zasadami parku (szlaki, opłaty, biwakowanie):</p>
                            <ul className="mt-1.5 flex flex-col gap-1">
                                {parks.map((park) => (
                                    <li key={park.id}>
                                        {park.website ? (
                                            <a href={park.website} target="_blank" rel="noopener noreferrer" className="font-medium underline hover:text-green-700">
                                                {park.name}
                                            </a>
                                        ) : (
                                            <span className="font-medium">{park.name}</span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    <button
                        onClick={onOpenPreferences}
                        className="group relative mt-6 shrink-0 flex h-10 w-full items-center overflow-hidden rounded-full bg-white border border-white/60 text-xs font-medium text-slate-800 shadow-sm transition-colors duration-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-green-700 focus:ring-offset-2 md:h-11 md:text-sm"
                    >
                        <span className="absolute left-4 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-green-700 transition-transform duration-700 ease-out group-hover:scale-[250]"></span>
                        <div className="relative z-10 flex w-full items-center justify-center gap-2 px-5 transition-all duration-500">
                            <span className="w-2 transition-all duration-500 group-hover:w-0 group-hover:-ml-2"></span>
                            <span className="transition-all duration-500">Podziel trasę</span>
                            <div className="w-0 overflow-hidden opacity-0 transition-all duration-500 group-hover:w-4 group-hover:opacity-100">
                                <Route className="h-4 w-4" />
                            </div>
                        </div>
                    </button>
                    {totalDistanceMeters !== undefined && totalDurationSeconds !== undefined && (
                        <div className="mt-4 flex w-full shrink-0 items-center justify-around rounded-xl border border-white/60 bg-white/70 px-4 py-2.5 shadow-sm">
                            <div className="flex flex-col items-center">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Dystans całkowity
                                </span>
                                <span className="text-base font-bold text-green-700">
                                    {(totalDistanceMeters / 1000).toFixed(1)} km
                                </span>
                            </div>
                            <div className="h-6 w-px bg-slate-200" />
                            <div className="flex flex-col items-center">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Czas całkowity
                                </span>
                                <span className="text-base font-bold text-green-700">
                                    {formatDurationHours(totalDurationSeconds / 3600)}
                                </span>
                            </div>
                        </div>
                    )}
                    <div className="my-4 flex min-h-[100px] w-full shrink-0 items-center justify-center rounded-xl bg-white/40 p-4 shadow-sm backdrop-blur-sm">
                        {/*<span className="text-sm font-bold text-slate-700">Wykres wysokościowy całej trasy</span>*/}
                        <ElevationProfile data={elevationProfile} />
                    </div>

                    {/*{routePreferences && routePreferences.days > 0 && (*/}
                    {/*    <div className="mt-2 mb-4 flex w-full flex-col gap-2 shrink-0">*/}
                    {/*        {Array.from({ length: routePreferences.days }).map((_, index) => {*/}
                    {/*            const isExpanded = expandedDays.includes(index);*/}
                    {/*            const backendDistance = routeStats?.[index]?.distance;*/}
                    {/*            const backendTime = routeStats?.[index]?.time;*/}
                    {/*            return (*/}
                    {/*                <div key={index} className="flex w-full flex-col overflow-hidden rounded-xl border border-white/60 bg-white/60 shadow-sm backdrop-blur-sm transition-all duration-300">*/}

                    {/*                    <button*/}
                    {/*                        onClick={() => toggleDay(index)}*/}
                    {/*                        className="flex w-full items-center justify-between px-4 py-3 hover:bg-white/80 transition-colors focus:outline-none"*/}
                    {/*                    >*/}
                    {/*                        <span className="font-['Luckiest_Guy'] text-lg tracking-wide text-green-700 drop-shadow-sm">*/}
                    {/*                            Dzień {index + 1}*/}
                    {/*                        </span>*/}
                    {/*                        <div className="text-slate-400 transition-transform duration-300">*/}
                    {/*                            {isExpanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}*/}
                    {/*                        </div>*/}
                    {/*                    </button>*/}

                    {/*                    <div className={`transition-all duration-300 ease-in-out ${isExpanded ? 'max-h-64 opacity-100' : 'max-h-0 opacity-0'}`}>*/}
                    {/*                        <div className="flex flex-col gap-2 px-4 pb-4 pt-1">*/}

                    {/*                            <div className="flex w-full items-center justify-between px-1 text-xs md:text-[15px] font-semibold text-slate-600">*/}
                    {/*                                <div className="flex items-center gap-1">*/}
                    {/*                                    <span className="text-slate-400">Dystans:</span>*/}
                    {/*                                    <span>{backendDistance !== undefined && backendDistance !== null ? `${backendDistance} km` : "X km"}</span>*/}
                    {/*                                </div>*/}
                    {/*                                <div className="flex items-center gap-1">*/}
                    {/*                                    <span className="text-slate-400">Czas:</span>*/}
                    {/*                                    <span>{backendTime ? `${backendTime} h` : "X h"}</span>*/}
                    {/*                                </div>*/}
                    {/*                            </div>*/}

                    {/*                            <div className="flex min-h-[80px] w-full items-center justify-center rounded-lg border-2  border-slate-300 bg-white/50 p-2">*/}
                    {/*                                <span className="text-center text-xs font-semibold uppercase tracking-wider text-slate-500">*/}
                    {/*                                    wykres wysokosciowy dnia*/}
                    {/*                                </span>*/}
                    {/*                            </div>*/}

                    {/*                        </div>*/}
                    {/*                    </div>*/}
                    {/*                </div>*/}
                    {/*            );*/}
                    {/*        })}*/}
                    {/*    </div>*/}
                    {/*)}*/}
                    {splitDays && splitDays.length > 0 && (
                        <div className="mt-2 mb-4 flex w-full flex-col gap-2 shrink-0">
                            {splitDays.map((dayData, index) => {
                                const isExpanded = expandedDays.includes(index);
                                const dayColor = DAY_COLORS[index % DAY_COLORS.length];

                                return (
                                    <div
                                        key={dayData.day}
                                        className="flex w-full flex-col overflow-hidden rounded-xl border border-white/60 bg-white/60 shadow-sm backdrop-blur-sm transition-all duration-300"
                                    >
                                        <button
                                            onClick={() => toggleDay(index)}
                                            className="flex w-full items-center justify-between px-4 py-3 hover:bg-white/80 transition-colors focus:outline-none"
                                        >
                                            <div className="flex items-center gap-2.5">
                                                <span
                                                    className="h-3.5 w-3.5 shrink-0 rounded-full shadow-xs"
                                                    style={{ backgroundColor: dayColor }}
                                                />
                                                <span className="font-['Luckiest_Guy'] text-lg tracking-wide text-green-700 drop-shadow-sm">
                                                    Dzień {dayData.day}
                                                </span>
                                            </div>
                                            <div className="text-slate-400 transition-transform duration-300">
                                                {isExpanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                                            </div>
                                        </button>

                                        <div
                                            className={`transition-all duration-300 ease-in-out ${
                                                isExpanded ? "max-h-96 opacity-100" : "max-h-0 opacity-0"
                                            }`}
                                        >
                                            <div className="flex flex-col gap-2.5 px-4 pb-4 pt-1">
                                                <div className="flex w-full items-center justify-between px-1 text-xs md:text-[15px] font-semibold text-slate-600">
                                                    <div className="flex items-center gap-1">
                                                        <span className="text-slate-400">Dystans:</span>
                                                        <span>{(dayData.distanceMeters / 1000).toFixed(1)} km</span>
                                                    </div>
                                                    <div className="flex items-center gap-1">
                                                        <span className="text-slate-400">Czas:</span>
                                                        <span>{formatDurationHours(dayData.durationHours)}</span>
                                                    </div>
                                                </div>

                                                {dayData.lodging && (
                                                    <div className="rounded-lg border border-green-200/70 bg-green-50/80 px-3 py-2 text-xs text-slate-700">
                                                        <span className="font-bold text-green-800">Nocleg: </span>
                                                        <span>
                                                            {dayData.lodging.name ||
                                                                `${dayData.lodging.lat.toFixed(4)}, ${dayData.lodging.lon.toFixed(4)}`}
                                                        </span>
                                                    </div>
                                                )}

                                                <div className="w-full rounded-lg bg-white/70 p-2">
                                                    <ElevationProfile data={dayData.elevationProfile} />
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>


                <button
                    onClick={onOpenSaveRoute}
                    className="group relative mt-auto flex h-10 w-full items-center overflow-hidden rounded-full bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 shadow-sm transition-colors duration-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-green-700 focus:ring-offset-2 md:h-11 md:text-sm"
                >
                    <span className="absolute left-4 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-green-700 transition-transform duration-700 ease-out group-hover:scale-[250]"></span>

                    <div className="relative z-10 flex w-full items-center justify-center gap-2 px-5 transition-all duration-500">
                        <span className="w-2 transition-all duration-500 group-hover:w-0 group-hover:-ml-2"></span>
                        <span className="transition-all duration-500">Zapisz jako GPX</span>
                        <div className="w-0 overflow-hidden opacity-0 transition-all duration-500 group-hover:w-4 group-hover:opacity-100">
                            <Download className="h-4 w-4" />
                        </div>
                    </div>
                </button>
            </div>
        </aside>
    );
}