// Okno z info o miejscu
import type { MapGeoJSONFeature } from "maplibre-gl"


export const INFO_LAYERS = ["noclegi", "miejsca"]

// nazwa do wyświetlenia w oknie info
const RODZAJ: Record<string, string> = {
    hotel: "Hotel",
    kwatera: "Kwatera",
    hostel: "Hostel",
    schronisko: "Schronisko",
    chatka: "Chatka",
    pole_namiotowe: "Pole namiotowe",
    miejsce_biwakowe: "Miejsce biwakowe",
    zanocuj_w_lesie: "Zanocuj w lesie",
    dziko: "Nocleg na dziko",
    szczyt: "Szczyt",
    przelecz: "Przełęcz",
    dolina: "Dolina",
    punkt_widokowy: "Punkt widokowy",
    wodospad: "Wodospad",
    jaskinia: "Jaskinia",
}

const ZRODLO: Record<string, string> = {
    osm: "OpenStreetMap",
    lp: "Lasy Państwowe",
    zanocuj: "Lasy Państwowe, program „Zanocuj w lesie”",
    dziko: "wyznaczone przez Trail Strider",
}

const WODA: Record<string, string> = {
    zrodlo: "źródło",
    rzeka: "rzeka",
    strumien: "strumień",
    zbiornik: "zbiornik",
}

// jedna linia tekstu (textContent, więc nazwy z OSM nie są traktowane jako HTML)
function addLine(parent: HTMLElement, text: string, className: string) {
    const p = document.createElement("p")
    p.className = className
    p.textContent = text
    parent.append(p)
}

// link (strona albo telefon)
function addLink(parent: HTMLElement, text: string, href: string) {
    const a = document.createElement("a")
    a.className = "block text-[11px] text-green-700 underline break-all"
    a.textContent = text
    a.href = href
    a.target = "_blank"
    a.rel = "noopener noreferrer"
    parent.append(a)
}

export function featureInfo(feature: MapGeoJSONFeature): HTMLElement {
    const p = feature.properties
    const rodzaj = RODZAJ[p.rodzaj] ?? p.rodzaj

    const box = document.createElement("div")
    box.className = "p-1 font-sans text-slate-800"

    addLine(box, p.nazwa || rodzaj, "text-xs font-bold")
    if (p.nazwa) addLine(box, rodzaj, "text-[11px] text-slate-500")

    // ciekawe miejsca
    if (p.wysokosc != null) addLine(box, `${p.wysokosc} m n.p.m.`, "text-[11px]")

    // noclegi
    if (p.woda_odl_m != null) {
        const rodzajWody = WODA[p.woda_rodzaj] ? ` (${WODA[p.woda_rodzaj]})` : ""
        addLine(box, `Woda: ${Math.round(p.woda_odl_m)} m${rodzajWody}`, "text-[11px]")
    }
    if (p.telefon) addLink(box, p.telefon, `tel:${p.telefon}`)
    if (p.www) addLink(box, p.www, /^https?:\/\//.test(p.www) ? p.www : `https://${p.www}`)
    if (p.zrodlo) addLine(box, `Źródło: ${ZRODLO[p.zrodlo] ?? p.zrodlo}`, "mt-1 text-[10px] text-slate-400")

    return box
}
