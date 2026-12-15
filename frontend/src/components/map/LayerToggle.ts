import type { IControl, Map } from "maplibre-gl"

// Ikony z Lucide - ikona wyswietlania tras na dziko, szlaki 
export const ICONS = {
    footprints:
        '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/>' +
        '<path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/>' +
        '<path d="M16 17h4"/><path d="M4 13h4"/>',
    signpost:
        '<path d="M12 13v8"/><path d="M12 3v3"/><path d="M2.354 10.354a1.207 1.207 0 0 1 0-1.708l2.06-2.06A2 2 0 0 1 5.828 6h12.344a2 2 0 0 1 1.414.586l2.06 2.06a1.207 1.207 0 0 1 0 1.708l-2.06 2.06a2 2 0 0 1-1.414.586H5.828a2 2 0 0 1-1.414-.586z"/>',
    bed:
        '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
    mountain:
        '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
}

export interface LayerToggleOptions {
    layerId: string     // id warstwy w stylu mapy - "wild_paths"
    label: string
    icon: string
    visible?: boolean
}

// Przycisk w grupie kontrolek mapy 
export class LayerToggleControl implements IControl {
    private _options: LayerToggleOptions
    private _visible: boolean
    private _map?: Map
    private _container?: HTMLElement
    private _button?: HTMLButtonElement

    constructor(options: LayerToggleOptions) {
        this._options = options
        this._visible = options.visible ?? true
    }

    onAdd(map: Map): HTMLElement {
        this._map = map
        this._container = document.createElement("div")
        this._container.className = "maplibregl-ctrl maplibregl-ctrl-group"
        this._button = document.createElement("button")
        this._button.type = "button"
        this._button.innerHTML =
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
            `stroke-linecap="round" stroke-linejoin="round" style="display:block;margin:auto">${this._options.icon}</svg>`
        this._button.addEventListener("click", this._toggle)
        this._container.appendChild(this._button)
        map.on("styledata", this._apply)
        this._apply()
        return this._container
    }

    onRemove(): void {
        this._map?.off("styledata", this._apply)
        this._container?.remove()
        this._map = undefined
    }

    private _toggle = () => {
        this._visible = !this._visible
        this._apply()
    }

    private _apply = () => {
        const map = this._map
        if (!map || !this._button) return
        const label = `${this._visible ? "Ukryj" : "Pokaż"} ${this._options.label}`
        this._button.title = label
        this._button.setAttribute("aria-label", label)
        this._button.setAttribute("aria-pressed", String(this._visible))
        this._button.style.color = this._visible ? "#15803d" : "#94a3b8"
        const value = this._visible ? "visible" : "none"
        const id = this._options.layerId
        if (map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== value) {
            map.setLayoutProperty(id, "visibility", value)
        }
    }
}