/* Tactical Chat System (TCS) — Real Leaflet Tactical Map (Google Hybrid / Satellite / Streets / Terrain)
 * Features:
 *  - Real Google Maps Croatian tiles (Hibrid, Satelit, Karta, Teren) up to Zoom 20 (~5 m detail)
 *  - Dual-source TileLayer: TCS Server LAN disk cache (/api/map-tiles/...) with automatic direct fallback
 *  - Geodetically exact NATO MGRS / UTM Grid (Zones 33T & 34T, 100 km / 10 km / 1 km / 100 m metric squares)
 *  - Live MGRS + DMS coordinates readout under cursor
 *  - Full realtime tactical editing: 12 draggable NATO SVG unit symbols + echelons + azimuth heading arrows,
 *    movement arrows with arrowheads, frontlines, operational polygon zones, range circles (0.1–300 km),
 *    draggable vertices & circle radius handle, labels, distance/azimuth ruler, Undo, Duplicate, PNG & Chat share
 */
(function () {
    "use strict";

    const AFFILIATIONS = {
        friendly: { label: "Prijateljske (Plavi)", stroke: "#2563eb", bright: "#38bdf8", fill: "rgba(37, 99, 235, 0.24)" },
        hostile:  { label: "Protivničke (Crveni)", stroke: "#dc2626", bright: "#f87171", fill: "rgba(220, 38, 38, 0.24)" },
        neutral:  { label: "Neutralne (Zeleni)",   stroke: "#16a34a", bright: "#4ade80", fill: "rgba(22, 163, 74, 0.24)" },
        unknown:  { label: "Nepoznato (Žuti)",     stroke: "#d97706", bright: "#fbbf24", fill: "rgba(217, 119, 6, 0.24)" }
    };

    const SYMBOLS = [
        { id: "infantry",   label: "Pješaštvo / Vojnik", short: "PJE" },
        { id: "armor",      label: "Tenk / Oklop",       short: "OKL" },
        { id: "vehicle",    label: "Vozilo / BOV",       short: "VOZ" },
        { id: "heli",       label: "Helikopter / Zrak",  short: "ZRK" },
        { id: "artillery",  label: "Topništvo",          short: "TOP" },
        { id: "airdef",     label: "PZO / Rakete",       short: "PZO" },
        { id: "hq",         label: "Zapovjedno mjesto",  short: "ZM"  },
        { id: "recon",      label: "Izvidnica / Radar",  short: "IZV" },
        { id: "logistics",  label: "Logistika / Opskrba",short: "LOG" },
        { id: "medical",    label: "Sanitet",            short: "SAN" },
        { id: "checkpoint", label: "Kontrolna točka",    short: "KT"  },
        { id: "hazard",     label: "Zapreka / Mine",     short: "ZAP" }
    ];

    const ECHELONS = [
        { id: "",          label: "Bez oznake razine", mark: ""    },
        { id: "squad",     label: "Desetina (••)",     mark: "••"  },
        { id: "platoon",   label: "Vod (•••)",         mark: "•••" },
        { id: "company",   label: "Satnija (|)",       mark: "|"   },
        { id: "battalion", label: "Bojna (||)",        mark: "||"  },
        { id: "regiment",  label: "Pukovnija (|||)",   mark: "|||" },
        { id: "brigade",   label: "Brigada (X)",       mark: "X"   },
        { id: "division",  label: "Divizija (XX)",     mark: "XX"  }
    ];

    const SYMBOL_MAP = Object.fromEntries(SYMBOLS.map((s) => [s.id, s]));
    const ECHELON_MAP = Object.fromEntries(ECHELONS.map((e) => [e.id, e]));

    const MAP_STYLES = {
        "g-hybrid":  { label: "Hibrid",  lyrs: "y", hl: "hr", maxZoom: 20, darkGrid: true  },
        "g-sat":     { label: "Satelit", lyrs: "s", hl: "",   maxZoom: 20, darkGrid: true  },
        "g-streets": { label: "Karta",   lyrs: "m", hl: "hr", maxZoom: 20, darkGrid: false },
        "g-terrain": { label: "Teren",   lyrs: "p", hl: "hr", maxZoom: 16, darkGrid: false }
    };

    const DEG2RAD = Math.PI / 180;
    const RAD2DEG = 180 / Math.PI;
    const EARTH_R_KM = 6371;

    function haversineKm(lon1, lat1, lon2, lat2) {
        const dLat = (lat2 - lat1) * DEG2RAD;
        const dLon = (lon2 - lon1) * DEG2RAD;
        const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return EARTH_R_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function bearingDeg(lon1, lat1, lon2, lat2) {
        const y = Math.sin((lon2 - lon1) * DEG2RAD) * Math.cos(lat2 * DEG2RAD);
        const x =
            Math.cos(lat1 * DEG2RAD) * Math.sin(lat2 * DEG2RAD) -
            Math.sin(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.cos((lon2 - lon1) * DEG2RAD);
        return (Math.atan2(y, x) * RAD2DEG + 360) % 360;
    }

    function cardinalFromDeg(deg) {
        const dirs = ["S", "SI", "I", "JI", "J", "JZ", "Z", "SZ"];
        return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
    }

    function formatDist(km) {
        if (km < 1) return `${Math.round(km * 1000)} m`;
        if (km < 10) return `${km.toFixed(2)} km`;
        return `${km.toFixed(1)} km`;
    }

    function polygonAreaKm2(points) {
        if (!Array.isArray(points) || points.length < 3) return 0;
        const avgLat = points.reduce((s, p) => s + p[1], 0) / points.length;
        const kmPerLon = 111.32 * Math.cos(avgLat * DEG2RAD);
        let area = 0;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            area += (points[j][0] * kmPerLon) * (points[i][1] * 111.32) - (points[i][0] * kmPerLon) * (points[j][1] * 111.32);
        }
        return Math.abs(area) / 2;
    }

    function escapeHtml(text) {
        return String(text || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    // Build crisp SVG NATO unit icon HTML
    function buildUnitSvgHtml(item, isSelected) {
        const aff = AFFILIATIONS[item.affiliation] || AFFILIATIONS.friendly;
        const color = aff.stroke;
        const fill = aff.fill;
        const scale = item.scale || 1.0;
        const sz = Math.round(40 * scale);
        const echMark = ECHELON_MAP[item.echelon || ""]?.mark || "";
        const labelText = escapeHtml(item.label || SYMBOL_MAP[item.symbol]?.short || "");

        let frameSvg = "";
        if (item.affiliation === "hostile") {
            frameSvg = `<polygon points="24,4 44,24 24,44 4,24" fill="rgba(15,23,42,0.88)" stroke="${color}" stroke-width="2.8"/>
                        <polygon points="24,4 44,24 24,44 4,24" fill="${fill}" stroke="none"/>`;
        } else if (item.affiliation === "neutral") {
            frameSvg = `<rect x="7" y="7" width="34" height="34" fill="rgba(15,23,42,0.88)" stroke="${color}" stroke-width="2.8"/>
                        <rect x="7" y="7" width="34" height="34" fill="${fill}" stroke="none"/>`;
        } else if (item.affiliation === "unknown") {
            frameSvg = `<circle cx="24" cy="24" r="18" fill="rgba(15,23,42,0.88)" stroke="${color}" stroke-width="2.8" stroke-dasharray="5,3"/>
                        <circle cx="24" cy="24" r="18" fill="${fill}" stroke="none"/>`;
        } else {
            frameSvg = `<rect x="4" y="10" width="40" height="28" rx="4" fill="rgba(15,23,42,0.88)" stroke="${color}" stroke-width="2.8"/>
                        <rect x="4" y="10" width="40" height="28" rx="4" fill="${fill}" stroke="none"/>`;
        }

        const innerColor = aff.bright;
        let symSvg = "";
        switch (item.symbol) {
            case "infantry":
                symSvg = `<line x1="11" y1="15" x2="37" y2="33" stroke="${innerColor}" stroke-width="2.4" stroke-linecap="round"/>
                          <line x1="37" y1="15" x2="11" y2="33" stroke="${innerColor}" stroke-width="2.4" stroke-linecap="round"/>`;
                break;
            case "armor":
                symSvg = `<rect x="11" y="17" width="26" height="14" rx="7" fill="none" stroke="${innerColor}" stroke-width="2.5"/>`;
                break;
            case "vehicle":
                symSvg = `<rect x="11" y="15" width="26" height="13" fill="none" stroke="${innerColor}" stroke-width="2.2"/>
                          <circle cx="15" cy="31" r="2.4" fill="${innerColor}"/><circle cx="24" cy="31" r="2.4" fill="${innerColor}"/><circle cx="33" cy="31" r="2.4" fill="${innerColor}"/>`;
                break;
            case "heli":
                symSvg = `<polygon points="11,16 37,32 37,16 11,32" fill="${innerColor}"/>`;
                break;
            case "artillery":
                symSvg = `<circle cx="24" cy="24" r="5.5" fill="${innerColor}"/>`;
                break;
            case "airdef":
                symSvg = `<path d="M12,31 A12,12 0 0,1 36,31" fill="none" stroke="${innerColor}" stroke-width="2.8" stroke-linecap="round"/>`;
                break;
            case "hq":
                symSvg = `<text x="24" y="28" text-anchor="middle" fill="${innerColor}" font-size="13" font-weight="800" font-family="Segoe UI,sans-serif">ZM</text>
                          <line x1="7" y1="36" x2="7" y2="47" stroke="${innerColor}" stroke-width="2.5"/>`;
                break;
            case "recon":
                symSvg = `<line x1="11" y1="33" x2="37" y2="15" stroke="${innerColor}" stroke-width="2.4"/>
                          <circle cx="24" cy="24" r="3" fill="${innerColor}"/>`;
                break;
            case "logistics":
                symSvg = `<line x1="10" y1="29" x2="38" y2="29" stroke="${innerColor}" stroke-width="2.2"/>
                          <text x="24" y="25" text-anchor="middle" fill="${innerColor}" font-size="9.5" font-weight="800" font-family="Segoe UI,sans-serif">LOG</text>`;
                break;
            case "medical":
                symSvg = `<line x1="15" y1="24" x2="33" y2="24" stroke="${innerColor}" stroke-width="3.4"/>
                          <line x1="24" y1="15" x2="24" y2="33" stroke="${innerColor}" stroke-width="3.4"/>`;
                break;
            case "checkpoint":
                symSvg = `<text x="24" y="28.5" text-anchor="middle" fill="${innerColor}" font-size="13" font-weight="800" font-family="Segoe UI,sans-serif">KT</text>`;
                break;
            case "hazard":
                symSvg = `<polygon points="24,13 35,32 13,32" fill="none" stroke="${innerColor}" stroke-width="2.2"/>
                          <text x="24" y="29" text-anchor="middle" fill="${innerColor}" font-size="12" font-weight="900">!</text>`;
                break;
            default:
                symSvg = `<circle cx="24" cy="24" r="5" fill="${innerColor}"/>`;
        }

        const headingSvg = item.showHeading
            ? `<div class="tcs-unit-heading" style="transform:translate(-50%,-50%) rotate(${Number(item.rotation || 0)}deg);">
                   <svg width="${sz + 30}" height="${sz + 30}" viewBox="0 0 80 80">
                       <line x1="40" y1="34" x2="40" y2="7" stroke="${innerColor}" stroke-width="3" stroke-linecap="round"/>
                       <polygon points="40,2 34,12 46,12" fill="${innerColor}"/>
                   </svg>
               </div>`
            : "";

        return `
            <div class="tcs-nato-marker ${isSelected ? "is-selected" : ""}">
                ${headingSvg}
                ${echMark ? `<div class="tcs-nato-echelon" style="color:${innerColor};">${echMark}</div>` : ""}
                <svg class="tcs-nato-svg" width="${sz}" height="${sz}" viewBox="0 0 48 48">${frameSvg}${symSvg}</svg>
                ${labelText ? `<div class="tcs-nato-label" style="border-color:${color};">${labelText}</div>` : ""}
            </div>
        `;
    }

    function createTacticalMapController(opts) {
        const L = window.L;
        const MGRS = window.TCS_MGRS;
        const data = window.TCS_CROATIA_MAP_DATA;
        const container = document.getElementById("tacticalMapContainer");
        if (!container || !L || !MGRS) {
            return { setServerState() {}, resize() {}, render() {}, onThemeChange() {} };
        }

        let tileBaseUrl = String(opts.tileBaseUrl || "https://localhost:3000").replace(/\/+$/, "");
        const getPermissions = opts.getPermissions || (() => ({ canEdit: true, isCommanderOrAdmin: false }));
        const onUpsertItem = opts.onUpsertItem || (() => {});
        const onDeleteItem = opts.onDeleteItem || (() => {});
        const onClearMap = opts.onClearMap || (() => {});
        const onTogglePermissions = opts.onTogglePermissions || (() => {});
        const onSharePngToChat = opts.onSharePngToChat || null;
        const onViewStateChange = typeof opts.onViewStateChange === "function" ? opts.onViewStateChange : null;
        const onConfirm = opts.onConfirm || ((msg) => Promise.resolve(window.confirm(msg)));
        const onAlert = opts.onAlert || ((msg) => Promise.resolve(window.alert(msg)));
        let isApplyingExternalView = false;

        const mapState = {
            items: [],
            allowAllEdit: true,
            updatedAt: null,
            baseStyle: "g-hybrid", // g-hybrid | g-sat | g-streets | g-terrain
            tool: "select",
            activeSymbol: "infantry",
            activeAffiliation: "friendly",
            activeDashed: false,
            selectedId: null,
            draftPoints: [],       // Array of [lon, lat]
            lastMeasurePoints: [],
            layers: {
                mgrsGrid: true,
                counties: false,
                military: true
            }
        };

        // Interaction / rebuild guard
        let suppressInspectorRebuildUntil = 0;

        // Undo stack
        const undoStack = [];
        function pushUndo(entry) {
            undoStack.push(entry);
            if (undoStack.length > 35) undoStack.shift();
            syncUndoButton();
        }
        function syncUndoButton() {
            const btn = document.getElementById("mapUndoBtn");
            if (btn) btn.disabled = undoStack.length === 0 || !getPermissions().canEdit;
        }
        function performUndo() {
            if (undoStack.length === 0 || !getPermissions().canEdit) return;
            const action = undoStack.pop();
            syncUndoButton();
            if (!action) return;
            if (action.type === "create" && action.nextItem) {
                if (mapState.selectedId === action.nextItem.id) mapState.selectedId = null;
                onDeleteItem(action.nextItem.id);
            } else if (action.type === "delete" && action.prevItem) {
                mapState.selectedId = action.prevItem.id;
                onUpsertItem(action.prevItem);
            } else if (action.type === "update" && action.prevItem) {
                mapState.selectedId = action.prevItem.id;
                onUpsertItem(action.prevItem);
            }
            syncInspectorPanel();
            renderTacticalItems();
        }

        // ==================== LEAFLET MAP INITIALIZATION ====================
        const map = L.map(container, {
            center: [44.75, 16.35],
            zoom: 7,
            minZoom: 5,
            maxZoom: 20,
            zoomControl: false,
            attributionControl: false,
            preferCanvas: false
        });

        L.control.scale({ position: "bottomleft", metric: true, imperial: false, maxWidth: 140 }).addTo(map);

        // Dual-source TileLayer: tries local TCS Server disk cache first; cleanly falls back to direct Google tiles (without CORS block) and offline Croatia vector basemap!
        let tileFailCount = 0;
        let tileOkCount = 0;
        const TcsDualTileLayer = L.TileLayer.extend({
            createTile(coords, done) {
                const tile = document.createElement("img");
                tile.alt = "";
                tile.setAttribute("role", "presentation");

                const styleKey = this.options.tcsStyle;
                const styleMeta = MAP_STYLES[styleKey] || MAP_STYLES["g-hybrid"];
                const sub = (coords.x + coords.y) & 3;
                const directUrl = `https://mt${sub}.google.com/vt/lyrs=${styleMeta.lyrs}${styleMeta.hl ? `&hl=${styleMeta.hl}` : ""}&x=${coords.x}&y=${coords.y}&z=${coords.z}`;
                const hasServer = Boolean(tileBaseUrl && /^https?:\/\//i.test(tileBaseUrl));
                const serverUrl = hasServer ? `${tileBaseUrl}/api/map-tiles/${styleKey}/${coords.z}/${coords.x}/${coords.y}` : "";

                let triedDirect = !hasServer;
                tile.onload = () => {
                    tileOkCount += 1;
                    tile.style.opacity = "1";
                    if (offlineBaseGroup && map.hasLayer(offlineBaseGroup)) {
                        try { map.removeLayer(offlineBaseGroup); } catch (_) {}
                    }
                    if (!mapState.layers.counties && countiesGroup && map.hasLayer(countiesGroup)) {
                        try { map.removeLayer(countiesGroup); } catch (_) {}
                    }
                    done(null, tile);
                };
                tile.onerror = () => {
                    if (!triedDirect) {
                        triedDirect = true;
                        // IMPORTANT: Google mt*.google.com does NOT send CORS headers — remove crossOrigin before direct fallback!
                        tile.removeAttribute("crossorigin");
                        tile.crossOrigin = null;
                        tile.src = directUrl;
                    } else {
                        tileFailCount += 1;
                        // Hide broken image icon so the built-in offline Croatia vector map underneath shines cleanly
                        tile.style.opacity = "0";
                        if (tileFailCount >= 4 && tileOkCount === 0) {
                            // Auto-reveal built-in offline Croatia vector map ONLY when running 100% offline with 0 loaded tiles
                            try {
                                if (offlineBaseGroup && !map.hasLayer(offlineBaseGroup)) offlineBaseGroup.addTo(map);
                                if (!mapState.layers.counties && countiesGroup && !map.hasLayer(countiesGroup)) countiesGroup.addTo(map);
                            } catch (_) {}
                        }
                        done(null, tile);
                    }
                };
                if (hasServer) {
                    tile.crossOrigin = "anonymous";
                    tile.src = serverUrl;
                } else {
                    tile.src = directUrl;
                }
                return tile;
            }
        });

        let activeTileLayer = null;
        const mgrsGridLayer = MGRS.createLeafletMgrsGridLayer(L);
        mgrsGridLayer.addTo(map);

        // Built-in 100% OFFLINE vector silhouette of Croatia + cities
        // Placed strictly BELOW tilePane (z-index 150 < 200) and ONLY shown when 0 raster tiles load (true offline mode)!
        const offlineBasePane = map.createPane("tcsOfflineBasePane");
        if (offlineBasePane) {
            offlineBasePane.style.zIndex = "150";
            offlineBasePane.style.pointerEvents = "none";
        }
        const offlineBaseGroup = L.layerGroup();
        if (data && Array.isArray(data.counties)) {
            data.counties.forEach((county) => {
                county.polygons.forEach((poly) => {
                    const rings = poly.map((ring) => ring.map((pt) => [pt[1], pt[0]]));
                    L.polygon(rings, {
                        pane: "tcsOfflineBasePane",
                        color: "#2f6b48",
                        weight: 1.0,
                        opacity: 0.65,
                        fillColor: "#14261c",
                        fillOpacity: 0.72,
                        interactive: false
                    }).addTo(offlineBaseGroup);
                });
            });
        }
        if (data && Array.isArray(data.cities)) {
            data.cities.slice(0, 18).forEach((city) => {
                L.circleMarker([city.lat, city.lon], {
                    pane: "tcsOfflineBasePane",
                    radius: city.capital ? 4.5 : 3,
                    color: "#86efac",
                    weight: 1.2,
                    fillColor: city.capital ? "#22c55e" : "#16a34a",
                    fillOpacity: 0.85,
                    interactive: false
                }).addTo(offlineBaseGroup);
            });
        }

        // Optional Croatia 21 counties vector overlay
        const countiesGroup = L.layerGroup();
        if (data && Array.isArray(data.counties)) {
            data.counties.forEach((county) => {
                county.polygons.forEach((poly) => {
                    const rings = poly.map((ring) => ring.map((pt) => [pt[1], pt[0]]));
                    const layer = L.polygon(rings, {
                        color: "#4ade80",
                        weight: 1.3,
                        opacity: 0.72,
                        fillColor: "#16a34a",
                        fillOpacity: 0.04,
                        interactive: false
                    });
                    countiesGroup.addLayer(layer);
                });
            });
        }

        // Optional Military sites layer (VP Slunj, ZB Zemunik, ZB Pleso, RL Lora...)
        const militaryGroup = L.layerGroup();
        if (data && Array.isArray(data.militarySites)) {
            data.militarySites.forEach((site) => {
                const m = L.marker([site.lat, site.lon], {
                    interactive: true,
                    icon: L.divIcon({
                        className: "tcs-mil-site-wrap",
                        html: `<div class="tcs-mil-site-pin" title="${escapeHtml(site.name)}"><span>◆</span> ${escapeHtml(site.code)}</div>`,
                        iconSize: [0, 0],
                        iconAnchor: [0, 0]
                    })
                });
                m.bindTooltip(site.name, { direction: "top", offset: [0, -8] });
                militaryGroup.addLayer(m);
            });
        }
        if (mapState.layers.military) militaryGroup.addTo(map);

        // Tactical overlay groups
        const itemsGroup = L.layerGroup().addTo(map);
        const handlesGroup = L.layerGroup().addTo(map);
        const draftGroup = L.layerGroup().addTo(map);

        function setBaseStyle(styleKey) {
            const safeKey = MAP_STYLES[styleKey] ? styleKey : "g-hybrid";
            mapState.baseStyle = safeKey;
            const meta = MAP_STYLES[safeKey];

            if (activeTileLayer) {
                map.removeLayer(activeTileLayer);
            }
            activeTileLayer = new TcsDualTileLayer("", {
                tcsStyle: safeKey,
                maxZoom: 20,
                maxNativeZoom: meta.maxZoom,
                keepBuffer: 3,
                updateWhenIdle: false
            });
            activeTileLayer.addTo(map);
            activeTileLayer.bringToBack();

            mgrsGridLayer.setContrast(meta.darkGrid);
            document.querySelectorAll("[data-map-style]").forEach((btn) => {
                btn.classList.toggle("active", btn.dataset.mapStyle === safeKey);
            });
            updateStatusReadout();
            emitCurrentViewState();
        }

        function getCurrentViewState() {
            const c = map.getCenter();
            return {
                center: [c.lat, c.lng],
                zoom: map.getZoom(),
                baseStyle: mapState.baseStyle,
                layers: {
                    mgrs: Boolean(mapState.layers.mgrsGrid),
                    military: Boolean(mapState.layers.military),
                    counties: Boolean(mapState.layers.counties)
                }
            };
        }

        function emitCurrentViewState() {
            if (!onViewStateChange || isApplyingExternalView) return;
            onViewStateChange(getCurrentViewState());
        }

        map.on("moveend zoomend", () => {
            emitCurrentViewState();
        });

        // ==================== RENDER TACTICAL ITEMS ====================

        function makeArrowheadMarker(latLngA, latLngB, color) {
            const pA = map.latLngToLayerPoint(latLngA);
            const pB = map.latLngToLayerPoint(latLngB);
            const angleDeg = Math.atan2(pB.y - pA.y, pB.x - pA.x) * RAD2DEG + 90;
            return L.marker(latLngB, {
                interactive: false,
                icon: L.divIcon({
                    className: "tcs-arrow-tip-wrap",
                    html: `<svg width="20" height="20" viewBox="0 0 20 20" style="transform:translate(-50%,-50%) rotate(${angleDeg}deg);">
                               <polygon points="10,1 3,17 10,13 17,17" fill="${color}" stroke="#0f172a" stroke-width="1"/>
                           </svg>`,
                    iconSize: [0, 0],
                    iconAnchor: [0, 0]
                })
            });
        }

        function renderTacticalItems() {
            itemsGroup.clearLayers();
            handlesGroup.clearLayers();
            const canEdit = getPermissions().canEdit;

            for (const item of mapState.items) {
                const isSel = item.id === mapState.selectedId;
                const aff = AFFILIATIONS[item.affiliation] || AFFILIATIONS.friendly;
                const strokeColor = isSel ? "#facc15" : aff.bright;

                if (item.kind === "unit") {
                    const marker = L.marker([item.lat, item.lon], {
                        draggable: canEdit && mapState.tool === "select",
                        zIndexOffset: isSel ? 900 : 400,
                        icon: L.divIcon({
                            className: "tcs-unit-icon-wrap",
                            html: buildUnitSvgHtml(item, isSel),
                            iconSize: [0, 0],
                            iconAnchor: [0, 0]
                        })
                    });
                    if (item.notes) {
                        marker.bindTooltip(`${item.label || ""}: ${item.notes}`, { direction: "top", offset: [0, -24] });
                    }
                    marker.on("click", (ev) => {
                        L.DomEvent.stopPropagation(ev);
                        if (mapState.tool !== "select") return;
                        mapState.selectedId = item.id;
                        syncInspectorPanel();
                        renderTacticalItems();
                    });
                    marker.on("dragstart", () => {
                        marker._origSnap = JSON.parse(JSON.stringify(item));
                    });
                    marker.on("dragend", () => {
                        const ll = marker.getLatLng();
                        item.lat = Math.round(ll.lat * 100000) / 100000;
                        item.lon = Math.round(ll.lng * 100000) / 100000;
                        if (marker._origSnap) {
                            pushUndo({ type: "update", prevItem: marker._origSnap, nextItem: JSON.parse(JSON.stringify(item)) });
                        }
                        onUpsertItem(item);
                        syncInspectorPanel();
                    });
                    itemsGroup.addLayer(marker);
                } else if (item.kind === "label") {
                    const marker = L.marker([item.lat, item.lon], {
                        draggable: canEdit && mapState.tool === "select",
                        zIndexOffset: isSel ? 850 : 350,
                        icon: L.divIcon({
                            className: "tcs-text-label-wrap",
                            html: `<div class="tcs-map-text-badge ${isSel ? "is-selected" : ""}" style="border-color:${strokeColor};">${escapeHtml(item.label || "Bilješka")}</div>`,
                            iconSize: [0, 0],
                            iconAnchor: [0, 0]
                        })
                    });
                    marker.on("click", (ev) => {
                        L.DomEvent.stopPropagation(ev);
                        if (mapState.tool !== "select") return;
                        mapState.selectedId = item.id;
                        syncInspectorPanel();
                        renderTacticalItems();
                    });
                    marker.on("dragstart", () => { marker._origSnap = JSON.parse(JSON.stringify(item)); });
                    marker.on("dragend", () => {
                        const ll = marker.getLatLng();
                        item.lat = Math.round(ll.lat * 100000) / 100000;
                        item.lon = Math.round(ll.lng * 100000) / 100000;
                        if (marker._origSnap) {
                            pushUndo({ type: "update", prevItem: marker._origSnap, nextItem: JSON.parse(JSON.stringify(item)) });
                        }
                        onUpsertItem(item);
                        syncInspectorPanel();
                    });
                    itemsGroup.addLayer(marker);
                } else if (item.kind === "circle") {
                    const radMeters = Math.max(100, (item.radiusKm || 15) * 1000);
                    const circle = L.circle([item.lat, item.lon], {
                        radius: radMeters,
                        color: strokeColor,
                        weight: isSel ? 3 : 2.2,
                        fillColor: aff.stroke,
                        fillOpacity: 0.2,
                        dashArray: item.dashed ? "8, 6" : null
                    });
                    circle.on("click", (ev) => {
                        L.DomEvent.stopPropagation(ev);
                        if (mapState.tool !== "select") return;
                        mapState.selectedId = item.id;
                        syncInspectorPanel();
                        renderTacticalItems();
                    });
                    itemsGroup.addLayer(circle);

                    // Center label
                    const cap = item.label ? `${item.label} (${formatDist(item.radiusKm || 15)})` : `Domet ${formatDist(item.radiusKm || 15)}`;
                    const centerLbl = L.marker([item.lat, item.lon], {
                        draggable: canEdit && isSel && mapState.tool === "select",
                        icon: L.divIcon({
                            className: "tcs-vec-lbl-wrap",
                            html: `<div class="tcs-vec-lbl ${isSel ? "is-selected" : ""}">${escapeHtml(cap)}</div>`,
                            iconSize: [0, 0],
                            iconAnchor: [0, 0]
                        })
                    });
                    centerLbl.on("click", (ev) => {
                        L.DomEvent.stopPropagation(ev);
                        if (mapState.tool !== "select") return;
                        mapState.selectedId = item.id;
                        syncInspectorPanel();
                        renderTacticalItems();
                    });
                    centerLbl.on("dragstart", () => { centerLbl._origSnap = JSON.parse(JSON.stringify(item)); });
                    centerLbl.on("dragend", () => {
                        const ll = centerLbl.getLatLng();
                        item.lat = Math.round(ll.lat * 100000) / 100000;
                        item.lon = Math.round(ll.lng * 100000) / 100000;
                        if (centerLbl._origSnap) {
                            pushUndo({ type: "update", prevItem: centerLbl._origSnap, nextItem: JSON.parse(JSON.stringify(item)) });
                        }
                        onUpsertItem(item);
                        syncInspectorPanel();
                        renderTacticalItems();
                    });
                    itemsGroup.addLayer(centerLbl);

                    // Draggable eastern rim handle when selected
                    if (isSel && canEdit && mapState.tool === "select") {
                        const dLon = (item.radiusKm || 15) / (111.32 * Math.cos(item.lat * DEG2RAD));
                        const rimHandle = L.marker([item.lat, item.lon + dLon], {
                            draggable: true,
                            zIndexOffset: 1000,
                            icon: L.divIcon({
                                className: "tcs-vertex-wrap",
                                html: `<div class="tcs-vertex-handle" title="Povuci za promjenu radijusa"></div>`,
                                iconSize: [14, 14],
                                iconAnchor: [7, 7]
                            })
                        });
                        rimHandle.on("dragstart", () => { rimHandle._origSnap = JSON.parse(JSON.stringify(item)); });
                        rimHandle.on("drag", () => {
                            const ll = rimHandle.getLatLng();
                            const km = Math.max(0.1, Math.min(300, haversineKm(item.lon, item.lat, ll.lng, ll.lat)));
                            circle.setRadius(km * 1000);
                            const radInput = document.getElementById("mapEditRadius");
                            if (radInput) radInput.value = String(Math.round(km * 100) / 100);
                        });
                        rimHandle.on("dragend", () => {
                            const ll = rimHandle.getLatLng();
                            item.radiusKm = Math.round(Math.max(0.1, Math.min(300, haversineKm(item.lon, item.lat, ll.lng, ll.lat))) * 100) / 100;
                            if (rimHandle._origSnap) {
                                pushUndo({ type: "update", prevItem: rimHandle._origSnap, nextItem: JSON.parse(JSON.stringify(item)) });
                            }
                            onUpsertItem(item);
                            syncInspectorPanel();
                            renderTacticalItems();
                        });
                        handlesGroup.addLayer(rimHandle);
                    }
                } else if (Array.isArray(item.points) && item.points.length >= 2) {
                    const latLngs = item.points.map((p) => [p[1], p[0]]);
                    let shape = null;

                    if (item.kind === "zone") {
                        shape = L.polygon(latLngs, {
                            color: strokeColor,
                            weight: isSel ? 3 : 2.2,
                            fillColor: aff.stroke,
                            fillOpacity: 0.22,
                            dashArray: item.dashed ? "8, 6" : null
                        });
                    } else {
                        shape = L.polyline(latLngs, {
                            color: strokeColor,
                            weight: isSel ? 4.2 : 3.2,
                            opacity: 0.95,
                            dashArray: item.dashed ? "10, 7" : null
                        });
                    }
                    shape.on("click", (ev) => {
                        L.DomEvent.stopPropagation(ev);
                        if (mapState.tool !== "select") return;
                        mapState.selectedId = item.id;
                        syncInspectorPanel();
                        renderTacticalItems();
                    });
                    itemsGroup.addLayer(shape);

                    if (item.kind === "arrow") {
                        const pPrev = latLngs[latLngs.length - 2];
                        const pLast = latLngs[latLngs.length - 1];
                        itemsGroup.addLayer(makeArrowheadMarker(pPrev, pLast, strokeColor));
                    }

                    if (item.label) {
                        const mid = item.kind === "zone"
                            ? [latLngs.reduce((s, p) => s + p[0], 0) / latLngs.length, latLngs.reduce((s, p) => s + p[1], 0) / latLngs.length]
                            : latLngs[Math.floor(latLngs.length / 2)];
                        const lblM = L.marker(mid, {
                            interactive: true,
                            icon: L.divIcon({
                                className: "tcs-vec-lbl-wrap",
                                html: `<div class="tcs-vec-lbl ${isSel ? "is-selected" : ""}">${escapeHtml(item.label)}</div>`,
                                iconSize: [0, 0],
                                iconAnchor: [0, 0]
                            })
                        });
                        lblM.on("click", (ev) => {
                            L.DomEvent.stopPropagation(ev);
                            if (mapState.tool !== "select") return;
                            mapState.selectedId = item.id;
                            syncInspectorPanel();
                            renderTacticalItems();
                        });
                        itemsGroup.addLayer(lblM);
                    }

                    // Draggable vertex handles when selected!
                    if (isSel && canEdit && mapState.tool === "select") {
                        item.points.forEach((pt, vIdx) => {
                            const vh = L.marker([pt[1], pt[0]], {
                                draggable: true,
                                zIndexOffset: 1000,
                                icon: L.divIcon({
                                    className: "tcs-vertex-wrap",
                                    html: `<div class="tcs-vertex-handle" title="Povuci vrh #${vIdx + 1}"></div>`,
                                    iconSize: [14, 14],
                                    iconAnchor: [7, 7]
                                })
                            });
                            vh.on("dragstart", () => { vh._origSnap = JSON.parse(JSON.stringify(item)); });
                            vh.on("drag", () => {
                                const ll = vh.getLatLng();
                                item.points[vIdx] = [Math.round(ll.lng * 100000) / 100000, Math.round(ll.lat * 100000) / 100000];
                                shape.setLatLngs(item.points.map((p) => [p[1], p[0]]));
                            });
                            vh.on("dragend", () => {
                                const ll = vh.getLatLng();
                                item.points[vIdx] = [Math.round(ll.lng * 100000) / 100000, Math.round(ll.lat * 100000) / 100000];
                                if (vh._origSnap) {
                                    pushUndo({ type: "update", prevItem: vh._origSnap, nextItem: JSON.parse(JSON.stringify(item)) });
                                }
                                onUpsertItem(item);
                                syncInspectorPanel();
                                renderTacticalItems();
                            });
                            handlesGroup.addLayer(vh);
                        });
                    }
                }
            }
            updateStatusReadout();
        }

        function renderDraftOverlay(hoverLatLng = null) {
            draftGroup.clearLayers();
            const activePts = mapState.draftPoints.length > 0
                ? mapState.draftPoints
                : mapState.lastMeasurePoints;
            if (activePts.length === 0) return;

            const isLive = mapState.draftPoints.length > 0;
            const isMeasure = mapState.tool === "measure" || !isLive;
            const geoPts = (isLive && hoverLatLng)
                ? [...activePts, [hoverLatLng.lng, hoverLatLng.lat]]
                : activePts;
            const latLngs = geoPts.map((p) => [p[1], p[0]]);

            const aff = AFFILIATIONS[mapState.activeAffiliation] || AFFILIATIONS.friendly;
            const color = isMeasure ? "#facc15" : aff.bright;

            if (!isMeasure && mapState.tool === "zone" && latLngs.length >= 3) {
                draftGroup.addLayer(L.polygon(latLngs, { color, weight: 2.5, dashArray: "6, 5", fillColor: aff.stroke, fillOpacity: 0.2, interactive: false }));
            } else if (latLngs.length >= 2) {
                draftGroup.addLayer(L.polyline(latLngs, { color, weight: 3, dashArray: "7, 5", interactive: false }));
            }

            if (!isMeasure && mapState.tool === "arrow" && latLngs.length >= 2) {
                draftGroup.addLayer(makeArrowheadMarker(latLngs[latLngs.length - 2], latLngs[latLngs.length - 1], color));
            }

            activePts.forEach((p) => {
                draftGroup.addLayer(L.circleMarker([p[1], p[0]], { radius: 4.5, color: "#0f172a", weight: 1.5, fillColor: color, fillOpacity: 1, interactive: false }));
            });

            if (geoPts.length >= 2 && (isMeasure || mapState.tool === "arrow" || mapState.tool === "line")) {
                let totalKm = 0;
                for (let i = 1; i < geoPts.length; i++) {
                    totalKm += haversineKm(geoPts[i - 1][0], geoPts[i - 1][1], geoPts[i][0], geoPts[i][1]);
                }
                const lastA = geoPts[geoPts.length - 2];
                const lastB = geoPts[geoPts.length - 1];
                const az = bearingDeg(lastA[0], lastA[1], lastB[0], lastB[1]);
                const tip = `${formatDist(totalKm)} • Az ${Math.round(az)}° (${cardinalFromDeg(az)})`;
                const endLL = latLngs[latLngs.length - 1];
                draftGroup.addLayer(L.marker(endLL, {
                    interactive: false,
                    icon: L.divIcon({
                        className: "tcs-measure-tip-wrap",
                        html: `<div class="tcs-measure-tip">${tip}</div>`,
                        iconSize: [0, 0],
                        iconAnchor: [-10, 24]
                    })
                }));
            }
        }

        function finishDraft() {
            const pts = mapState.draftPoints;
            if (mapState.tool === "measure") {
                if (pts.length >= 2) mapState.lastMeasurePoints = [...pts];
                mapState.draftPoints = [];
                renderDraftOverlay();
                return;
            }
            if (!getPermissions().canEdit) {
                mapState.draftPoints = [];
                renderDraftOverlay();
                return;
            }
            const minPts = mapState.tool === "zone" ? 3 : 2;
            if (pts.length >= minPts) {
                const newItem = {
                    id: `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
                    kind: mapState.tool,
                    affiliation: mapState.activeAffiliation,
                    label: mapState.tool === "arrow"
                        ? "Smjer kretanja"
                        : (mapState.tool === "zone" ? "Operativna zona" : "Linija"),
                    notes: "",
                    dashed: mapState.activeDashed,
                    points: pts.map((p) => [Math.round(p[0] * 100000) / 100000, Math.round(p[1] * 100000) / 100000])
                };
                mapState.selectedId = newItem.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(newItem)) });
                onUpsertItem(newItem);
            }
            mapState.draftPoints = [];
            renderDraftOverlay();
            syncInspectorPanel();
            renderTacticalItems();
        }

        function cancelDraft() {
            mapState.draftPoints = [];
            mapState.lastMeasurePoints = [];
            renderDraftOverlay();
        }

        // ==================== LEAFLET INTERACTION EVENTS ====================

        let lastCursorLatLng = null;

        map.on("mousemove", (e) => {
            lastCursorLatLng = e.latlng;
            updateCoordsReadout(e.latlng);
            if (mapState.draftPoints.length > 0) {
                renderDraftOverlay(e.latlng);
            }
        });

        map.on("zoomend", () => {
            syncZoomUI();
            renderTacticalItems();
        });

        map.on("click", (e) => {
            const { lat, lng } = e.latlng;
            const lon = Math.round(lng * 100000) / 100000;
            const latR = Math.round(lat * 100000) / 100000;

            if (mapState.tool === "select") {
                if (mapState.selectedId) {
                    mapState.selectedId = null;
                    syncInspectorPanel();
                    renderTacticalItems();
                }
                return;
            }

            if (mapState.tool === "measure") {
                mapState.lastMeasurePoints = [];
                mapState.draftPoints.push([lon, latR]);
                renderDraftOverlay();
                return;
            }

            if (!getPermissions().canEdit) {
                onAlert("Uređivanje taktičke karte trenutno je zaključano na Zapovjednika i Administratora.", "Ovlasti karte");
                return;
            }

            if (mapState.tool === "unit") {
                const symMeta = SYMBOL_MAP[mapState.activeSymbol] || SYMBOLS[0];
                const newItem = {
                    id: `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
                    kind: "unit",
                    symbol: mapState.activeSymbol,
                    echelon: "",
                    affiliation: mapState.activeAffiliation,
                    label: symMeta.short,
                    notes: "",
                    lon,
                    lat: latR,
                    rotation: 0,
                    scale: 1.0,
                    showHeading: false,
                    altitudeM: 0
                };
                mapState.selectedId = newItem.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(newItem)) });
                onUpsertItem(newItem);
                syncInspectorPanel();
                renderTacticalItems();
                return;
            }

            if (mapState.tool === "circle") {
                const z = map.getZoom();
                const autoRad = z >= 16 ? 0.25 : (z >= 13 ? 1.5 : (z >= 10 ? 8 : 25));
                const newItem = {
                    id: `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
                    kind: "circle",
                    affiliation: mapState.activeAffiliation,
                    label: "Zona djelovanja",
                    notes: "",
                    lon,
                    lat: latR,
                    radiusKm: autoRad,
                    dashed: mapState.activeDashed
                };
                mapState.selectedId = newItem.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(newItem)) });
                onUpsertItem(newItem);
                syncInspectorPanel();
                renderTacticalItems();
                return;
            }

            if (mapState.tool === "label") {
                const newItem = {
                    id: `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
                    kind: "label",
                    affiliation: mapState.activeAffiliation,
                    label: "Taktička oznaka",
                    notes: "",
                    lon,
                    lat: latR
                };
                mapState.selectedId = newItem.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(newItem)) });
                onUpsertItem(newItem);
                syncInspectorPanel();
                renderTacticalItems();
                return;
            }

            if (mapState.tool === "arrow" || mapState.tool === "line" || mapState.tool === "zone") {
                mapState.draftPoints.push([lon, latR]);
                renderDraftOverlay();
            }
        });

        map.on("dblclick", (e) => {
            if (mapState.draftPoints.length > 0) {
                L.DomEvent.stop(e);
                if (mapState.draftPoints.length > 2) mapState.draftPoints.pop();
                finishDraft();
            }
        });

        map.on("contextmenu", (e) => {
            if (mapState.draftPoints.length > 0) {
                L.DomEvent.stop(e);
                finishDraft();
            }
        });

        window.addEventListener("keydown", (e) => {
            const viewMap = document.getElementById("viewMap");
            if (!viewMap || !viewMap.classList.contains("active")) return;
            const tag = (document.activeElement?.tagName || "").toLowerCase();
            if (tag === "input" || tag === "textarea" || tag === "select") return;

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
                e.preventDefault();
                performUndo();
            } else if (e.key === "Escape") {
                if (mapState.draftPoints.length > 0 || mapState.lastMeasurePoints.length > 0) cancelDraft();
                else setTool("select");
            } else if (e.key === "Enter" && mapState.draftPoints.length > 0) {
                finishDraft();
            } else if ((e.key === "Delete" || e.key === "Backspace") && mapState.selectedId && getPermissions().canEdit) {
                const target = mapState.items.find((it) => it.id === mapState.selectedId);
                if (target) pushUndo({ type: "delete", prevItem: JSON.parse(JSON.stringify(target)) });
                onDeleteItem(mapState.selectedId);
                mapState.selectedId = null;
                syncInspectorPanel();
                renderTacticalItems();
            }
        });

        // ==================== OFFLINE REGION CACHE ====================

        async function cacheCurrentRegionOffline() {
            const style = mapState.baseStyle;
            const baseZ = Math.round(map.getZoom());
            const maxZ = (MAP_STYLES[style]?.maxZoom) || 20;
            const targetZs = [baseZ, Math.min(maxZ, baseZ + 1), Math.min(maxZ, baseZ + 2)];
            const b = map.getBounds();

            const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * (1 << z));
            const lat2y = (lat, z) => {
                const r = lat * DEG2RAD;
                return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * (1 << z));
            };

            const tiles = [];
            for (const z of new Set(targetZs)) {
                const n = 1 << z;
                const x0 = Math.max(0, lon2x(b.getWest(), z));
                const x1 = Math.min(n - 1, lon2x(b.getEast(), z));
                const y0 = Math.max(0, lat2y(b.getNorth(), z));
                const y1 = Math.min(n - 1, lat2y(b.getSouth(), z));
                for (let x = x0; x <= x1; x++) {
                    for (let y = y0; y <= y1; y++) {
                        tiles.push({ z, x, y });
                        if (tiles.length >= 200) break;
                    }
                    if (tiles.length >= 200) break;
                }
                if (tiles.length >= 200) break;
            }

            const btn = document.getElementById("mapCacheRegionBtn");
            const prevBtnHtml = btn ? btn.innerHTML : "";
            if (btn) { btn.disabled = true; btn.textContent = "Spremanje..."; }
            try {
                const resp = await fetch(`${tileBaseUrl}/api/map-tiles-prefetch`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ style, tiles })
                });
                const res = await resp.json();
                if (resp.ok && res?.ok) {
                    await onAlert(
                        `Spremljeno ${res.downloaded} pločica (${MAP_STYLES[style]?.label || style}) za ovo područje na TCS poslužitelj.\nUkupno u offline cacheu: ${res.count} pločica (${res.mb} MB).`,
                        "Offline cache karte"
                    );
                } else {
                    await onAlert("Preuzimanje pločica nije uspjelo (provjerite radi li nova verzija TCS Servera i ima li internet).", "Offline cache");
                }
            } catch (_) {
                await onAlert("Poslužitelj nije dostupan za spremanje offline cachea.", "Offline cache");
            } finally {
                if (btn) { btn.disabled = false; btn.innerHTML = prevBtnHtml || "Cache regiju"; }
            }
        }

        // ==================== CLEAN PNG SNAPSHOT (TILES + MGRS GRID + TACTICAL ITEMS) ====================

        function captureMapToCanvas() {
            const size = map.getSize();
            const out = document.createElement("canvas");
            out.width = size.x;
            out.height = size.y;
            const c = out.getContext("2d");
            c.fillStyle = "#0b1522";
            c.fillRect(0, 0, size.x, size.y);

            const mapRect = container.getBoundingClientRect();

            // 1. Draw visible Leaflet tile images
            const tileImgs = container.querySelectorAll(".leaflet-tile-pane img.leaflet-tile-loaded");
            tileImgs.forEach((img) => {
                try {
                    const r = img.getBoundingClientRect();
                    c.drawImage(img, r.left - mapRect.left, r.top - mapRect.top, r.width, r.height);
                } catch (_) {}
            });

            // 2. Draw MGRS grid canvas if enabled
            const gridCanvas = container.querySelector(".tcs-mgrs-grid-canvas");
            if (gridCanvas && mapState.layers.mgrsGrid) {
                try {
                    c.drawImage(gridCanvas, 0, 0, size.x, size.y);
                } catch (_) {}
            }

            // 3. Draw tactical items cleanly on top
            for (const item of mapState.items) {
                const aff = AFFILIATIONS[item.affiliation] || AFFILIATIONS.friendly;
                c.save();
                if (item.kind === "unit") {
                    const pt = map.latLngToContainerPoint([item.lat, item.lon]);
                    c.fillStyle = "rgba(15,23,42,0.9)";
                    c.strokeStyle = aff.bright;
                    c.lineWidth = 2.4;
                    c.beginPath();
                    c.roundRect(pt.x - 16, pt.y - 12, 32, 24, 4);
                    c.fill();
                    c.stroke();
                    c.font = "800 10px Segoe UI, sans-serif";
                    c.fillStyle = "#ffffff";
                    c.textAlign = "center";
                    c.textBaseline = "middle";
                    c.fillText(SYMBOL_MAP[item.symbol]?.short || "JED", pt.x, pt.y);
                    if (item.label) {
                        c.font = "700 10px Segoe UI, sans-serif";
                        c.fillStyle = "#f8fafc";
                        c.strokeStyle = "#0f172a";
                        c.lineWidth = 3;
                        c.strokeText(item.label, pt.x, pt.y + 22);
                        c.fillText(item.label, pt.x, pt.y + 22);
                    }
                } else if (item.kind === "circle") {
                    const pt = map.latLngToContainerPoint([item.lat, item.lon]);
                    const edge = map.latLngToContainerPoint([item.lat, item.lon + (item.radiusKm || 15) / (111.32 * Math.cos(item.lat * DEG2RAD))]);
                    const radPx = Math.abs(edge.x - pt.x);
                    c.beginPath();
                    c.arc(pt.x, pt.y, radPx, 0, Math.PI * 2);
                    c.fillStyle = aff.fill;
                    c.fill();
                    c.strokeStyle = aff.bright;
                    c.lineWidth = 2;
                    c.stroke();
                } else if (Array.isArray(item.points) && item.points.length >= 2) {
                    const pts = item.points.map((p) => map.latLngToContainerPoint([p[1], p[0]]));
                    c.beginPath();
                    pts.forEach((p, idx) => (idx === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
                    if (item.kind === "zone") {
                        c.closePath();
                        c.fillStyle = aff.fill;
                        c.fill();
                    }
                    c.strokeStyle = aff.bright;
                    c.lineWidth = 3;
                    c.stroke();
                }
                c.restore();
            }
            return out;
        }

        // ==================== UI BINDINGS & STATUS ====================

        function syncZoomUI() {
            const z = Math.round(map.getZoom());
            const slider = document.getElementById("mapZoomSlider");
            if (slider) slider.value = String(z);
            const lbl = document.getElementById("mapZoomLabel");
            if (lbl) lbl.textContent = `Z${z}`;
            updateCoordsReadout(lastCursorLatLng || map.getCenter());
        }

        let lastFormattedMgrs = "";
        let coordTargetMarker = null;
        let inspectorSearchQuery = "";
        let inspectorAffFilter = "all";

        function isMapEn() {
            return window.TCS_I18N?.getLang?.() === "en";
        }

        function updateCoordsReadout(latlng) {
            const coordEl = document.getElementById("mapCoordsReadout");
            if (!coordEl || !latlng) return;
            const mgrs = MGRS.latLonToMgrs(latlng.lat, latlng.lng, 4);
            lastFormattedMgrs = mgrs.formatted;
            const dmsLat = MGRS.formatDms(latlng.lat, "N", "S");
            const dmsLon = MGRS.formatDms(latlng.lng, "E", "W");
            coordEl.textContent = `MGRS ${mgrs.formatted}  |  ${dmsLat} ${dmsLon}  |  Z${Math.round(map.getZoom())}`;
        }

        async function copyCurrentMgrs() {
            if (!lastFormattedMgrs) {
                const c = map.getCenter();
                lastFormattedMgrs = MGRS.latLonToMgrs(c.lat, c.lng, 4).formatted;
            }
            const coordEl = document.getElementById("mapCoordsReadout");
            try {
                await navigator.clipboard.writeText(lastFormattedMgrs);
                if (coordEl) {
                    const prev = coordEl.textContent;
                    coordEl.classList.add("is-copied");
                    coordEl.textContent = isMapEn()
                        ? `✓ COPIED: ${lastFormattedMgrs}`
                        : `✓ KOPIRANO: ${lastFormattedMgrs}`;
                    setTimeout(() => {
                        coordEl.classList.remove("is-copied");
                        if (coordEl.textContent.startsWith("✓")) coordEl.textContent = prev;
                    }, 1600);
                }
            } catch (_) {}
        }

        function clearCoordTargetPin() {
            if (coordTargetMarker) {
                try { map.removeLayer(coordTargetMarker); } catch (_) {}
                coordTargetMarker = null;
            }
            const clearPinBtn = document.getElementById("mapMgrsClearPinBtn");
            if (clearPinBtn) clearPinBtn.style.display = "none";
        }

        function jumpToCoordinateString(rawInput) {
            if (!MGRS || typeof MGRS.parseCoordinateInput !== "function") return false;
            const parsed = MGRS.parseCoordinateInput(rawInput);
            if (!parsed) {
                onAlert(
                    isMapEn()
                        ? "Invalid coordinate format. Enter NATO MGRS (e.g. 33T WL 7245 6812) or decimal Lat, Lon (e.g. 45.815, 15.981)."
                        : "Neispravan format koordinata. Unesite NATO MGRS (npr. 33T WL 7245 6812) ili decimalno Lat, Lon (npr. 45.815, 15.981).",
                    isMapEn() ? "Coordinate Jump" : "Skok na koordinate"
                );
                return false;
            }
            clearCoordTargetPin();
            map.setView([parsed.lat, parsed.lon], Math.max(map.getZoom(), 15));
            const targetIcon = L.divIcon({
                className: "tcs-mgrs-target-icon",
                html: `<div class="tcs-mgrs-target-pin" title="${isMapEn() ? "Click for options / Right-click to remove pin" : "Klik za opcije / Desni klik za uklanjanje pina"}"><span></span></div>`,
                iconSize: [34, 34],
                iconAnchor: [17, 17]
            });
            const dmsLat = MGRS.formatDms(parsed.lat, "N", "S");
            const dmsLon = MGRS.formatDms(parsed.lon, "E", "W");
            const en = isMapEn();
            const popupEl = document.createElement("div");
            popupEl.className = "tcs-mgrs-popup-card";
            popupEl.innerHTML = `
                <strong style="color:#16a34a;">🎯 MGRS ${escapeHtml(parsed.mgrs)}</strong>
                <div>${escapeHtml(dmsLat)} ${escapeHtml(dmsLon)}</div>
                <small>${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)}</small>
                <div class="tcs-mgrs-popup-actions">
                    <button type="button" class="tcs-mgrs-popup-btn copy">📋 ${en ? "Copy" : "Kopiraj"}</button>
                    <button type="button" class="tcs-mgrs-popup-btn remove">✕ ${en ? "Remove pin" : "Ukloni pin"}</button>
                </div>
            `;
            popupEl.querySelector(".copy")?.addEventListener("click", () => {
                lastFormattedMgrs = parsed.mgrs;
                copyCurrentMgrs();
            });
            popupEl.querySelector(".remove")?.addEventListener("click", () => {
                clearCoordTargetPin();
            });

            coordTargetMarker = L.marker([parsed.lat, parsed.lon], { icon: targetIcon, interactive: true }).addTo(map);
            coordTargetMarker.on("contextmenu", (ev) => {
                L.DomEvent.preventDefault(ev);
                clearCoordTargetPin();
            });
            coordTargetMarker.bindPopup(popupEl).openPopup();

            const clearPinBtn = document.getElementById("mapMgrsClearPinBtn");
            if (clearPinBtn) clearPinBtn.style.display = "inline-flex";
            updateCoordsReadout({ lat: parsed.lat, lng: parsed.lon });
            return true;
        }

        function setTool(nextTool) {
            mapState.tool = nextTool;
            mapState.draftPoints = [];
            renderDraftOverlay();
            document.querySelectorAll("[data-map-tool]").forEach((btn) => {
                btn.classList.toggle("active", btn.dataset.mapTool === nextTool);
            });
            const symWrap = document.getElementById("mapSymbolPaletteWrap");
            const prevVis = symWrap ? symWrap.style.display : "";
            if (symWrap) symWrap.style.display = nextTool === "unit" ? "flex" : "none";

            const finishBtn = document.getElementById("mapFinishDraftBtn");
            if (finishBtn) finishBtn.style.display = ["arrow", "line", "zone", "measure"].includes(nextTool) ? "inline-flex" : "none";

            if (["arrow", "line", "zone", "measure"].includes(nextTool)) {
                map.doubleClickZoom.disable();
            } else {
                map.doubleClickZoom.enable();
            }
            container.style.cursor = nextTool === "select" ? "" : "crosshair";
            renderTacticalItems();
            updateStatusReadout();
            if (symWrap && symWrap.style.display !== prevVis) {
                setTimeout(() => map.invalidateSize(), 30);
            }
        }

        function setAffiliation(aff) {
            mapState.activeAffiliation = aff;
            document.querySelectorAll("[data-map-aff]").forEach((btn) => {
                btn.classList.toggle("active", btn.dataset.mapAff === aff);
            });
        }

        function setSymbol(sym) {
            mapState.activeSymbol = sym;
            document.querySelectorAll("[data-map-symbol]").forEach((btn) => {
                btn.classList.toggle("active", btn.dataset.mapSymbol === sym);
            });
        }

        function updateStatusReadout() {
            const hintEl = document.getElementById("mapToolHint");
            const en = isMapEn();
            if (hintEl) {
                const hints = en ? {
                    select: "Drag map to pan • Scroll to zoom to Z20 (~5 m) • Click or drag markers • Ctrl+Z undo • C copy MGRS",
                    unit: `Click map to place: ${SYMBOL_MAP[mapState.activeSymbol]?.label || "Unit"}`,
                    arrow: "Click direction points • Double-click, right-click or Enter to finish arrow",
                    line: "Click front/phase line points • Double-click, right-click or Enter to finish",
                    zone: "Click zone vertices (min 3 points) • Double-click or Enter to close polygon",
                    circle: "Click map for range circle • Drag outer yellow handle to adjust radius",
                    label: "Click map to place a tactical text label",
                    measure: "Click points to measure distance (m/km) & azimuth (°) • Enter keep • Esc clear"
                } : {
                    select: "Povuci kartu za kretanje • Kotačić za zoom do Z20 (~5 m) • Klikni/povuci oznaku • Ctrl+Z poništi • C kopiraj MGRS",
                    unit: `Kliknite na kartu za postavljanje: ${SYMBOL_MAP[mapState.activeSymbol]?.label || "Jedinica"} (${AFFILIATIONS[mapState.activeAffiliation]?.label})`,
                    arrow: "Klikajte točke smjera kretanja • Dvoklik, desni klik ili Enter za završetak strelice",
                    line: "Klikajte točke linije bojišnice / faze • Dvoklik, desni klik ili Enter za završetak",
                    zone: "Klikajte vrhove zone / sektora (min. 3 točke) • Dvoklik ili Enter za zatvaranje poligona",
                    circle: "Kliknite na kartu za kružnu zonu / domet • Rubni žuti krug možete povlačiti za promjenu radijusa",
                    label: "Kliknite na kartu za dodavanje tekstualne taktičke bilješke",
                    measure: "Klikajte točke za mjerenje udaljenosti (m/km) i azimuta (°) • Enter zadrži • Esc očisti"
                };
                hintEl.textContent = hints[mapState.tool] || "";
            }

            const countEl = document.getElementById("mapItemsCountBadge");
            if (countEl) countEl.textContent = en ? `${mapState.items.length} markers` : `${mapState.items.length} oznaka`;

            const perms = getPermissions();
            const permBtn = document.getElementById("mapTogglePermBtn");
            if (permBtn) {
                permBtn.style.display = "none";
            }
            const readOnlyPill = document.getElementById("mapReadOnlyBadge");
            if (readOnlyPill) readOnlyPill.style.display = !perms.canEdit ? "inline-flex" : "none";
            const clearBtn = document.getElementById("mapClearAllBtn");
            if (clearBtn) clearBtn.style.display = perms.isCommanderOrAdmin ? "inline-flex" : "none";
            syncUndoButton();
        }

        function syncInspectorPanel() {
            const box = document.getElementById("mapInspectorContent");
            if (!box) return;
            const item = mapState.items.find((it) => it.id === mapState.selectedId);
            const { canEdit } = getPermissions();

            if (!item) {
                const en = isMapEn();
                const q = inspectorSearchQuery.trim().toLowerCase();
                const filteredItems = mapState.items.slice().reverse().filter((it) => {
                    if (inspectorAffFilter !== "all" && it.affiliation !== inspectorAffFilter) return false;
                    if (!q) return true;
                    const hay = `${it.label || ""} ${it.notes || ""} ${it.author || ""} ${it.kind || ""} ${it.symbol || ""}`.toLowerCase();
                    return hay.includes(q);
                });

                const filterBarHtml = mapState.items.length > 0 ? `
                    <div class="tcc-map-insp-filters">
                        <input type="search" id="mapInspSearchInput" class="tcc-map-insp-search" value="${escapeHtml(inspectorSearchQuery)}" placeholder="${en ? "Filter markers..." : "Filtriraj oznake..."}" autocomplete="off">
                        <div class="tcc-map-insp-aff-dots">
                            <button type="button" class="tcc-map-aff-dot-btn ${inspectorAffFilter === "all" ? "active" : ""}" data-insp-aff="all" title="${en ? "All" : "Sve"}">${en ? "All" : "Sve"}</button>
                            <button type="button" class="tcc-map-aff-dot-btn ${inspectorAffFilter === "friendly" ? "active" : ""}" data-insp-aff="friendly" title="${en ? "Friendly" : "Plavi"}"><i style="background:#2563eb;"></i></button>
                            <button type="button" class="tcc-map-aff-dot-btn ${inspectorAffFilter === "hostile" ? "active" : ""}" data-insp-aff="hostile" title="${en ? "Hostile" : "Crveni"}"><i style="background:#dc2626;"></i></button>
                            <button type="button" class="tcc-map-aff-dot-btn ${inspectorAffFilter === "neutral" ? "active" : ""}" data-insp-aff="neutral" title="${en ? "Neutral" : "Zeleni"}"><i style="background:#16a34a;"></i></button>
                            <button type="button" class="tcc-map-aff-dot-btn ${inspectorAffFilter === "unknown" ? "active" : ""}" data-insp-aff="unknown" title="${en ? "Unknown" : "Žuti"}"><i style="background:#d97706;"></i></button>
                        </div>
                    </div>
                ` : "";

                const kindNames = en
                    ? { unit: "Unit", arrow: "Direction", line: "Line", zone: "Zone", circle: "Range", label: "Label" }
                    : { unit: "Jedinica", arrow: "Smjer", line: "Linija", zone: "Zona", circle: "Krug", label: "Bilješka" };

                const listHtml = mapState.items.length === 0
                    ? (en
                        ? `<div class="tcc-map-empty-hint">Map is empty.<br>Select a tool above (Unit, Direction, Zone...) and click on the map.<br><br><strong>MGRS / UTM Grid</strong> automatically displays zones <b>33T / 34T</b> and metric squares (100 km → 10 km → 1 km → 100 m).</div>`
                        : `<div class="tcc-map-empty-hint">Karta je prazna.<br>Odaberite alat gore (Jedinica, Smjer, Zona...) i kliknite na kartu.<br><br><strong>MGRS / UTM Grid</strong> automatski prikazuje zone <b>33T / 34T</b> i metričke kvadrate (100 km → 10 km → 1 km → 100 m).</div>`)
                    : (filteredItems.length === 0
                        ? `<div class="tcc-map-empty-hint">${en ? "No markers match the filter." : "Nema oznaka za odabrani filtar."}</div>`
                        : `<div class="tcc-map-items-list">${filteredItems.map((it) => {
                            const aff = AFFILIATIONS[it.affiliation] || AFFILIATIONS.friendly;
                            const kLabel = it.kind === "unit" ? (SYMBOL_MAP[it.symbol]?.label || kindNames.unit) : (kindNames[it.kind] || it.kind);
                            return `
                                <button type="button" class="tcc-map-list-row" data-select-item="${it.id}">
                                    <span class="tcc-map-list-dot" style="background:${aff.stroke};"></span>
                                    <span class="tcc-map-list-text">
                                        <strong>${escapeHtml(it.label || kLabel)}</strong>
                                        <small>${escapeHtml(kLabel)} • ${escapeHtml(it.author || "")}</small>
                                    </span>
                                </button>`;
                        }).join("")}</div>`);

                box.innerHTML = `<div class="tcc-map-insp-section-title">${en ? "ACTIVE MARKERS" : "AKTIVNE OZNAKE"} (${mapState.items.length})</div>${filterBarHtml}${listHtml}`;

                const searchInp = box.querySelector("#mapInspSearchInput");
                if (searchInp) {
                    searchInp.addEventListener("input", (e) => {
                        inspectorSearchQuery = e.target.value || "";
                        const pos = e.target.selectionStart || inspectorSearchQuery.length;
                        syncInspectorPanel();
                        const nextInp = document.getElementById("mapInspSearchInput");
                        if (nextInp) {
                            nextInp.focus();
                            try { nextInp.setSelectionRange(pos, pos); } catch (_) {}
                        }
                    });
                }
                box.querySelectorAll("[data-insp-aff]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        inspectorAffFilter = btn.dataset.inspAff || "all";
                        syncInspectorPanel();
                    });
                });
                box.querySelectorAll("[data-select-item]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        const target = mapState.items.find((x) => x.id === btn.dataset.selectItem);
                        if (!target) return;
                        mapState.selectedId = target.id;
                        if (typeof target.lon === "number" && typeof target.lat === "number") {
                            map.panTo([target.lat, target.lon]);
                        } else if (Array.isArray(target.points) && target.points.length > 0) {
                            map.panTo([target.points[0][1], target.points[0][0]]);
                        }
                        syncInspectorPanel();
                        renderTacticalItems();
                    });
                });
                return;
            }

            const dis = canEdit ? "" : "disabled";
            const unitExtra = item.kind === "unit" ? `
                <label class="tcc-map-field">
                    <span>Simbol</span>
                    <select id="mapEditSymbol" ${dis}>
                        ${SYMBOLS.map((s) => `<option value="${s.id}" ${s.id === item.symbol ? "selected" : ""}>${s.label}</option>`).join("")}
                    </select>
                </label>
                <label class="tcc-map-field">
                    <span>Razina postrojbe (NATO)</span>
                    <select id="mapEditEchelon" ${dis}>
                        ${ECHELONS.map((e) => `<option value="${e.id}" ${e.id === (item.echelon || "") ? "selected" : ""}>${e.label}</option>`).join("")}
                    </select>
                </label>
                <label class="tcc-map-field">
                    <span>Smjer / Azimut (<strong id="mapEditRotVal">${item.rotation || 0}° ${cardinalFromDeg(item.rotation || 0)}</strong>)</span>
                    <input type="range" id="mapEditRotation" min="0" max="355" step="5" value="${item.rotation || 0}" ${dis}>
                </label>
                <label class="tcc-map-check-row">
                    <input type="checkbox" id="mapEditShowHeading" ${item.showHeading ? "checked" : ""} ${dis}>
                    <span>Prikaži strelicu smjera</span>
                </label>
                <label class="tcc-map-field">
                    <span>Veličina ikone (<strong id="mapEditScaleVal">${(item.scale || 1).toFixed(1)}×</strong>)</span>
                    <input type="range" id="mapEditScale" min="0.7" max="1.7" step="0.1" value="${item.scale || 1.0}" ${dis}>
                </label>
            ` : "";

            const circleExtra = item.kind === "circle" ? `
                <label class="tcc-map-field">
                    <span>Radijus zone (km, min 0.1)</span>
                    <input type="number" id="mapEditRadius" min="0.1" max="300" step="any" value="${item.radiusKm || 15}" ${dis}>
                </label>
            ` : "";

            const dashedExtra = ["arrow", "line", "zone", "circle"].includes(item.kind) ? `
                <label class="tcc-map-check-row">
                    <input type="checkbox" id="mapEditDashed" ${item.dashed ? "checked" : ""} ${dis}>
                    <span>Isprekidana linija (planirano)</span>
                </label>
            ` : "";

            let metricsHtml = "";
            if (typeof item.lon === "number" && typeof item.lat === "number") {
                const m = MGRS.latLonToMgrs(item.lat, item.lon, 4);
                metricsHtml = `
                    <div><strong>MGRS:</strong> ${m.formatted}</div>
                    <div><strong>WGS84:</strong> ${item.lat.toFixed(5)}°N, ${item.lon.toFixed(5)}°E</div>`;
            } else if (Array.isArray(item.points) && item.points.length >= 2) {
                let lenKm = 0;
                for (let i = 1; i < item.points.length; i++) {
                    lenKm += haversineKm(item.points[i - 1][0], item.points[i - 1][1], item.points[i][0], item.points[i][1]);
                }
                metricsHtml = item.kind === "zone"
                    ? `<div><strong>Površina:</strong> ${polygonAreaKm2(item.points).toFixed(2)} km² (${item.points.length} vrhova)</div>`
                    : `<div><strong>Duljina:</strong> ${formatDist(lenKm)} (${item.points.length} točaka)</div>`;
            }

            box.innerHTML = `
                <div class="tcc-map-insp-head-row">
                    <span class="tcc-map-insp-section-title">UREĐIVANJE OZNAKE</span>
                    <button type="button" id="mapDeselectBtn" class="tcc-map-mini-btn">← Popis</button>
                </div>
                <label class="tcc-map-field">
                    <span>Naziv / Oznaka</span>
                    <input type="text" id="mapEditLabel" maxlength="80" value="${escapeHtml(item.label || "")}" placeholder="npr. 1.MB Tigrovi" ${dis}>
                </label>
                <label class="tcc-map-field">
                    <span>Pripadnost (Boja)</span>
                    <select id="mapEditAff" ${dis}>
                        ${Object.entries(AFFILIATIONS).map(([k, v]) => `<option value="${k}" ${k === item.affiliation ? "selected" : ""}>${v.label}</option>`).join("")}
                    </select>
                </label>
                ${unitExtra}
                ${circleExtra}
                ${dashedExtra}
                <label class="tcc-map-field">
                    <span>Taktička bilješka</span>
                    <textarea id="mapEditNotes" rows="2" maxlength="300" placeholder="Snaga, zadaća, pozivni znak..." ${dis}>${escapeHtml(item.notes || "")}</textarea>
                </label>
                <div class="tcc-map-meta-box">
                    ${metricsHtml}
                    <div><strong>Dodao:</strong> ${escapeHtml(item.author || "Operater")} (${escapeHtml(item.time || "")})</div>
                </div>
                ${canEdit ? `
                    <div class="tcc-map-insp-actions">
                        <button type="button" id="mapSaveEditBtn" class="tcc-map-insp-btn save">Spremi</button>
                        <button type="button" id="mapDuplicateSelectedBtn" class="tcc-map-insp-btn copy" title="Dupliciraj oznaku">Kopiraj</button>
                        <button type="button" id="mapDeleteSelectedBtn" class="tcc-map-insp-btn delete">Obriši</button>
                    </div>
                ` : `<div class="tcc-map-empty-hint">Samo pregled (uređivanje zaključano).</div>`}
            `;

            document.getElementById("mapDeselectBtn")?.addEventListener("click", () => {
                mapState.selectedId = null;
                syncInspectorPanel();
                renderTacticalItems();
            });

            let beforeEditSnap = JSON.parse(JSON.stringify(item));
            const applyLiveEdit = (persist = false, fromRotation = false) => {
                if (!canEdit) return;
                item.label = (document.getElementById("mapEditLabel")?.value || "").trim().slice(0, 80);
                item.affiliation = document.getElementById("mapEditAff")?.value || item.affiliation;
                item.notes = (document.getElementById("mapEditNotes")?.value || "").trim().slice(0, 300);
                if (item.kind === "unit") {
                    item.symbol = document.getElementById("mapEditSymbol")?.value || item.symbol;
                    item.echelon = document.getElementById("mapEditEchelon")?.value || "";
                    item.rotation = Number(document.getElementById("mapEditRotation")?.value || 0);
                    if (fromRotation) {
                        const chk = document.getElementById("mapEditShowHeading");
                        if (chk && !chk.checked) chk.checked = true;
                    }
                    item.showHeading = Boolean(document.getElementById("mapEditShowHeading")?.checked);
                    item.scale = Number(document.getElementById("mapEditScale")?.value || 1);
                    const rv = document.getElementById("mapEditRotVal");
                    if (rv) rv.textContent = `${item.rotation}° ${cardinalFromDeg(item.rotation)}`;
                    const sv = document.getElementById("mapEditScaleVal");
                    if (sv) sv.textContent = `${item.scale.toFixed(1)}×`;
                }
                if (item.kind === "circle") {
                    const parsedRad = Number(String(document.getElementById("mapEditRadius")?.value || "15").replace(",", "."));
                    if (Number.isFinite(parsedRad)) {
                        item.radiusKm = Math.round(Math.max(0.1, Math.min(300, parsedRad)) * 100) / 100;
                    }
                }
                if (["arrow", "line", "zone", "circle"].includes(item.kind)) {
                    item.dashed = Boolean(document.getElementById("mapEditDashed")?.checked);
                }
                renderTacticalItems();
                if (persist) {
                    const nextSnap = JSON.parse(JSON.stringify(item));
                    if (JSON.stringify(beforeEditSnap) !== JSON.stringify(nextSnap)) {
                        pushUndo({ type: "update", prevItem: beforeEditSnap, nextItem: nextSnap });
                        beforeEditSnap = nextSnap;
                    }
                    suppressInspectorRebuildUntil = Date.now() + 600;
                    onUpsertItem(item);
                }
            };

            ["mapEditLabel", "mapEditNotes"].forEach((id) => {
                const el = document.getElementById(id);
                el?.addEventListener("input", () => applyLiveEdit(false));
                el?.addEventListener("change", () => applyLiveEdit(true));
            });
            ["mapEditAff", "mapEditSymbol", "mapEditEchelon", "mapEditShowHeading", "mapEditDashed", "mapEditRadius"].forEach((id) => {
                document.getElementById(id)?.addEventListener("change", () => applyLiveEdit(true));
            });
            document.getElementById("mapEditRotation")?.addEventListener("input", () => applyLiveEdit(false, true));
            document.getElementById("mapEditRotation")?.addEventListener("change", () => applyLiveEdit(true, true));
            document.getElementById("mapEditScale")?.addEventListener("input", () => applyLiveEdit(false));
            document.getElementById("mapEditScale")?.addEventListener("change", () => applyLiveEdit(true));

            document.getElementById("mapSaveEditBtn")?.addEventListener("click", () => {
                applyLiveEdit(true);
                const btn = document.getElementById("mapSaveEditBtn");
                if (btn) {
                    btn.textContent = "✓ Spremljeno";
                    setTimeout(() => { if (btn) btn.textContent = "Spremi"; }, 900);
                }
            });

            document.getElementById("mapDuplicateSelectedBtn")?.addEventListener("click", () => {
                const clone = JSON.parse(JSON.stringify(item));
                clone.id = `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
                const off = 0.08 / Math.pow(2, Math.max(0, map.getZoom() - 7));
                if (typeof clone.lon === "number") {
                    clone.lon += off;
                    clone.lat -= off * 0.6;
                } else if (Array.isArray(clone.points)) {
                    clone.points = clone.points.map((p) => [p[0] + off, p[1] - off * 0.6]);
                }
                mapState.selectedId = clone.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(clone)) });
                onUpsertItem(clone);
                syncInspectorPanel();
                renderTacticalItems();
            });

            document.getElementById("mapDeleteSelectedBtn")?.addEventListener("click", () => {
                const delId = item.id;
                pushUndo({ type: "delete", prevItem: JSON.parse(JSON.stringify(item)) });
                mapState.selectedId = null;
                onDeleteItem(delId);
                syncInspectorPanel();
                renderTacticalItems();
            });
        }

        function populateJumpLocations() {
            const sel = document.getElementById("mapJumpSelect");
            if (!sel || !data) return;
            sel.innerHTML = [
                `<option value="">📍 Skok na lokaciju...</option>`,
                `<option value="fit">🇭🇷 Cijela Republika Hrvatska</option>`,
                `<optgroup label="Vojne lokacije i poligoni">`,
                ...(data.militarySites || []).map((s) => `<option value="loc:${s.lat}:${s.lon}:15">${escapeHtml(s.name)}</option>`),
                `</optgroup>`,
                `<optgroup label="Veći gradovi">`,
                ...(data.cities || []).filter((c) => c.tier === 1).map((c) => `<option value="loc:${c.lat}:${c.lon}:13">${escapeHtml(c.name)}</option>`),
                `</optgroup>`,
                `<optgroup label="Ostali gradovi">`,
                ...(data.cities || []).filter((c) => c.tier === 2).map((c) => `<option value="loc:${c.lat}:${c.lon}:13">${escapeHtml(c.name)}</option>`),
                `</optgroup>`
            ].join("");
            sel.addEventListener("change", () => {
                const val = sel.value;
                if (!val) return;
                if (val === "fit") {
                    map.setView([44.75, 16.35], 7);
                } else if (val.startsWith("loc:")) {
                    const parts = val.split(":");
                    map.setView([Number(parts[1]), Number(parts[2])], Number(parts[3]) || 14);
                }
                sel.value = "";
            });
        }

        function bindToolbarEvents() {
            const symWrap = document.getElementById("mapSymbolPaletteWrap");
            if (symWrap) {
                symWrap.innerHTML = SYMBOLS.map((s) => `
                    <button type="button" class="tcc-map-sym-btn ${s.id === mapState.activeSymbol ? "active" : ""}" data-map-symbol="${s.id}" title="${s.label}">
                        <strong>${s.short}</strong>
                        <span>${s.label.split(" / ")[0]}</span>
                    </button>
                `).join("");
                symWrap.querySelectorAll("[data-map-symbol]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        setSymbol(btn.dataset.mapSymbol);
                        updateStatusReadout();
                    });
                });
            }

            populateJumpLocations();

            document.querySelectorAll("[data-map-style]").forEach((btn) => {
                btn.addEventListener("click", () => setBaseStyle(btn.dataset.mapStyle));
            });

            document.querySelectorAll("[data-map-tool]").forEach((btn) => {
                btn.addEventListener("click", () => setTool(btn.dataset.mapTool));
            });

            document.querySelectorAll("[data-map-aff]").forEach((btn) => {
                btn.addEventListener("click", () => {
                    setAffiliation(btn.dataset.mapAff);
                    updateStatusReadout();
                });
            });

            document.getElementById("layerMgrsGridChk")?.addEventListener("change", (e) => {
                mapState.layers.mgrsGrid = Boolean(e.target.checked);
                mgrsGridLayer.setEnabled(mapState.layers.mgrsGrid);
                emitCurrentViewState();
            });

            document.getElementById("layerCountiesChk")?.addEventListener("change", (e) => {
                mapState.layers.counties = Boolean(e.target.checked);
                if (mapState.layers.counties) countiesGroup.addTo(map);
                else map.removeLayer(countiesGroup);
                emitCurrentViewState();
            });

            document.getElementById("layerMilitaryChk")?.addEventListener("change", (e) => {
                mapState.layers.military = Boolean(e.target.checked);
                if (mapState.layers.military) militaryGroup.addTo(map);
                else map.removeLayer(militaryGroup);
                emitCurrentViewState();
            });

            document.getElementById("mapDashedToggle")?.addEventListener("change", (e) => {
                mapState.activeDashed = Boolean(e.target.checked);
            });

            document.getElementById("mapFinishDraftBtn")?.addEventListener("click", finishDraft);
            document.getElementById("mapUndoBtn")?.addEventListener("click", performUndo);
            document.getElementById("mapCacheRegionBtn")?.addEventListener("click", cacheCurrentRegionOffline);
            document.getElementById("mapZoomInBtn")?.addEventListener("click", () => map.zoomIn());
            document.getElementById("mapZoomOutBtn")?.addEventListener("click", () => map.zoomOut());
            document.getElementById("mapFitBtn")?.addEventListener("click", () => map.setView([44.75, 16.35], 7));
            document.getElementById("mapMaxZoomBtn")?.addEventListener("click", () => map.setZoom(18));

            document.getElementById("mapZoomSlider")?.addEventListener("input", (e) => {
                map.setZoom(Number(e.target.value));
            });

            document.getElementById("mapTogglePermBtn")?.addEventListener("click", () => {
                onTogglePermissions(!mapState.allowAllEdit);
            });

            document.getElementById("mapClearAllBtn")?.addEventListener("click", async () => {
                if (mapState.items.length === 0) return;
                const ok = await onConfirm("Ukloniti sve taktičke oznake s karte za sve korisnike?", "Čišćenje karte");
                if (ok) {
                    mapState.selectedId = null;
                    undoStack.length = 0;
                    syncUndoButton();
                    onClearMap();
                    syncInspectorPanel();
                    renderTacticalItems();
                }
            });

            document.getElementById("mapExportPngBtn")?.addEventListener("click", () => {
                const snapCanvas = captureMapToCanvas();
                const a = document.createElement("a");
                a.href = snapCanvas.toDataURL("image/png");
                a.download = `TCS-Karta-RH-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.png`;
                document.body.appendChild(a);
                a.click();
                a.remove();
            });

            document.getElementById("mapShareToChatBtn")?.addEventListener("click", async () => {
                if (typeof onSharePngToChat !== "function") return;
                const snapCanvas = captureMapToCanvas();
                const blob = await new Promise((resolve) => snapCanvas.toBlob(resolve, "image/png"));
                if (blob) onSharePngToChat(blob);
            });

            document.getElementById("mapCoordsReadout")?.addEventListener("click", copyCurrentMgrs);

            document.getElementById("mapMgrsJumpForm")?.addEventListener("submit", (e) => {
                e.preventDefault();
                const inp = document.getElementById("mapMgrsJumpInput");
                if (!inp) return;
                if (jumpToCoordinateString(inp.value)) {
                    inp.blur();
                }
            });

            document.getElementById("mapMgrsClearPinBtn")?.addEventListener("click", () => {
                clearCoordTargetPin();
                const inp = document.getElementById("mapMgrsJumpInput");
                if (inp) inp.value = "";
            });

            document.addEventListener("keydown", (e) => {
                const activeTag = (document.activeElement?.tagName || "").toUpperCase();
                if (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT") return;
                const mapViewActive = document.getElementById("viewMap")?.classList.contains("active");
                if (!mapViewActive) return;
                if (e.key === "Escape" && coordTargetMarker) {
                    clearCoordTargetPin();
                } else if ((e.key === "c" || e.key === "C") && !e.ctrlKey && !e.metaKey && !e.altKey) {
                    copyCurrentMgrs();
                }
            });
        }

        bindToolbarEvents();
        setBaseStyle("g-hybrid");
        setTool("select");
        setAffiliation("friendly");
        syncZoomUI();
        updateCoordsReadout(map.getCenter());

        let resizeRafId = null;
        let resizeSettleTimer = null;
        function performMapResize() {
            if (!container || container.clientWidth < 10 || container.clientHeight < 10) return;
            map.invalidateSize({ animate: false, pan: false });
            mgrsGridLayer._redraw();
        }
        function scheduleMapResize() {
            if (!resizeRafId) {
                resizeRafId = requestAnimationFrame(() => {
                    resizeRafId = null;
                    performMapResize();
                });
            }
            clearTimeout(resizeSettleTimer);
            resizeSettleTimer = setTimeout(performMapResize, 220);
        }

        if (typeof ResizeObserver === "function") {
            const mapResizeObserver = new ResizeObserver(() => {
                scheduleMapResize();
            });
            mapResizeObserver.observe(container);
        }
        window.addEventListener("resize", scheduleMapResize);

        return {
            refreshLanguage() {
                updateStatusReadout();
                syncInspectorPanel();
            },
            jumpToCoordinate: jumpToCoordinateString,
            setServerState(serverMap) {
                if (!serverMap || typeof serverMap !== "object") return;
                const prevSelectedId = mapState.selectedId;
                mapState.items = Array.isArray(serverMap.items) ? serverMap.items.map((x) => ({ ...x })) : [];
                if (typeof serverMap.allowAllEdit === "boolean") mapState.allowAllEdit = serverMap.allowAllEdit;
                mapState.updatedAt = serverMap.updatedAt || null;
                if (mapState.selectedId && !mapState.items.some((it) => it.id === mapState.selectedId)) {
                    mapState.selectedId = null;
                }
                const inspBox = document.getElementById("mapInspectorContent");
                const isEditingSameItem =
                    Boolean(mapState.selectedId) &&
                    mapState.selectedId === prevSelectedId &&
                    (
                        Date.now() < suppressInspectorRebuildUntil ||
                        Boolean(inspBox && document.activeElement && inspBox.contains(document.activeElement))
                    );
                if (!isEditingSameItem) {
                    syncInspectorPanel();
                }
                renderTacticalItems();
            },
            resize() {
                scheduleMapResize();
            },
            fitCroatia() {
                map.setView([44.75, 16.35], 7);
            },
            render() {
                renderTacticalItems();
                mgrsGridLayer._redraw();
            },
            onThemeChange() {
                mgrsGridLayer._redraw();
            },
            setTileBaseUrl(nextUrl) {
                if (nextUrl && /^https?:\/\//i.test(String(nextUrl))) {
                    const normalized = String(nextUrl).replace(/\/+$/, "");
                    const changed = normalized !== tileBaseUrl;
                    tileBaseUrl = normalized;
                    tileFailCount = 0;
                    tileOkCount = 0;
                    if (changed || !activeTileLayer) {
                        setBaseStyle(mapState.baseStyle);
                    } else if (activeTileLayer && typeof activeTileLayer.redraw === "function") {
                        activeTileLayer.redraw();
                    }
                    scheduleMapResize();
                }
            },
            getViewState() {
                return getCurrentViewState();
            },
            applyViewState(vs, { followCamera = true } = {}) {
                if (!vs || typeof vs !== "object") return;
                isApplyingExternalView = true;
                try {
                    if (vs.baseStyle && MAP_STYLES[vs.baseStyle] && vs.baseStyle !== mapState.baseStyle) {
                        setBaseStyle(vs.baseStyle);
                    }
                    if (vs.layers && typeof vs.layers === "object") {
                        const mgrsEl = document.getElementById("layerMgrsGridChk");
                        const milEl = document.getElementById("layerMilitaryChk");
                        const cntEl = document.getElementById("layerCountiesChk");
                        if (typeof vs.layers.mgrs === "boolean" && mapState.layers.mgrsGrid !== vs.layers.mgrs) {
                            mapState.layers.mgrsGrid = vs.layers.mgrs;
                            if (mgrsEl) mgrsEl.checked = vs.layers.mgrs;
                            mgrsGridLayer.setEnabled(vs.layers.mgrs);
                        }
                        if (typeof vs.layers.military === "boolean" && mapState.layers.military !== vs.layers.military) {
                            mapState.layers.military = vs.layers.military;
                            if (milEl) milEl.checked = vs.layers.military;
                            if (vs.layers.military) militaryGroup.addTo(map);
                            else map.removeLayer(militaryGroup);
                        }
                        if (typeof vs.layers.counties === "boolean" && mapState.layers.counties !== vs.layers.counties) {
                            mapState.layers.counties = vs.layers.counties;
                            if (cntEl) cntEl.checked = vs.layers.counties;
                            if (vs.layers.counties) countiesGroup.addTo(map);
                            else map.removeLayer(countiesGroup);
                        }
                    }
                    if (followCamera && Array.isArray(vs.center) && vs.center.length === 2 && Number.isFinite(vs.zoom)) {
                        map.setView(vs.center, vs.zoom, { animate: false });
                        syncZoomUI();
                        mgrsGridLayer._redraw();
                    }
                } finally {
                    setTimeout(() => {
                        isApplyingExternalView = false;
                    }, 80);
                }
            }
        };
    }

    window.createTacticalMapController = createTacticalMapController;
})();
