import { useState } from "react";
import { X, Route, BedSingle, Home, Tent, TreePine, Footprints } from "lucide-react";

const DIFFICULTY_OPTIONS = [
    { id: 1, label: "początkujący" },
    { id: 2, label: "średni" },
    { id: 3, label: "zaawansowany" }
];
const ACCOMMODATION_OPTIONS = [
    { id: 1, label: "zakwaterowanie", icon: BedSingle },
    { id: 2, label: "schronisko", icon: Home },
    { id: 3, label: "pole namiotowe", icon: Tent },
    { id: 4, label: "na dziko", icon: TreePine }
];

export const MIN_DAYS = 1;
export const MAX_DAYS = 10;

export interface TrailPreferencesValue {
    difficulty: number;
    days: number;
    accommodation: number[];
    offTrail: boolean;
}

interface TrailPreferencesProps {
    isOpen: boolean;
    onClose: () => void;
    onSubmit: (preferences: TrailPreferencesValue) => void;
    initialPreferences?: TrailPreferencesValue | null;
}

const defaultAccommodation = ACCOMMODATION_OPTIONS.map(opt => opt.id);

export default function TrailPreferences({
                                             isOpen,
                                             onClose,
                                             onSubmit,
                                             initialPreferences,
                                         }: TrailPreferencesProps) {
    const [difficulty, setDifficulty] = useState<number>(initialPreferences?.difficulty ?? 1);
    const [days, setDays] = useState<number | "">(initialPreferences?.days ?? 1);
    const [accommodation, setAccommodation] = useState<number[]>(initialPreferences?.accommodation ?? defaultAccommodation);
    const [offTrail, setOffTrail] = useState<boolean>(initialPreferences?.offTrail ?? false);

    const [isDayError, setIsDayError] = useState<boolean>(false);
    const [isAccError, setIsAccError] = useState<boolean>(false);

    if (!isOpen) return null;

    const isDaysInvalid = (value: number | "") =>
        value === "" || !Number.isInteger(value) || value < MIN_DAYS || value > MAX_DAYS;

    const handleClose = () => {
        onClose();
    };

    const handleSubmit = () => {
        const daysInvalid = isDaysInvalid(days);
        const accInvalid = accommodation.length === 0;

        setIsDayError(daysInvalid);
        setIsAccError(accInvalid);

        if (daysInvalid || accInvalid) {
            return;
        }

        onSubmit({
            difficulty,
            days: days as number,
            accommodation,
            offTrail,
        });
    };

    const handleBlur = () => {
        if (isDaysInvalid(days)) {
            setIsDayError(true);
        }
    };

    const toggleAccommodation = (id: number) => {
        setAccommodation(prev => {
            const newAcc = prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id];
            if (newAcc.length > 0) setIsAccError(false);
            return newAcc;
        });
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/20 p-4 backdrop-blur-sm transition-opacity">
            <div className="relative w-full max-w-sm rounded-2xl border border-white/50 bg-white/60 p-6 shadow-2xl backdrop-blur-md">

                <button
                    type="button"
                    onClick={handleClose}
                    className="absolute right-4 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/50 text-slate-500 shadow-sm transition-colors hover:bg-white hover:text-slate-800 focus:outline-none"
                    title="Zamknij"
                >
                    <X size={18} />
                </button>

                <h2 className="mt-4 mb-2 Stext-center font-['Luckiest_Guy'] text-3xl tracking-wide text-green-700 drop-shadow-sm">
                    Preferencje trasy
                </h2>

                <div className="mb-8 flex flex-col gap-3">

                    <div className="flex flex-col">
                        <label className="mb-2 block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Poziom umiejętności
                        </label>
                        <div className="flex w-full items-center justify-between rounded-xl bg-white p-1 shadow-sm border border-white/60">
                            {DIFFICULTY_OPTIONS.map((option) => {
                                const isActive = difficulty === option.id;
                                return (
                                    <button
                                        key={option.id}
                                        type="button"
                                        onClick={() => setDifficulty(option.id)}
                                        className={`flex-1 rounded-lg py-2 text-[9px] font-bold uppercase tracking-wider transition-all duration-300 md:text-[10px] ${
                                            isActive
                                                ? "bg-green-700 text-white shadow-md"
                                                : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                                        }`}
                                    >
                                        {option.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="flex flex-col">
                        <div className={`rounded-xl border bg-white px-4 py-3 shadow-sm transition-all duration-300 focus-within:shadow-md ${
                            isDayError
                                ? "border-red-500 focus-within:border-red-500"
                                : "border-white/60 focus-within:border-green-500"
                        }`}>
                            <label className={`mb-1 block text-[10px] font-bold uppercase tracking-wider ${isDayError ? "text-red-500" : "text-slate-500"}`}>
                                Na ile dni podzielić trasę?
                            </label>
                            <input
                                type="number"
                                min={MIN_DAYS}
                                max={MAX_DAYS}
                                step={1}
                                value={days}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    const parsed = parseInt(val, 10);
                                    setDays(val === "" || Number.isNaN(parsed) ? "" : Math.min(parsed, MAX_DAYS));
                                    setIsDayError(false);
                                }}
                                onBlur={handleBlur}
                                className="w-full bg-transparent text-sm font-medium text-slate-800 focus:outline-none"
                            />
                        </div>
                        {isDayError && (
                            <p className="mt-1.5 pl-2 text-xs font-medium text-red-500">
                                liczba dni od {MIN_DAYS} do {MAX_DAYS}
                            </p>
                        )}
                    </div>

                    <div className="flex flex-col">
                        <div className={`rounded-xl border bg-white p-4 shadow-sm transition-all duration-300 ${
                            isAccError ? "border-red-500" : "border-white/60"
                        }`}>
                            <label className={`mb-3 block text-[10px] font-bold uppercase tracking-wider ${isAccError ? "text-red-500" : "text-slate-500"}`}>
                                Typ noclegów
                            </label>
                            <div className="flex flex-col gap-2.5">
                                {ACCOMMODATION_OPTIONS.map((option) => {
                                    const isChecked = accommodation.includes(option.id);
                                    const Icon = option.icon;
                                    return (
                                        <button
                                            key={option.id}
                                            type="button"
                                            onClick={() => toggleAccommodation(option.id)}
                                            className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 transition-colors duration-200 ${
                                                isChecked ? 'bg-slate-100/80' : 'hover:bg-slate-50'
                                            }`}
                                        >
                                            <div className="flex items-center gap-3">
                                                <Icon className={`h-5 w-5 ${isChecked ? 'text-green-700' : 'text-slate-400'}`} strokeWidth={isChecked ? 2.5 : 2} />
                                                <span className={`text-sm capitalize ${isChecked ? 'font-semibold text-slate-800' : 'font-medium text-slate-600'}`}>
                                                    {option.label}
                                                </span>
                                            </div>

                                            <div className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-300 ease-in-out ${
                                                isChecked ? "bg-green-700" : "bg-slate-300"
                                            }`}>
                                                <span className={`flex h-4 w-4 transform items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-300 ease-in-out ${
                                                    isChecked ? "translate-x-6" : "translate-x-1"
                                                }`}>
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        {isAccError && (
                            <p className="mt-1.5 pl-2 text-xs font-medium text-red-500">
                                wymagany minimum 1 typ noclegu
                            </p>
                        )}
                    </div>

                    <div className="flex flex-col">
                        <button
                            type="button"
                            onClick={() => setOffTrail(prev => !prev)}
                            aria-pressed={offTrail}
                            className="flex w-full items-center justify-between rounded-xl border border-white/60 bg-white px-4 py-3 shadow-sm transition-colors duration-200 hover:bg-slate-50"
                        >
                            <div className="flex items-center gap-3 text-left">
                                <Footprints className={`h-5 w-5 shrink-0 ${offTrail ? 'text-green-700' : 'text-slate-400'}`} strokeWidth={offTrail ? 2.5 : 2} />
                                <div className="flex flex-col">
                                    <span className={`text-sm ${offTrail ? 'font-semibold text-slate-800' : 'font-medium text-slate-600'}`}>
                                        Trasa na dziko
                                    </span>
                                </div>
                            </div>

                            <div className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-300 ease-in-out ${
                                offTrail ? "bg-green-700" : "bg-slate-300"
                            }`}>
                                <span className={`flex h-4 w-4 transform items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-300 ease-in-out ${
                                    offTrail ? "translate-x-6" : "translate-x-1"
                                }`}>
                                </span>
                            </div>
                        </button>
                    </div>

                </div>

                <button
                    onClick={handleSubmit}
                    className="group relative flex h-11 w-full shrink-0 items-center overflow-hidden rounded-full border border-white/60 bg-white text-sm font-medium text-slate-800 shadow-sm transition-colors duration-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-green-700 focus:ring-offset-2"
                >
                    <span className="absolute left-4 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-green-700 transition-transform duration-700 ease-out group-hover:scale-[250]"></span>
                    <div className="relative z-10 flex w-full items-center justify-center gap-2 px-5 transition-all duration-500">
                        <span className="w-2 transition-all duration-500 group-hover:-ml-2 group-hover:w-0"></span>
                        <span className="transition-all duration-500">Podziel trasę</span>
                        <div className="w-0 overflow-hidden opacity-0 transition-all duration-500 group-hover:w-4 group-hover:opacity-100">
                            <Route className="h-4 w-4" />
                        </div>
                    </div>
                </button>
            </div>
        </div>
    );
}