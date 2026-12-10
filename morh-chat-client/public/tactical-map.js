/* Tactical Chat System (TCS) — Offline/Hybrid 2D & 3D Satellite Tactical Map of Croatia
 * Features:
 *  - Base map modes: Vektor (100% offline), Satelit (Esri World Imagery + LAN disk cache), Hibrid (Satelit + HR slojevi), Topo
 *  - Exact Web Mercator (EPSG:3857) alignment with 21 Croatian counties, cities, military bases, highways, rivers
 *  - Maximum tactical zoom up to 1200x (Tile Z18 / 10 m scale bar — building & runway detail!)
 *  - True 3D perspective tilt & 360° camera rotation working on BOTH Satellite imagery and Vector layers
 *  - Offline parent-tile fallback (zero blank holes offline) + one-click sector tile caching onto TCS Server
 *  - Full NATO unit symbols, echelons, 3D air altitude pins, vertex editing, circle radius handle, undo, duplicate & LAN sync
 */
(function () {
    "use strict";

    const AFFILIATIONS = {
        friendly: { label: "Prijateljske (Plavi)", stroke: "#2563eb", fill: "rgba(37, 99, 235, 0.22)", badge: "#1d4ed8", darkStroke: "#60a5fa", darkFill: "rgba(59, 130, 246, 0.28)" },
        hostile:  { label: "Protivničke (Crveni)", stroke: "#dc2626", fill: "rgba(220, 38, 38, 0.22)", badge: "#b91c1c", darkStroke: "#f87171", darkFill: "rgba(239, 68, 68, 0.28)" },
        neutral:  { label: "Neutralne (Zeleni)",   stroke: "#16a34a", fill: "rgba(22, 163, 74, 0.22)", badge: "#15803d", darkStroke: "#4ade80", darkFill: "rgba(34, 197, 94, 0.26)" },
        unknown:  { label: "Nepoznato (Žuti)",     stroke: "#d97706", fill: "rgba(217, 119, 6, 0.22)", badge: "#b45309", darkStroke: "#fbbf24", darkFill: "rgba(245, 158, 11, 0.26)" }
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

    const DEG2RAD = Math.PI / 180;
    const RAD2DEG = 180 / Math.PI;
    const EARTH_R_KM = 6371;
    const EARTH_CIRCUM_KM = 40075.016686;

    // Exact Web Mercator (EPSG:3857) normalized [0..1]
    function lonToMercX(lon) {
        return (lon + 180) / 360;
    }
    function latToMercY(lat) {
        const clamped = Math.max(-85, Math.min(85, lat));
        const r = clamped * DEG2RAD;
        return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
    }
    function mercXToLon(u) {
        return u * 360 - 180;
    }
    function mercYToLat(v) {
        return Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * RAD2DEG;
    }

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
        const kmPerLat = 111.32;
        let area = 0;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const x1 = points[j][0] * kmPerLon;
            const y1 = points[j][1] * kmPerLat;
            const x2 = points[i][0] * kmPerLon;
            const y2 = points[i][1] * kmPerLat;
            area += x1 * y2 - x2 * y1;
        }
        return Math.abs(area) / 2;
    }

    function pointToSegmentDistSq(px, py, x1, y1, x2, y2) {
        const dx = x2 - x1;
        const dy = y2 - y1;
        if (dx === 0 && dy === 0) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
        let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
        t = Math.max(0, Math.min(1, t));
        const cx = x1 + t * dx;
        const cy = y1 + t * dy;
        return (px - cx) * (px - cx) + (py - cy) * (py - cy);
    }

    function pointInPolygon(x, y, polyPts) {
        let inside = false;
        for (let i = 0, j = polyPts.length - 1; i < polyPts.length; j = i++) {
            const xi = polyPts[i][0], yi = polyPts[i][1];
            const xj = polyPts[j][0], yj = polyPts[j][1];
            const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function escapeHtml(text) {
        return String(text || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function createTacticalMapController(opts) {
        const data = window.TCS_CROATIA_MAP_DATA;
        const canvas = document.getElementById("tacticalMapCanvas");
        if (!canvas || !data) {
            return { setServerState() {}, resize() {}, render() {}, onThemeChange() {} };
        }

        const ctx = canvas.getContext("2d");
        const tileBaseUrl = String(opts.tileBaseUrl || "http://localhost:3000").replace(/\/+$/, "");
        const getPermissions = opts.getPermissions || (() => ({ canEdit: true, isCommanderOrAdmin: false }));
        const onUpsertItem = opts.onUpsertItem || (() => {});
        const onDeleteItem = opts.onDeleteItem || (() => {});
        const onClearMap = opts.onClearMap || (() => {});
        const onTogglePermissions = opts.onTogglePermissions || (() => {});
        const onSharePngToChat = opts.onSharePngToChat || null;
        const onConfirm = opts.onConfirm || ((msg) => Promise.resolve(window.confirm(msg)));
        const onAlert = opts.onAlert || ((msg) => Promise.resolve(window.alert(msg)));

        const BOUNDS = data.bounds;
        const HR_DU = lonToMercX(BOUNDS.maxLon) - lonToMercX(BOUNDS.minLon);
        const HR_DV = latToMercY(BOUNDS.minLat) - latToMercY(BOUNDS.maxLat);

        const mapState = {
            items: [],
            allowAllEdit: true,
            updatedAt: null,
            baseStyle: "hybrid",   // vector | satellite | hybrid | topo
            tool: "select",
            activeSymbol: "infantry",
            activeAffiliation: "friendly",
            activeDashed: false,
            selectedId: null,
            hoverId: null,
            draftPoints: [],
            lastMeasurePoints: [],
            cursorGeo: null,
            cursorCounty: "",
            layers: {
                counties: true,
                relief: true,
                cities: true,
                military: true,
                highways: true,
                rivers: true,
                grid: true
            },
            // Camera & 3D state
            is3D: false,
            pitchDeg: 48,
            yawDeg: 0,
            centerLon: 16.38,
            centerLat: 44.52,
            zoom: 1.0,
            minZoom: 0.75,
            maxZoom: 1200.0,       // Reaches Tile Z18 (~10m scale bar — building & runway detail!)
            cssW: 900,
            cssH: 560,
            dpr: window.devicePixelRatio || 1
        };

        // ==================== TILE CACHE & LOADER ====================
        const tileCache = new Map(); // key -> { status: 'loading'|'ok'|'err', img }
        const MAX_MEM_TILES = 600;
        let pendingTileRedraw = false;

        function scheduleTileRedraw() {
            if (pendingTileRedraw) return;
            pendingTileRedraw = true;
            requestAnimationFrame(() => {
                pendingTileRedraw = false;
                render();
            });
        }

        function getTileStyleForBase(baseStyle) {
            if (baseStyle === "topo") return "topo";
            if (baseStyle === "satellite" || baseStyle === "hybrid") return "satellite";
            return null;
        }

        function requestTile(style, z, x, y) {
            const key = `${style}/${z}/${x}/${y}`;
            const existing = tileCache.get(key);
            if (existing) return existing;

            if (tileCache.size >= MAX_MEM_TILES) {
                const firstKey = tileCache.keys().next().value;
                if (firstKey) tileCache.delete(firstKey);
            }

            const entry = { status: "loading", img: null };
            tileCache.set(key, entry);

            const img = new Image();
            img.crossOrigin = "anonymous";
            img.onload = () => {
                entry.status = "ok";
                entry.img = img;
                scheduleTileRedraw();
            };
            img.onerror = () => {
                entry.status = "err";
                scheduleTileRedraw();
            };
            img.src = `${tileBaseUrl}/api/map-tiles/${style}/${z}/${x}/${y}`;
            return entry;
        }

        function findBestFallbackTile(style, z, x, y) {
            let pz = z - 1;
            let px = x >> 1;
            let py = y >> 1;
            while (pz >= 5) {
                const key = `${style}/${pz}/${px}/${py}`;
                const hit = tileCache.get(key);
                if (hit && hit.status === "ok" && hit.img) {
                    return { img: hit.img, pz, px, py };
                }
                pz--;
                px >>= 1;
                py >>= 1;
            }
            return null;
        }

        // Reusable offscreen buffer for 3D perspective satellite projection
        const offTileCanvas = document.createElement("canvas");
        const offTileCtx = offTileCanvas.getContext("2d");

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
            render();
        }

        // Interaction state
        let isPanning = false;
        let isRotatingCam = false;
        let isDraggingItem = false;
        let dragVertexIdx = -1;
        let isDraggingCircleRadius = false;
        let dragStartScreen = null;
        let dragStartCam = null;
        let dragStartGeo = null;
        let dragItemOrig = null;
        let dragMoved = false;

        function getBaseWorldPx() {
            const pad = 18;
            const availW = Math.max(120, mapState.cssW - pad * 2);
            const availH = Math.max(120, mapState.cssH - pad * 2);
            return Math.min(availW / HR_DU, availH / HR_DV);
        }

        function getWorldPx() {
            return getBaseWorldPx() * mapState.zoom;
        }

        function getCurrentTileZ() {
            return Math.max(6, Math.min(18, Math.round(Math.log2(Math.max(256, getWorldPx()) / 256))));
        }

        function getFocal() {
            return Math.max(mapState.cssW, mapState.cssH) * 1.4;
        }

        function geoToScreen(lon, lat, elevPx = 0) {
            const worldPx = getWorldPx();
            const gx = (lonToMercX(lon) - lonToMercX(mapState.centerLon)) * worldPx;
            const gy = (latToMercY(lat) - latToMercY(mapState.centerLat)) * worldPx;

            const yawRad = -mapState.yawDeg * DEG2RAD;
            const cosY = Math.cos(yawRad);
            const sinY = Math.sin(yawRad);
            const rx = gx * cosY - gy * sinY;
            const ry = gx * sinY + gy * cosY;

            if (!mapState.is3D) {
                return [mapState.cssW / 2 + rx, mapState.cssH / 2 + ry, 1];
            }

            const F = getFocal();
            const t = mapState.pitchDeg * DEG2RAD;
            const cosT = Math.cos(t);
            const sinT = Math.sin(t);
            const depth = Math.max(F * 0.16, F - ry * sinT);
            const p = F / depth;
            const sx = mapState.cssW / 2 + rx * p;
            const sy = mapState.cssH / 2 + (ry * cosT - elevPx * sinT) * p;
            return [sx, sy, p];
        }

        function screenToGeo(sx, sy) {
            const worldPx = getWorldPx();
            const dx = sx - mapState.cssW / 2;
            const dy = sy - mapState.cssH / 2;
            let rx = dx;
            let ry = dy;

            if (mapState.is3D) {
                const F = getFocal();
                const t = mapState.pitchDeg * DEG2RAD;
                const cosT = Math.cos(t);
                const sinT = Math.sin(t);
                const denom = cosT * F + dy * sinT;
                const safeDenom = Math.max(F * 0.12, denom);
                ry = (dy * F) / safeDenom;
                const depth = Math.max(F * 0.16, F - ry * sinT);
                const p = F / depth;
                rx = dx / p;
            }

            const yawRad = -mapState.yawDeg * DEG2RAD;
            const cosY = Math.cos(yawRad);
            const sinY = Math.sin(yawRad);
            const gx = rx * cosY + ry * sinY;
            const gy = -rx * sinY + ry * cosY;

            const u = lonToMercX(mapState.centerLon) + gx / worldPx;
            const v = latToMercY(mapState.centerLat) + gy / worldPx;
            return [mercXToLon(u), mercYToLat(v)];
        }

        function kmToPixelsAtCenter(km) {
            const worldPx = getWorldPx();
            const kmPerWorld = EARTH_CIRCUM_KM * Math.cos(mapState.centerLat * DEG2RAD);
            return (km / kmPerWorld) * worldPx;
        }

        function isDarkTheme() {
            return document.body.classList.contains("tcc-dark");
        }

        function isSatelliteActive() {
            return mapState.baseStyle === "satellite" || mapState.baseStyle === "hybrid" || mapState.baseStyle === "topo";
        }

        function isDarkVisualSurface() {
            return isDarkTheme() || mapState.baseStyle === "satellite" || mapState.baseStyle === "hybrid";
        }

        function getAffStyle(affKey) {
            const base = AFFILIATIONS[affKey] || AFFILIATIONS.friendly;
            const dark = isDarkVisualSurface();
            return {
                ...base,
                stroke: dark ? base.darkStroke : base.stroke,
                fill: dark ? base.darkFill : base.fill
            };
        }

        function syncZoomSliderUI() {
            const slider = document.getElementById("mapZoomSlider");
            if (slider) {
                const minL = Math.log(mapState.minZoom);
                const maxL = Math.log(mapState.maxZoom);
                const pct = ((Math.log(Math.max(mapState.minZoom, mapState.zoom)) - minL) / (maxL - minL)) * 100;
                slider.value = String(Math.round(pct));
            }
            const zoomVal = document.getElementById("mapZoomLabel");
            if (zoomVal) {
                const zTxt = mapState.zoom >= 10 ? `${Math.round(mapState.zoom)}×` : `${mapState.zoom.toFixed(1)}×`;
                zoomVal.textContent = isSatelliteActive() ? `${zTxt} (Z${getCurrentTileZ()})` : zTxt;
            }
        }

        function syncStyleButtonsUI() {
            document.querySelectorAll("[data-map-style]").forEach((btn) => {
                btn.classList.toggle("active", btn.dataset.mapStyle === mapState.baseStyle);
            });
            const cacheBtn = document.getElementById("mapCacheRegionBtn");
            if (cacheBtn) {
                cacheBtn.style.display = isSatelliteActive() ? "inline-flex" : "none";
            }
        }

        function sync3DControlsUI() {
            const btn3d = document.getElementById("map3DToggleBtn");
            if (btn3d) {
                btn3d.classList.toggle("active", mapState.is3D);
                btn3d.textContent = mapState.is3D ? "🧊 3D Aktivno" : "🧊 3D Nagib";
            }
            const panel3d = document.getElementById("map3DControlsBar");
            if (panel3d) {
                panel3d.style.display = mapState.is3D ? "flex" : "none";
            }
            const pitchEl = document.getElementById("mapPitchSlider");
            const pitchVal = document.getElementById("mapPitchVal");
            const yawEl = document.getElementById("mapYawSlider");
            const yawVal = document.getElementById("mapYawVal");
            if (pitchEl) pitchEl.value = String(Math.round(mapState.pitchDeg));
            if (pitchVal) pitchVal.textContent = `${Math.round(mapState.pitchDeg)}°`;
            if (yawEl) yawEl.value = String(Math.round(((mapState.yawDeg % 360) + 360) % 360));
            if (yawVal) yawVal.textContent = `${Math.round(((mapState.yawDeg % 360) + 360) % 360)}°`;
        }

        function fitCroatia() {
            mapState.centerLon = (BOUNDS.minLon + BOUNDS.maxLon) / 2 - 0.08;
            mapState.centerLat = (BOUNDS.minLat + BOUNDS.maxLat) / 2;
            mapState.zoom = 1.0;
            mapState.yawDeg = 0;
            syncZoomSliderUI();
            sync3DControlsUI();
            render();
        }

        function jumpToLocation(lon, lat, targetZoom = 18) {
            mapState.centerLon = lon;
            mapState.centerLat = lat;
            mapState.zoom = Math.max(mapState.minZoom, Math.min(mapState.maxZoom, targetZoom));
            syncZoomSliderUI();
            render();
        }

        function zoomAt(factor, screenX, screenY) {
            const sx = screenX ?? mapState.cssW / 2;
            const sy = screenY ?? mapState.cssH / 2;
            const before = screenToGeo(sx, sy);
            mapState.zoom = Math.max(mapState.minZoom, Math.min(mapState.maxZoom, mapState.zoom * factor));
            const after = screenToGeo(sx, sy);
            mapState.centerLon += before[0] - after[0];
            mapState.centerLat += before[1] - after[1];
            syncZoomSliderUI();
            render();
        }

        function setZoomAbsolute(nextZoom) {
            mapState.zoom = Math.max(mapState.minZoom, Math.min(mapState.maxZoom, nextZoom));
            syncZoomSliderUI();
            render();
        }

        function resize() {
            const wrap = canvas.parentElement;
            if (!wrap) return;
            const rect = wrap.getBoundingClientRect();
            if (rect.width < 40 || rect.height < 40) return;
            mapState.cssW = Math.floor(rect.width);
            mapState.cssH = Math.floor(rect.height);
            mapState.dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.floor(mapState.cssW * mapState.dpr);
            canvas.height = Math.floor(mapState.cssH * mapState.dpr);
            canvas.style.width = `${mapState.cssW}px`;
            canvas.style.height = `${mapState.cssH}px`;
            syncZoomSliderUI();
            render();
        }

        function findCountyAtGeo(lon, lat) {
            for (const c of data.counties) {
                for (const poly of c.polygons) {
                    if (poly[0] && pointInPolygon(lon, lat, poly[0])) return c.name;
                }
            }
            return "";
        }

        // ==================== SATELLITE TILE RENDERER (2D & 3D PERSPECTIVE) ====================

        function drawTilesOntoFlatContext(targetCtx, bufW, bufH, style, applyYaw) {
            const worldPx = getWorldPx();
            const z = getCurrentTileZ();
            const n = 1 << z;
            const tilePx = worldPx / n;
            const cU = lonToMercX(mapState.centerLon);
            const cV = latToMercY(mapState.centerLat);

            // Radius in normalized Mercator coords covering the whole buffer (even rotated)
            const diagPx = Math.hypot(bufW, bufH) * 0.56;
            const halfU = diagPx / worldPx;
            const halfV = diagPx / worldPx;

            const minTx = Math.max(0, Math.floor((cU - halfU) * n));
            const maxTx = Math.min(n - 1, Math.floor((cU + halfU) * n));
            const minTy = Math.max(0, Math.floor((cV - halfV) * n));
            const maxTy = Math.min(n - 1, Math.floor((cV + halfV) * n));

            // Keep tile count bounded so rendering stays 60 FPS
            if ((maxTx - minTx + 1) * (maxTy - minTy + 1) > 140) return;

            targetCtx.save();
            targetCtx.fillStyle = style === "topo" ? "#d9e6d5" : "#0a1728";
            targetCtx.fillRect(0, 0, bufW, bufH);

            targetCtx.translate(bufW / 2, bufH / 2);
            if (applyYaw && mapState.yawDeg !== 0) {
                targetCtx.rotate(-mapState.yawDeg * DEG2RAD);
            }

            // Pre-request Croatia z7 base tiles once so fallback always has instant imagery
            if (z > 8) {
                const baseZ = 8;
                const bn = 1 << baseZ;
                const btx = Math.max(0, Math.min(bn - 1, Math.floor(cU * bn)));
                const bty = Math.max(0, Math.min(bn - 1, Math.floor(cV * bn)));
                requestTile(style, baseZ, btx, bty);
            }

            for (let tx = minTx; tx <= maxTx; tx++) {
                for (let ty = minTy; ty <= maxTy; ty++) {
                    const dx = (tx / n - cU) * worldPx;
                    const dy = (ty / n - cV) * worldPx;
                    const entry = requestTile(style, z, tx, ty);

                    if (entry.status === "ok" && entry.img) {
                        targetCtx.drawImage(entry.img, dx, dy, tilePx + 0.75, tilePx + 0.75);
                    } else {
                        const fb = findBestFallbackTile(style, z, tx, ty);
                        if (fb) {
                            const scaleDiff = 1 << (z - fb.pz);
                            const subX = tx - fb.px * scaleDiff;
                            const subY = ty - fb.py * scaleDiff;
                            const srcSize = 256 / scaleDiff;
                            targetCtx.drawImage(
                                fb.img,
                                subX * srcSize, subY * srcSize, srcSize, srcSize,
                                dx, dy, tilePx + 0.75, tilePx + 0.75
                            );
                        }
                    }
                }
            }
            targetCtx.restore();
        }

        function drawSatelliteBackground(style) {
            if (!mapState.is3D) {
                drawTilesOntoFlatContext(ctx, mapState.cssW, mapState.cssH, style, true);
                return;
            }

            // 3D Perspective Satellite Projection via fast scanline strip warp!
            const bufW = Math.min(2048, Math.ceil(mapState.cssW * 1.9));
            const bufH = Math.min(2048, Math.ceil(mapState.cssH * 2.3));
            if (offTileCanvas.width !== bufW || offTileCanvas.height !== bufH) {
                offTileCanvas.width = bufW;
                offTileCanvas.height = bufH;
            }

            drawTilesOntoFlatContext(offTileCtx, bufW, bufH, style, true);

            // Sky / horizon atmospheric backdrop for top area above 3D horizon
            const skyGrad = ctx.createLinearGradient(0, 0, 0, mapState.cssH * 0.45);
            skyGrad.addColorStop(0, "#050d1a");
            skyGrad.addColorStop(1, "#0f2238");
            ctx.fillStyle = skyGrad;
            ctx.fillRect(0, 0, mapState.cssW, mapState.cssH);

            const F = getFocal();
            const t = mapState.pitchDeg * DEG2RAD;
            const cosT = Math.cos(t);
            const sinT = Math.sin(t);
            const stripH = 2;

            for (let sy = 0; sy < mapState.cssH; sy += stripH) {
                const dy0 = sy - mapState.cssH / 2;
                const dy1 = sy + stripH - mapState.cssH / 2;
                const denom0 = cosT * F + dy0 * sinT;
                const denom1 = cosT * F + dy1 * sinT;
                if (denom0 <= F * 0.16) continue;

                const ry0 = (dy0 * F) / denom0;
                const ry1 = (dy1 * F) / Math.max(F * 0.16, denom1);
                const depth = Math.max(F * 0.16, F - ry0 * sinT);
                const p = F / depth;

                const srcW = mapState.cssW / p;
                const srcX = bufW / 2 - srcW / 2;
                const srcY = bufH / 2 + ry0;
                const srcH = Math.max(0.5, ry1 - ry0);

                if (srcY + srcH < 0 || srcY > bufH) continue;
                ctx.drawImage(offTileCanvas, srcX, srcY, srcW, srcH, 0, sy, mapState.cssW, stripH + 0.5);
            }

            // Subtle atmospheric haze near far top horizon for realistic 3D depth
            const haze = ctx.createLinearGradient(0, 0, 0, mapState.cssH * 0.22);
            haze.addColorStop(0, "rgba(7, 16, 28, 0.52)");
            haze.addColorStop(1, "rgba(7, 16, 28, 0)");
            ctx.fillStyle = haze;
            ctx.fillRect(0, 0, mapState.cssW, mapState.cssH * 0.22);
        }

        // ==================== BASE MAP & OVERLAY RENDERING ====================

        function drawGrid(dark) {
            const corners = [
                screenToGeo(0, 0),
                screenToGeo(mapState.cssW, 0),
                screenToGeo(0, mapState.cssH),
                screenToGeo(mapState.cssW, mapState.cssH)
            ];
            const minLon = Math.max(10, Math.min(...corners.map((c) => c[0])));
            const maxLon = Math.min(23, Math.max(...corners.map((c) => c[0])));
            const minLat = Math.max(40, Math.min(...corners.map((c) => c[1])));
            const maxLat = Math.min(49, Math.max(...corners.map((c) => c[1])));

            let step = 1.0;
            let dec = 1;
            if (mapState.zoom >= 500) { step = 0.0005; dec = 4; }
            else if (mapState.zoom >= 240) { step = 0.001; dec = 3; }
            else if (mapState.zoom >= 110) { step = 0.002; dec = 3; }
            else if (mapState.zoom >= 55) { step = 0.005; dec = 3; }
            else if (mapState.zoom >= 26) { step = 0.01; dec = 2; }
            else if (mapState.zoom >= 12) { step = 0.025; dec = 3; }
            else if (mapState.zoom >= 5) { step = 0.05; dec = 2; }
            else if (mapState.zoom >= 2.6) { step = 0.25; dec = 2; }
            else if (mapState.zoom >= 1.5) { step = 0.5; dec = 1; }

            if ((maxLon - minLon) / step > 42 || (maxLat - minLat) / step > 42) step *= 2;

            ctx.save();
            ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.10)";
            ctx.lineWidth = 1;
            ctx.font = "600 9px Consolas, monospace";
            ctx.fillStyle = dark ? "rgba(226, 232, 240, 0.72)" : "rgba(71, 85, 105, 0.72)";

            const startLon = Math.ceil(minLon / step) * step;
            let lastLonLblX = -999;
            for (let lon = startLon; lon <= maxLon; lon += step) {
                const [x1, y1] = geoToScreen(lon, minLat);
                const [x2, y2] = geoToScreen(lon, maxLat);
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
                if (x2 >= 0 && x2 <= mapState.cssW - 58 && x2 - lastLonLblX >= 76) {
                    ctx.fillText(`${lon.toFixed(dec)}°E`, x2 + 3, 12);
                    lastLonLblX = x2;
                }
            }

            const startLat = Math.ceil(minLat / step) * step;
            let lastLatLblY = -999;
            for (let lat = startLat; lat <= maxLat; lat += step) {
                const [x1, y1] = geoToScreen(minLon, lat);
                const [x2, y2] = geoToScreen(maxLon, lat);
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
                if (y1 >= 18 && y1 <= mapState.cssH - 36 && Math.abs(y1 - lastLatLblY) >= 26) {
                    ctx.fillText(`${lat.toFixed(dec)}°N`, 6, y1 - 3);
                    lastLatLblY = y1;
                }
            }
            ctx.restore();
        }

        function traceCountyPolygons(county, elevPx = 0) {
            ctx.beginPath();
            for (const poly of county.polygons) {
                for (const ring of poly) {
                    if (!ring || ring.length < 3) continue;
                    const [sx, sy] = geoToScreen(ring[0][0], ring[0][1], elevPx);
                    ctx.moveTo(sx, sy);
                    for (let k = 1; k < ring.length; k++) {
                        const [px, py] = geoToScreen(ring[k][0], ring[k][1], elevPx);
                        ctx.lineTo(px, py);
                    }
                    ctx.closePath();
                }
            }
        }

        function drawTopographicRelief(dark) {
            const peaks = data.reliefPeaks || [];
            if (peaks.length === 0) return;
            const steps = 4;
            const maxElevPx = mapState.is3D ? Math.min(48, 16 + Math.sqrt(Math.min(mapState.zoom, 30)) * 6) : 0;

            ctx.save();
            for (const pk of peaks) {
                const rad = (pk.angle || 0) * DEG2RAD;
                const cosA = Math.cos(rad);
                const sinA = Math.sin(rad);

                if (mapState.baseStyle === "vector") {
                    for (let lvl = 1; lvl <= steps; lvl++) {
                        const frac = 1 - (lvl - 1) / steps;
                        const elevRatio = (pk.elevM / 1850) * (lvl / steps);
                        const elevPx = mapState.is3D ? elevRatio * maxElevPx : 0;
                        const rx = pk.rx * frac;
                        const ry = pk.ry * frac;

                        ctx.beginPath();
                        const segs = 20;
                        for (let s = 0; s <= segs; s++) {
                            const a = (s / segs) * Math.PI * 2;
                            const lx = Math.cos(a) * rx;
                            const ly = Math.sin(a) * ry;
                            const lon = pk.lon + (lx * cosA - ly * sinA);
                            const lat = pk.lat + (lx * sinA + ly * cosA) * 0.72;
                            const [px, py] = geoToScreen(lon, lat, elevPx);
                            if (s === 0) ctx.moveTo(px, py);
                            else ctx.lineTo(px, py);
                        }
                        ctx.closePath();

                        if (dark) {
                            const colors = ["rgba(52,92,66,0.16)", "rgba(92,114,72,0.22)", "rgba(146,128,86,0.28)", "rgba(203,185,148,0.36)"];
                            ctx.fillStyle = colors[lvl - 1];
                            ctx.strokeStyle = lvl === steps ? "rgba(226,232,240,0.38)" : "rgba(148,163,184,0.16)";
                        } else {
                            const colors = ["rgba(134,182,114,0.24)", "rgba(181,179,110,0.28)", "rgba(196,154,102,0.30)", "rgba(168,124,86,0.34)"];
                            ctx.fillStyle = colors[lvl - 1];
                            ctx.strokeStyle = lvl === steps ? "rgba(120,82,50,0.42)" : "rgba(120,113,82,0.2)";
                        }
                        ctx.fill();
                        ctx.lineWidth = mapState.is3D ? 1.0 : 0.75;
                        ctx.stroke();
                    }
                }

                // Summit triangle & elevation label
                if (mapState.zoom >= 1.35 || pk.elevM >= 1650) {
                    const topElev = mapState.is3D && mapState.baseStyle === "vector" ? (pk.elevM / 1850) * maxElevPx : 0;
                    const [sx, sy] = geoToScreen(pk.lon, pk.lat, topElev);
                    if (sx >= -40 && sx <= mapState.cssW + 40 && sy >= -30 && sy <= mapState.cssH + 30) {
                        ctx.fillStyle = dark ? "#fde68a" : "#78350f";
                        ctx.beginPath();
                        ctx.moveTo(sx, sy - 4.5);
                        ctx.lineTo(sx + 4, sy + 3);
                        ctx.lineTo(sx - 4, sy + 3);
                        ctx.closePath();
                        ctx.fill();

                        if (mapState.zoom >= 1.65) {
                            ctx.font = "600 8.5px Consolas, monospace";
                            ctx.textAlign = "center";
                            ctx.lineWidth = 2.4;
                            ctx.strokeStyle = dark ? "rgba(10,16,28,0.85)" : "rgba(255,255,255,0.88)";
                            ctx.strokeText(`${pk.name} ${pk.elevM}m`, sx, sy - 7);
                            ctx.fillStyle = dark ? "#fde68a" : "#78350f";
                            ctx.fillText(`${pk.name} ${pk.elevM}m`, sx, sy - 7);
                        }
                    }
                }
            }
            ctx.restore();
        }

        function drawCroatiaBase(dark) {
            const tileStyle = getTileStyleForBase(mapState.baseStyle);
            const showVectorOverlay = mapState.baseStyle === "vector" || mapState.baseStyle === "hybrid";
            const isSatSurface = tileStyle !== null;
            const visualDark = isDarkVisualSurface();

            if (isSatSurface) {
                drawSatelliteBackground(tileStyle);
            } else {
                const bgGrad = ctx.createLinearGradient(0, 0, 0, mapState.cssH);
                if (dark) {
                    bgGrad.addColorStop(0, mapState.is3D ? "#07101c" : "#0b1522");
                    bgGrad.addColorStop(0.38, "#0d1b2c");
                    bgGrad.addColorStop(1, "#122438");
                } else {
                    bgGrad.addColorStop(0, mapState.is3D ? "#bfd9f0" : "#dceaf7");
                    bgGrad.addColorStop(1, "#cfe2f3");
                }
                ctx.fillStyle = bgGrad;
                ctx.fillRect(0, 0, mapState.cssW, mapState.cssH);
            }

            if (mapState.layers.grid) drawGrid(visualDark);

            if (!isSatSurface) {
                // Adriatic & neighbor labels only on Vector mode
                const [seaX, seaY] = geoToScreen(14.65, 43.35);
                ctx.save();
                ctx.font = "italic 600 13px Segoe UI, sans-serif";
                ctx.fillStyle = dark ? "rgba(125, 211, 252, 0.25)" : "rgba(30, 64, 175, 0.24)";
                ctx.textAlign = "center";
                ctx.fillText("J A D R A N S K O   M O R E", seaX, seaY);
                ctx.restore();

                const neighbors = [
                    { name: "SLOVENIJA", lon: 14.85, lat: 46.05 },
                    { name: "MAĐARSKA", lon: 17.85, lat: 46.32 },
                    { name: "BOSNA I HERCEGOVINA", lon: 17.35, lat: 44.32 },
                    { name: "SRBIJA", lon: 19.45, lat: 45.45 },
                    { name: "CRNA GORA", lon: 18.85, lat: 42.65 }
                ];
                ctx.save();
                ctx.font = "700 10px Segoe UI, sans-serif";
                ctx.fillStyle = dark ? "rgba(148, 163, 184, 0.28)" : "rgba(100, 116, 139, 0.42)";
                ctx.textAlign = "center";
                neighbors.forEach((n) => {
                    const [nx, ny] = geoToScreen(n.lon, n.lat);
                    ctx.fillText(n.name, nx, ny);
                });
                ctx.restore();

                if (mapState.is3D) {
                    ctx.save();
                    [-11, -6].forEach((elev, idx) => {
                        for (const county of data.counties) {
                            traceCountyPolygons(county, elev);
                            ctx.fillStyle = dark
                                ? (idx === 0 ? "#091311" : "#10211c")
                                : (idx === 0 ? "#8da58a" : "#adc2a7");
                            ctx.fill("evenodd");
                        }
                    });
                    ctx.restore();
                }

                // Vector landmass fill + borders
                ctx.save();
                for (let i = 0; i < data.counties.length; i++) {
                    const county = data.counties[i];
                    traceCountyPolygons(county, 0);
                    const isHovered = mapState.cursorCounty && mapState.cursorCounty === county.name && mapState.layers.counties;
                    if (dark) {
                        ctx.fillStyle = isHovered ? "#243b30" : (i % 2 === 0 ? "#1a2a24" : "#1d3028");
                    } else {
                        ctx.fillStyle = isHovered ? "#dff0d8" : (i % 2 === 0 ? "#edf3e8" : "#e6efe0");
                    }
                    ctx.fill("evenodd");
                    ctx.strokeStyle = mapState.layers.counties
                        ? (dark ? "rgba(74, 222, 128, 0.36)" : "rgba(22, 101, 52, 0.34)")
                        : (dark ? "rgba(74, 222, 128, 0.16)" : "rgba(22, 101, 52, 0.16)");
                    ctx.lineWidth = mapState.layers.counties ? 1.15 : 0.7;
                    ctx.stroke();
                }
                ctx.restore();
            } else if (showVectorOverlay && mapState.layers.counties) {
                // Crisp glowing tactical county borders over Satellite in Hybrid mode!
                ctx.save();
                ctx.strokeStyle = "rgba(74, 222, 128, 0.45)";
                ctx.lineWidth = 1.1;
                for (const county of data.counties) {
                    traceCountyPolygons(county, 0);
                    ctx.stroke();
                }
                ctx.restore();
            }

            if (!showVectorOverlay) return;

            if (mapState.layers.relief) drawTopographicRelief(visualDark);

            if (mapState.layers.rivers) {
                ctx.save();
                ctx.strokeStyle = visualDark ? "rgba(56, 189, 248, 0.55)" : "rgba(37, 99, 235, 0.45)";
                ctx.lineWidth = Math.min(3.0, 1.3 * Math.sqrt(Math.min(mapState.zoom, 12)));
                ctx.lineCap = "round";
                ctx.lineJoin = "round";
                for (const riv of data.rivers) {
                    ctx.beginPath();
                    riv.coords.forEach((pt, idx) => {
                        const [x, y] = geoToScreen(pt[0], pt[1]);
                        if (idx === 0) ctx.moveTo(x, y);
                        else ctx.lineTo(x, y);
                    });
                    ctx.stroke();
                }
                ctx.restore();
            }

            if (mapState.layers.highways) {
                ctx.save();
                ctx.strokeStyle = visualDark ? "rgba(251, 191, 36, 0.52)" : "rgba(217, 119, 6, 0.46)";
                ctx.lineWidth = Math.min(2.8, 1.2 * Math.sqrt(Math.min(mapState.zoom, 12)));
                ctx.setLineDash([5, 3]);
                for (const hw of data.highways) {
                    ctx.beginPath();
                    hw.coords.forEach((pt, idx) => {
                        const [x, y] = geoToScreen(pt[0], pt[1]);
                        if (idx === 0) ctx.moveTo(x, y);
                        else ctx.lineTo(x, y);
                    });
                    ctx.stroke();
                }
                ctx.restore();
            }

            if (mapState.layers.counties && mapState.zoom >= 1.55 && mapState.zoom <= 18) {
                ctx.save();
                ctx.font = "600 9.5px Segoe UI, sans-serif";
                ctx.textAlign = "center";
                ctx.fillStyle = visualDark ? "rgba(187, 247, 208, 0.65)" : "rgba(22, 101, 52, 0.5)";
                for (const c of data.counties) {
                    const [cx, cy] = geoToScreen(c.center[0], c.center[1]);
                    ctx.fillText(c.name.toUpperCase(), cx, cy);
                }
                ctx.restore();
            }

            if (mapState.layers.cities && mapState.zoom >= 1.35) {
                ctx.save();
                ctx.font = "italic 600 9px Segoe UI, sans-serif";
                ctx.textAlign = "center";
                ctx.lineWidth = 2.2;
                ctx.strokeStyle = visualDark ? "rgba(10, 18, 32, 0.85)" : "rgba(255, 255, 255, 0.85)";
                ctx.fillStyle = visualDark ? "rgba(186, 230, 253, 0.85)" : "rgba(30, 58, 138, 0.68)";
                for (const isl of data.islands) {
                    const [ix, iy] = geoToScreen(isl.lon, isl.lat);
                    ctx.strokeText(isl.name, ix, iy);
                    ctx.fillText(isl.name, ix, iy);
                }
                ctx.restore();
            }

            if (mapState.layers.military) {
                ctx.save();
                for (const site of data.militarySites) {
                    const [sx, sy] = geoToScreen(site.lon, site.lat);
                    if (sx < -40 || sx > mapState.cssW + 40 || sy < -40 || sy > mapState.cssH + 40) continue;
                    ctx.fillStyle = visualDark ? "#4ade80" : "#15803d";
                    ctx.beginPath();
                    ctx.moveTo(sx, sy - 5);
                    ctx.lineTo(sx + 5, sy);
                    ctx.lineTo(sx, sy + 5);
                    ctx.lineTo(sx - 5, sy);
                    ctx.closePath();
                    ctx.fill();
                    ctx.strokeStyle = visualDark ? "#052e16" : "#ffffff";
                    ctx.lineWidth = 1.1;
                    ctx.stroke();

                    if (mapState.zoom >= 1.45) {
                        const txt = mapState.zoom >= 2.6 ? site.name : site.code;
                        ctx.font = "700 9px Consolas, monospace";
                        ctx.textAlign = "left";
                        ctx.lineWidth = 2.6;
                        ctx.strokeStyle = visualDark ? "rgba(7, 15, 28, 0.9)" : "rgba(255, 255, 255, 0.92)";
                        ctx.strokeText(txt, sx + 7, sy + 3);
                        ctx.fillStyle = visualDark ? "#86efac" : "#14532d";
                        ctx.fillText(txt, sx + 7, sy + 3);
                    }
                }
                ctx.restore();
            }

            if (mapState.layers.cities) {
                ctx.save();
                for (const city of data.cities) {
                    if (city.tier === 2 && mapState.zoom < 1.7) continue;
                    const [cx, cy] = geoToScreen(city.lon, city.lat);
                    if (cx < -60 || cx > mapState.cssW + 60 || cy < -30 || cy > mapState.cssH + 30) continue;

                    const r = city.capital ? 4.2 : (city.tier === 1 ? 2.8 : 2.1);
                    ctx.beginPath();
                    ctx.arc(cx, cy, r, 0, Math.PI * 2);
                    ctx.fillStyle = city.capital
                        ? (visualDark ? "#fbbf24" : "#b91c1c")
                        : (visualDark ? "#f8fafc" : "#1e293b");
                    ctx.fill();
                    ctx.strokeStyle = visualDark ? "#0f172a" : "#ffffff";
                    ctx.lineWidth = 1.2;
                    ctx.stroke();

                    ctx.font = city.capital
                        ? "800 11.5px Segoe UI, sans-serif"
                        : (city.tier === 1 ? "600 10px Segoe UI, sans-serif" : "500 9.5px Segoe UI, sans-serif");
                    ctx.textAlign = "left";
                    ctx.lineWidth = 2.8;
                    ctx.strokeStyle = visualDark ? "rgba(7, 15, 28, 0.9)" : "rgba(255, 255, 255, 0.92)";
                    ctx.strokeText(city.name, cx + r + 4, cy + 3.5);
                    ctx.fillStyle = visualDark ? "#f8fafc" : "#0f172a";
                    ctx.fillText(city.name, cx + r + 4, cy + 3.5);
                }
                ctx.restore();
            }
        }

        // ==================== TACTICAL UNITS & VECTORS ====================

        function drawUnitSymbolInner(symbol, x, y, r, color) {
            ctx.save();
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = Math.max(1.5, r * 0.13);
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            switch (symbol) {
                case "infantry": {
                    const dx = r * 0.72, dy = r * 0.48;
                    ctx.beginPath();
                    ctx.moveTo(x - dx, y - dy); ctx.lineTo(x + dx, y + dy);
                    ctx.moveTo(x + dx, y - dy); ctx.lineTo(x - dx, y + dy);
                    ctx.stroke();
                    break;
                }
                case "armor": {
                    const w = r * 0.72, h = r * 0.36;
                    ctx.beginPath();
                    ctx.roundRect(x - w, y - h, w * 2, h * 2, h);
                    ctx.stroke();
                    break;
                }
                case "vehicle": {
                    const w = r * 0.68, h = r * 0.34;
                    ctx.beginPath();
                    ctx.rect(x - w, y - h * 1.1, w * 2, h * 1.6);
                    ctx.stroke();
                    [-0.45, 0, 0.45].forEach((off) => {
                        ctx.beginPath();
                        ctx.arc(x + off * r, y + h * 0.85, r * 0.14, 0, Math.PI * 2);
                        ctx.fill();
                    });
                    break;
                }
                case "heli": {
                    const w = r * 0.68, h = r * 0.38;
                    ctx.beginPath();
                    ctx.moveTo(x - w, y - h); ctx.lineTo(x + w, y + h);
                    ctx.lineTo(x + w, y - h); ctx.lineTo(x - w, y + h);
                    ctx.closePath();
                    ctx.fill();
                    break;
                }
                case "artillery": {
                    ctx.beginPath();
                    ctx.arc(x, y, r * 0.34, 0, Math.PI * 2);
                    ctx.fill();
                    break;
                }
                case "airdef": {
                    ctx.beginPath();
                    ctx.arc(x, y + r * 0.42, r * 0.65, Math.PI, 0);
                    ctx.stroke();
                    break;
                }
                case "hq": {
                    ctx.font = `800 ${Math.round(r * 0.78)}px Segoe UI, sans-serif`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText("ZM", x, y + 1);
                    ctx.beginPath();
                    ctx.moveTo(x - r * 0.9, y + r * 0.6);
                    ctx.lineTo(x - r * 0.9, y + r * 1.65);
                    ctx.stroke();
                    break;
                }
                case "recon": {
                    ctx.beginPath();
                    ctx.moveTo(x - r * 0.72, y + r * 0.48);
                    ctx.lineTo(x + r * 0.72, y - r * 0.48);
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.arc(x, y, r * 0.16, 0, Math.PI * 2);
                    ctx.fill();
                    break;
                }
                case "logistics": {
                    ctx.beginPath();
                    ctx.moveTo(x - r * 0.75, y + r * 0.25);
                    ctx.lineTo(x + r * 0.75, y + r * 0.25);
                    ctx.stroke();
                    ctx.font = `800 ${Math.round(r * 0.56)}px Segoe UI, sans-serif`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText("LOG", x, y - r * 0.15);
                    break;
                }
                case "medical": {
                    const s = r * 0.52;
                    ctx.lineWidth = Math.max(2.4, r * 0.22);
                    ctx.beginPath();
                    ctx.moveTo(x - s, y); ctx.lineTo(x + s, y);
                    ctx.moveTo(x, y - s); ctx.lineTo(x, y + s);
                    ctx.stroke();
                    break;
                }
                case "checkpoint": {
                    ctx.font = `800 ${Math.round(r * 0.75)}px Segoe UI, sans-serif`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText("KT", x, y + 1);
                    break;
                }
                case "hazard": {
                    ctx.beginPath();
                    ctx.moveTo(x, y - r * 0.56);
                    ctx.lineTo(x + r * 0.62, y + r * 0.46);
                    ctx.lineTo(x - r * 0.62, y + r * 0.46);
                    ctx.closePath();
                    ctx.stroke();
                    ctx.font = `800 ${Math.round(r * 0.68)}px Segoe UI, sans-serif`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText("!", x, y + r * 0.1);
                    break;
                }
                default: {
                    ctx.beginPath();
                    ctx.arc(x, y, r * 0.28, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            ctx.restore();
        }

        function getUnitElevPx(item) {
            if (!mapState.is3D) return 0;
            const altM = Number(item.altitudeM || 0);
            return altM > 0 ? 24 + Math.min(72, altM / 35) : 16;
        }

        function drawUnitItem(item, isSelected, isHover, dark) {
            const [gx, gy] = geoToScreen(item.lon, item.lat, 0);
            const elevPx = getUnitElevPx(item);
            const [x, y, persp] = geoToScreen(item.lon, item.lat, elevPx);
            const aff = getAffStyle(item.affiliation);
            const baseScale = (item.scale || 1.0) * (mapState.is3D ? Math.max(0.75, Math.min(1.2, persp)) : 1.0);
            const r = 16 * baseScale;

            ctx.save();

            if (mapState.is3D) {
                ctx.beginPath();
                ctx.ellipse(gx, gy, r * 0.68, r * 0.32, 0, 0, Math.PI * 2);
                ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
                ctx.fill();

                ctx.strokeStyle = aff.stroke;
                ctx.lineWidth = Number(item.altitudeM || 0) > 0 ? 1.6 : 2.0;
                if (Number(item.altitudeM || 0) > 0) ctx.setLineDash([4, 3]);
                ctx.beginPath();
                ctx.moveTo(gx, gy);
                ctx.lineTo(x, y + r * 0.8);
                ctx.stroke();
                ctx.setLineDash([]);

                ctx.beginPath();
                ctx.arc(gx, gy, 3.2, 0, Math.PI * 2);
                ctx.fillStyle = aff.stroke;
                ctx.fill();
            }

            if (item.showHeading) {
                const effHeading = (Number(item.rotation || 0) - mapState.yawDeg) * DEG2RAD;
                const rad = effHeading - Math.PI / 2;
                const len = r * 2.15;
                const ex = x + Math.cos(rad) * len;
                const ey = y + Math.sin(rad) * len * (mapState.is3D ? Math.cos(mapState.pitchDeg * DEG2RAD) * 0.85 + 0.25 : 1);
                ctx.strokeStyle = aff.stroke;
                ctx.fillStyle = aff.stroke;
                ctx.lineWidth = 2.4;
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(ex, ey);
                ctx.stroke();
                drawArrowhead(x, y, ex, ey, 8.5, aff.stroke);
            }

            if (isSelected || isHover) {
                ctx.beginPath();
                ctx.arc(x, y, r + 7, 0, Math.PI * 2);
                ctx.fillStyle = isSelected ? "rgba(250, 204, 21, 0.25)" : "rgba(255, 255, 255, 0.18)";
                ctx.fill();
                ctx.strokeStyle = isSelected ? "#facc15" : aff.stroke;
                ctx.lineWidth = isSelected ? 2 : 1.2;
                ctx.setLineDash([4, 3]);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.93)" : "rgba(255, 255, 255, 0.96)";
            ctx.strokeStyle = aff.stroke;
            ctx.lineWidth = 2.3;

            if (item.affiliation === "hostile") {
                ctx.beginPath();
                ctx.moveTo(x, y - r * 1.05); ctx.lineTo(x + r * 1.15, y);
                ctx.lineTo(x, y + r * 1.05); ctx.lineTo(x - r * 1.15, y);
                ctx.closePath();
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.stroke();
            } else if (item.affiliation === "neutral") {
                ctx.beginPath();
                ctx.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.stroke();
            } else if (item.affiliation === "unknown") {
                ctx.beginPath();
                ctx.arc(x, y, r * 0.95, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.setLineDash([4, 2]);
                ctx.stroke();
                ctx.setLineDash([]);
            } else {
                const rw = r * 1.15, rh = r * 0.82;
                ctx.beginPath();
                ctx.roundRect(x - rw, y - rh, rw * 2, rh * 2, 4);
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.stroke();
            }

            const echMark = ECHELON_MAP[item.echelon || ""]?.mark || "";
            if (echMark) {
                ctx.font = "800 9.5px Consolas, monospace";
                ctx.textAlign = "center";
                ctx.textBaseline = "bottom";
                ctx.lineWidth = 2.6;
                ctx.strokeStyle = dark ? "#0f172a" : "#ffffff";
                ctx.strokeText(echMark, x, y - r * 0.98);
                ctx.fillStyle = aff.stroke;
                ctx.fillText(echMark, x, y - r * 0.98);
            }

            drawUnitSymbolInner(item.symbol, x, y, r * 0.9, aff.stroke);

            const altSuffix = mapState.is3D && Number(item.altitudeM || 0) > 0 ? ` • ${item.altitudeM}m` : "";
            const labelText = (item.label || SYMBOL_MAP[item.symbol]?.short || "") + altSuffix;
            if (labelText) {
                ctx.font = "700 10px Segoe UI, sans-serif";
                const tw = ctx.measureText(labelText).width;
                const px = 6;
                const py = y + r + 11;
                ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.9)" : "rgba(255, 255, 255, 0.94)";
                ctx.strokeStyle = aff.stroke;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(x - tw / 2 - px, py - 8.5, tw + px * 2, 16, 4);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(labelText, x, py);
            }
            ctx.restore();
        }

        function drawArrowhead(x1, y1, x2, y2, size, color) {
            const angle = Math.atan2(y2 - y1, x2 - x1);
            ctx.save();
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - size * Math.cos(angle - 0.42), y2 - size * Math.sin(angle - 0.42));
            ctx.lineTo(x2 - size * Math.cos(angle + 0.42), y2 - size * Math.sin(angle + 0.42));
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }

        function getCircleRimHandleScreen(item) {
            const radDegLon = (item.radiusKm || 15) / (111.32 * Math.cos(item.lat * DEG2RAD));
            return geoToScreen(item.lon + radDegLon, item.lat, 0);
        }

        function drawVectorItem(item, isSelected, isHover, dark) {
            const aff = getAffStyle(item.affiliation);
            ctx.save();

            if (item.kind === "circle") {
                const radKm = item.radiusKm || 15;
                const radLat = radKm / 111.32;
                const radLon = radKm / (111.32 * Math.cos(item.lat * DEG2RAD));
                const segs = 48;
                ctx.beginPath();
                for (let s = 0; s <= segs; s++) {
                    const a = (s / segs) * Math.PI * 2;
                    const [px, py] = geoToScreen(item.lon + Math.cos(a) * radLon, item.lat + Math.sin(a) * radLat, 0);
                    if (s === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.strokeStyle = isSelected ? "#facc15" : aff.stroke;
                ctx.lineWidth = isSelected ? 3 : 2;
                if (item.dashed) ctx.setLineDash([7, 5]);
                ctx.stroke();
                ctx.setLineDash([]);

                const [cx, cy] = geoToScreen(item.lon, item.lat, 0);
                ctx.beginPath();
                ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
                ctx.fillStyle = aff.stroke;
                ctx.fill();

                if (isSelected) {
                    const [hx, hy] = getCircleRimHandleScreen(item);
                    ctx.beginPath();
                    ctx.moveTo(cx, cy); ctx.lineTo(hx, hy);
                    ctx.strokeStyle = "#facc15";
                    ctx.lineWidth = 1.5;
                    ctx.setLineDash([4, 3]);
                    ctx.stroke();
                    ctx.setLineDash([]);

                    ctx.beginPath();
                    ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
                    ctx.fillStyle = "#facc15";
                    ctx.fill();
                    ctx.strokeStyle = "#0f172a";
                    ctx.lineWidth = 1.4;
                    ctx.stroke();
                }

                const cap = item.label ? `${item.label} (${formatDist(radKm)})` : `Zona • R=${formatDist(radKm)}`;
                ctx.font = "700 10.5px Segoe UI, sans-serif";
                ctx.textAlign = "center";
                ctx.lineWidth = 3;
                ctx.strokeStyle = dark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.92)";
                ctx.strokeText(cap, cx, cy - 8);
                ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                ctx.fillText(cap, cx, cy - 8);
                ctx.restore();
                return;
            }

            if (item.kind === "label") {
                const [lx, ly] = geoToScreen(item.lon, item.lat, mapState.is3D ? 10 : 0);
                const txt = item.label || "Bilješka";
                ctx.font = "700 11.5px Segoe UI, sans-serif";
                const tw = ctx.measureText(txt).width;
                const w = tw + 16, h = 24;
                ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.96)";
                ctx.strokeStyle = isSelected ? "#facc15" : aff.stroke;
                ctx.lineWidth = isSelected ? 2.5 : 1.8;
                ctx.beginPath();
                ctx.roundRect(lx - w / 2, ly - h / 2, w, h, 6);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(txt, lx, ly);
                ctx.restore();
                return;
            }

            const pts = (item.points || []).map((p) => geoToScreen(p[0], p[1], 0));
            if (pts.length < 2) { ctx.restore(); return; }

            if (item.kind === "zone") {
                ctx.beginPath();
                pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
                ctx.closePath();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.strokeStyle = isSelected ? "#facc15" : aff.stroke;
                ctx.lineWidth = isSelected ? 3 : 2;
                if (item.dashed) ctx.setLineDash([7, 5]);
                ctx.stroke();
                ctx.setLineDash([]);

                if (item.label) {
                    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
                    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
                    ctx.font = "800 11px Segoe UI, sans-serif";
                    ctx.textAlign = "center";
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = dark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.92)";
                    ctx.strokeText(item.label, cx, cy);
                    ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                    ctx.fillText(item.label, cx, cy);
                }
            } else {
                ctx.beginPath();
                pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
                ctx.strokeStyle = isSelected ? "#facc15" : aff.stroke;
                ctx.lineWidth = isSelected ? 4.2 : (isHover ? 3.8 : 3.0);
                ctx.lineCap = "round";
                ctx.lineJoin = "round";
                if (item.dashed) ctx.setLineDash([9, 6]);
                ctx.stroke();
                ctx.setLineDash([]);

                if (item.kind === "arrow") {
                    const pPrev = pts[pts.length - 2];
                    const pLast = pts[pts.length - 1];
                    drawArrowhead(pPrev[0], pPrev[1], pLast[0], pLast[1], 14, isSelected ? "#facc15" : aff.stroke);
                }

                if (item.label) {
                    const mid = pts[Math.floor(pts.length / 2)];
                    ctx.font = "700 10.5px Segoe UI, sans-serif";
                    ctx.textAlign = "center";
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = dark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.92)";
                    ctx.strokeText(item.label, mid[0], mid[1] - 10);
                    ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                    ctx.fillText(item.label, mid[0], mid[1] - 10);
                }
            }

            if (isSelected) {
                pts.forEach((p) => {
                    ctx.beginPath();
                    ctx.arc(p[0], p[1], 5.2, 0, Math.PI * 2);
                    ctx.fillStyle = "#facc15";
                    ctx.fill();
                    ctx.strokeStyle = "#0f172a";
                    ctx.lineWidth = 1.4;
                    ctx.stroke();
                });
            }
            ctx.restore();
        }

        function drawMeasurePath(geoPts, isLive) {
            if (!geoPts || geoPts.length < 2) return;
            const pts = geoPts.map((p) => geoToScreen(p[0], p[1], 0));
            ctx.save();
            ctx.beginPath();
            pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
            ctx.strokeStyle = "#eab308";
            ctx.lineWidth = 2.6;
            ctx.setLineDash(isLive ? [6, 4] : [8, 4]);
            ctx.stroke();
            ctx.setLineDash([]);

            pts.forEach((p) => {
                ctx.beginPath();
                ctx.arc(p[0], p[1], 4.2, 0, Math.PI * 2);
                ctx.fillStyle = "#eab308";
                ctx.fill();
                ctx.strokeStyle = "#0f172a";
                ctx.lineWidth = 1.3;
                ctx.stroke();
            });

            let totalKm = 0;
            for (let i = 1; i < geoPts.length; i++) {
                totalKm += haversineKm(geoPts[i - 1][0], geoPts[i - 1][1], geoPts[i][0], geoPts[i][1]);
            }
            const lastA = geoPts[geoPts.length - 2];
            const lastB = geoPts[geoPts.length - 1];
            const az = bearingDeg(lastA[0], lastA[1], lastB[0], lastB[1]);
            const tip = `${formatDist(totalKm)} • Az ${Math.round(az)}° (${cardinalFromDeg(az)})`;
            const endPt = pts[pts.length - 1];
            ctx.font = "700 11px Consolas, monospace";
            const tw = ctx.measureText(tip).width;
            ctx.fillStyle = "rgba(15, 23, 42, 0.94)";
            ctx.beginPath();
            ctx.roundRect(endPt[0] + 10, endPt[1] - 24, tw + 14, 20, 5);
            ctx.fill();
            ctx.fillStyle = "#fde047";
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(tip, endPt[0] + 17, endPt[1] - 14);
            ctx.restore();
        }

        function drawDraftOverlay() {
            if (mapState.lastMeasurePoints.length >= 2 && mapState.draftPoints.length === 0) {
                drawMeasurePath(mapState.lastMeasurePoints, false);
            }
            if (mapState.draftPoints.length === 0) return;

            if (mapState.tool === "measure") {
                const geoPts = mapState.cursorGeo ? [...mapState.draftPoints, mapState.cursorGeo] : mapState.draftPoints;
                drawMeasurePath(geoPts, true);
                return;
            }

            const pts = mapState.draftPoints.map((p) => geoToScreen(p[0], p[1], 0));
            const cursorScreen = mapState.cursorGeo ? geoToScreen(mapState.cursorGeo[0], mapState.cursorGeo[1], 0) : null;
            const allPts = cursorScreen ? [...pts, cursorScreen] : pts;

            ctx.save();
            const aff = getAffStyle(mapState.activeAffiliation);
            ctx.beginPath();
            allPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
            if (mapState.tool === "zone" && allPts.length >= 3) {
                ctx.closePath();
                ctx.fillStyle = aff.fill;
                ctx.fill();
            }
            ctx.strokeStyle = aff.stroke;
            ctx.lineWidth = 2.6;
            ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.setLineDash([]);

            if (mapState.tool === "arrow" && allPts.length >= 2) {
                drawArrowhead(
                    allPts[allPts.length - 2][0], allPts[allPts.length - 2][1],
                    allPts[allPts.length - 1][0], allPts[allPts.length - 1][1],
                    13, aff.stroke
                );
            }

            pts.forEach((p) => {
                ctx.beginPath();
                ctx.arc(p[0], p[1], 4.5, 0, Math.PI * 2);
                ctx.fillStyle = aff.stroke;
                ctx.fill();
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 1.5;
                ctx.stroke();
            });

            if (allPts.length >= 2 && (mapState.tool === "arrow" || mapState.tool === "line")) {
                const geoPts = mapState.cursorGeo ? [...mapState.draftPoints, mapState.cursorGeo] : mapState.draftPoints;
                let totalKm = 0;
                for (let i = 1; i < geoPts.length; i++) {
                    totalKm += haversineKm(geoPts[i - 1][0], geoPts[i - 1][1], geoPts[i][0], geoPts[i][1]);
                }
                const lastA = geoPts[geoPts.length - 2];
                const lastB = geoPts[geoPts.length - 1];
                const az = bearingDeg(lastA[0], lastA[1], lastB[0], lastB[1]);
                const tip = `${formatDist(totalKm)} • Az ${Math.round(az)}°`;
                const endPt = allPts[allPts.length - 1];
                ctx.font = "700 10.5px Consolas, monospace";
                const tw = ctx.measureText(tip).width;
                ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
                ctx.beginPath();
                ctx.roundRect(endPt[0] + 10, endPt[1] - 24, tw + 14, 20, 5);
                ctx.fill();
                ctx.fillStyle = "#fde047";
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.fillText(tip, endPt[0] + 17, endPt[1] - 14);
            }
            ctx.restore();
        }

        function drawHudOverlay(dark) {
            // Dynamic Scale Bar (10 m up to 200 km!)
            const targetPx = 105;
            const pxPerKm = kmToPixelsAtCenter(1);
            const rawKm = targetPx / Math.max(pxPerKm, 0.0001);
            const stepsKm = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200];
            let bestKm = stepsKm[stepsKm.length - 1];
            for (const s of stepsKm) {
                if (s >= rawKm * 0.65) { bestKm = s; break; }
            }
            const barPx = Math.max(24, Math.min(180, bestKm * pxPerKm));
            const scaleText = bestKm < 1 ? `${Math.round(bestKm * 1000)} m` : `${bestKm} km`;

            ctx.save();
            const bx = 14;
            const by = mapState.cssH - 42;
            ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.84)" : "rgba(255, 255, 255, 0.9)";
            ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.32)" : "rgba(15, 23, 42, 0.16)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(bx - 6, by - 22, barPx + 66, 28, 6);
            ctx.fill();
            ctx.stroke();

            ctx.strokeStyle = dark ? "#f8fafc" : "#0f172a";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(bx, by - 6);
            ctx.lineTo(bx, by - 1);
            ctx.lineTo(bx + barPx, by - 1);
            ctx.lineTo(bx + barPx, by - 6);
            ctx.stroke();

            ctx.font = "700 10px Consolas, monospace";
            ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
            ctx.textAlign = "left";
            ctx.fillText(scaleText, bx + barPx + 8, by - 2);

            // Rotating Compass N indicator
            const nx = mapState.cssW - 28;
            const ny = 28;
            ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.86)" : "rgba(255, 255, 255, 0.92)";
            ctx.beginPath();
            ctx.arc(nx, ny, 17, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.35)" : "rgba(15, 23, 42, 0.18)";
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.save();
            ctx.translate(nx, ny);
            ctx.rotate(-mapState.yawDeg * DEG2RAD);
            ctx.fillStyle = "#ef4444";
            ctx.beginPath();
            ctx.moveTo(0, -12); ctx.lineTo(4.2, -2); ctx.lineTo(-4.2, -2);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = dark ? "#94a3b8" : "#64748b";
            ctx.beginPath();
            ctx.moveTo(0, 12); ctx.lineTo(3.5, 2); ctx.lineTo(-3.5, 2);
            ctx.closePath();
            ctx.fill();
            ctx.restore();

            ctx.font = "800 8.5px Segoe UI, sans-serif";
            ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
            ctx.textAlign = "center";
            ctx.fillText("N", nx, ny + 3);
            ctx.restore();
        }

        function render() {
            ctx.save();
            ctx.scale(mapState.dpr, mapState.dpr);
            const dark = isDarkTheme();
            const visualDark = isDarkVisualSurface();

            drawCroatiaBase(dark);

            const order = { zone: 1, circle: 1, line: 2, arrow: 2, label: 3, unit: 4 };
            const sorted = [...mapState.items].sort((a, b) => {
                const od = (order[a.kind] || 2) - (order[b.kind] || 2);
                if (od !== 0) return od;
                if (mapState.is3D && a.kind === "unit" && b.kind === "unit") {
                    const [, ay] = geoToScreen(a.lon, a.lat, 0);
                    const [, by] = geoToScreen(b.lon, b.lat, 0);
                    return ay - by;
                }
                return 0;
            });

            for (const item of sorted) {
                const sel = item.id === mapState.selectedId;
                const hov = item.id === mapState.hoverId;
                if (item.kind === "unit") drawUnitItem(item, sel, hov, visualDark);
                else drawVectorItem(item, sel, hov, visualDark);
            }

            drawDraftOverlay();
            drawHudOverlay(visualDark);
            ctx.restore();
            updateStatusReadout();
        }

        // ==================== HIT TESTING ====================

        function hitTestSelectedHandle(sx, sy) {
            if (!mapState.selectedId) return null;
            const sel = mapState.items.find((it) => it.id === mapState.selectedId);
            if (!sel) return null;
            if (sel.kind === "circle") {
                const [hx, hy] = getCircleRimHandleScreen(sel);
                if (Math.hypot(sx - hx, sy - hy) <= 10) return { type: "circle-radius", item: sel };
            }
            if (Array.isArray(sel.points)) {
                for (let idx = 0; idx < sel.points.length; idx++) {
                    const [vx, vy] = geoToScreen(sel.points[idx][0], sel.points[idx][1], 0);
                    if (Math.hypot(sx - vx, sy - vy) <= 10) return { type: "vertex", item: sel, vertexIdx: idx };
                }
            }
            return null;
        }

        function hitTestItem(sx, sy) {
            for (let i = mapState.items.length - 1; i >= 0; i--) {
                const it = mapState.items[i];
                if (it.kind === "unit") {
                    const [x, y] = geoToScreen(it.lon, it.lat, getUnitElevPx(it));
                    const r = 18 * (it.scale || 1.0);
                    if (Math.hypot(sx - x, sy - y) <= r + 5) return it;
                } else if (it.kind === "label") {
                    const [x, y] = geoToScreen(it.lon, it.lat, mapState.is3D ? 10 : 0);
                    if (Math.abs(sx - x) <= 56 && Math.abs(sy - y) <= 15) return it;
                }
            }
            for (let i = mapState.items.length - 1; i >= 0; i--) {
                const it = mapState.items[i];
                if (it.kind === "arrow" || it.kind === "line") {
                    const pts = (it.points || []).map((p) => geoToScreen(p[0], p[1], 0));
                    for (let k = 1; k < pts.length; k++) {
                        if (pointToSegmentDistSq(sx, sy, pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]) <= 110) {
                            return it;
                        }
                    }
                }
            }
            for (let i = mapState.items.length - 1; i >= 0; i--) {
                const it = mapState.items[i];
                if (it.kind === "circle") {
                    const [lon, lat] = screenToGeo(sx, sy);
                    if (haversineKm(it.lon, it.lat, lon, lat) <= (it.radiusKm || 15) * 1.08) return it;
                } else if (it.kind === "zone") {
                    const pts = (it.points || []).map((p) => geoToScreen(p[0], p[1], 0));
                    if (pts.length >= 3 && pointInPolygon(sx, sy, pts)) return it;
                }
            }
            return null;
        }

        // ==================== DRAFT COMPLETION ====================

        function finishDraft() {
            const pts = mapState.draftPoints;
            if (mapState.tool === "measure") {
                if (pts.length >= 2) mapState.lastMeasurePoints = [...pts];
                mapState.draftPoints = [];
                render();
                return;
            }
            if (!getPermissions().canEdit) {
                mapState.draftPoints = [];
                render();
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
            syncInspectorPanel();
            render();
        }

        function cancelDraft() {
            mapState.draftPoints = [];
            mapState.lastMeasurePoints = [];
            render();
        }

        // ==================== OFFLINE REGION CACHE PREFETCH ====================

        async function cacheCurrentRegionOffline() {
            const style = getTileStyleForBase(mapState.baseStyle) || "satellite";
            const baseZ = getCurrentTileZ();
            const targetZs = [baseZ, Math.min(18, baseZ + 1), Math.min(18, baseZ + 2)];
            const corners = [
                screenToGeo(0, 0),
                screenToGeo(mapState.cssW, 0),
                screenToGeo(0, mapState.cssH),
                screenToGeo(mapState.cssW, mapState.cssH)
            ];
            const minLon = Math.min(...corners.map((c) => c[0]));
            const maxLon = Math.max(...corners.map((c) => c[0]));
            const minLat = Math.min(...corners.map((c) => c[1]));
            const maxLat = Math.max(...corners.map((c) => c[1]));

            const tiles = [];
            for (const z of new Set(targetZs)) {
                const n = 1 << z;
                const x0 = Math.max(0, Math.floor(lonToMercX(minLon) * n));
                const x1 = Math.min(n - 1, Math.floor(lonToMercX(maxLon) * n));
                const y0 = Math.max(0, Math.floor(latToMercY(maxLat) * n));
                const y1 = Math.min(n - 1, Math.floor(latToMercY(minLat) * n));
                for (let x = x0; x <= x1; x++) {
                    for (let y = y0; y <= y1; y++) {
                        tiles.push({ z, x, y });
                        if (tiles.length >= 160) break;
                    }
                    if (tiles.length >= 160) break;
                }
                if (tiles.length >= 160) break;
            }

            const btn = document.getElementById("mapCacheRegionBtn");
            if (btn) { btn.disabled = true; btn.textContent = "⏳ Spremanje..."; }
            try {
                const resp = await fetch(`${tileBaseUrl}/api/map-tiles-prefetch`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ style, tiles })
                });
                const res = await resp.json();
                if (resp.ok && res?.ok) {
                    await onAlert(
                        `Spremljeno ${res.downloaded} satelitskih pločica za ovo područje na poslužitelj.\nUkupno u offline cacheu: ${res.count} pločica (${res.mb} MB).`,
                        "Offline satelitski cache"
                    );
                } else {
                    await onAlert("Preuzimanje pločica nije uspjelo (provjerite internetsku vezu poslužitelja).", "Offline cache");
                }
            } catch (_) {
                await onAlert("Poslužitelj nije dostupan ili nema internet za preuzimanje novih satelitskih pločica.", "Offline cache");
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = "⬇ Cache regiju"; }
            }
        }

        // ==================== MOUSE & KEYBOARD EVENTS ====================

        function getCanvasPoint(e) {
            const rect = canvas.getBoundingClientRect();
            return [e.clientX - rect.left, e.clientY - rect.top];
        }

        canvas.addEventListener("wheel", (e) => {
            e.preventDefault();
            const [sx, sy] = getCanvasPoint(e);
            const factor = e.deltaY < 0 ? 1.26 : 1 / 1.26;
            zoomAt(factor, sx, sy);
        }, { passive: false });

        canvas.addEventListener("mousedown", (e) => {
            const [sx, sy] = getCanvasPoint(e);
            const [lon, lat] = screenToGeo(sx, sy);

            if (e.button === 0 && Math.hypot(sx - (mapState.cssW - 28), sy - 28) <= 18) {
                mapState.yawDeg = 0;
                sync3DControlsUI();
                render();
                return;
            }

            if ((e.button === 2 || (e.button === 0 && e.shiftKey)) && mapState.is3D && mapState.draftPoints.length === 0) {
                isRotatingCam = true;
                dragStartScreen = [sx, sy];
                dragStartCam = { yaw: mapState.yawDeg, pitch: mapState.pitchDeg };
                canvas.style.cursor = "grabbing";
                return;
            }

            if (e.button === 1 || e.button === 2) {
                isPanning = true;
                dragStartScreen = [sx, sy];
                dragStartGeo = [lon, lat];
                dragStartCam = { u: lonToMercX(mapState.centerLon), v: latToMercY(mapState.centerLat) };
                canvas.style.cursor = "grabbing";
                return;
            }
            if (e.button !== 0) return;

            const perms = getPermissions();

            if (mapState.tool === "select") {
                if (perms.canEdit) {
                    const handle = hitTestSelectedHandle(sx, sy);
                    if (handle) {
                        isDraggingItem = true;
                        dragMoved = false;
                        dragStartScreen = [sx, sy];
                        dragStartGeo = [lon, lat];
                        dragItemOrig = JSON.parse(JSON.stringify(handle.item));
                        if (handle.type === "vertex") {
                            dragVertexIdx = handle.vertexIdx;
                            isDraggingCircleRadius = false;
                        } else if (handle.type === "circle-radius") {
                            isDraggingCircleRadius = true;
                            dragVertexIdx = -1;
                        }
                        return;
                    }
                }

                const hit = hitTestItem(sx, sy);
                if (hit) {
                    mapState.selectedId = hit.id;
                    syncInspectorPanel();
                    if (perms.canEdit) {
                        isDraggingItem = true;
                        dragVertexIdx = -1;
                        isDraggingCircleRadius = false;
                        dragMoved = false;
                        dragStartScreen = [sx, sy];
                        dragStartGeo = [lon, lat];
                        dragItemOrig = JSON.parse(JSON.stringify(hit));
                    }
                    render();
                } else {
                    mapState.selectedId = null;
                    syncInspectorPanel();
                    isPanning = true;
                    dragStartScreen = [sx, sy];
                    dragStartGeo = [lon, lat];
                    dragStartCam = { u: lonToMercX(mapState.centerLon), v: latToMercY(mapState.centerLat) };
                    canvas.style.cursor = "grabbing";
                    render();
                }
                return;
            }

            if (mapState.tool === "measure") {
                mapState.lastMeasurePoints = [];
                mapState.draftPoints.push([lon, lat]);
                render();
                return;
            }

            if (!perms.canEdit) {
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
                    lat,
                    rotation: 0,
                    scale: 1.0,
                    showHeading: false,
                    altitudeM: mapState.activeSymbol === "heli" ? 400 : 0
                };
                mapState.selectedId = newItem.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(newItem)) });
                onUpsertItem(newItem);
                syncInspectorPanel();
                render();
                return;
            }

            if (mapState.tool === "circle") {
                const autoRad = Math.max(0.1, Math.round((28 / mapState.zoom) * 100) / 100);
                const newItem = {
                    id: `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
                    kind: "circle",
                    affiliation: mapState.activeAffiliation,
                    label: "Zona djelovanja",
                    notes: "",
                    lon,
                    lat,
                    radiusKm: Math.min(200, autoRad),
                    dashed: mapState.activeDashed
                };
                mapState.selectedId = newItem.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(newItem)) });
                onUpsertItem(newItem);
                syncInspectorPanel();
                render();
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
                    lat
                };
                mapState.selectedId = newItem.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(newItem)) });
                onUpsertItem(newItem);
                syncInspectorPanel();
                render();
                return;
            }

            if (mapState.tool === "arrow" || mapState.tool === "line" || mapState.tool === "zone") {
                mapState.draftPoints.push([lon, lat]);
                render();
            }
        });

        canvas.addEventListener("mousemove", (e) => {
            const [sx, sy] = getCanvasPoint(e);

            if (isRotatingCam && dragStartScreen && dragStartCam) {
                const dx = sx - dragStartScreen[0];
                const dy = sy - dragStartScreen[1];
                mapState.yawDeg = ((dragStartCam.yaw + dx * 0.45) % 360 + 360) % 360;
                mapState.pitchDeg = Math.max(18, Math.min(64, dragStartCam.pitch - dy * 0.28));
                sync3DControlsUI();
                render();
                return;
            }

            if (isPanning && dragStartScreen && dragStartCam) {
                const worldPx = getWorldPx();
                const dx = sx - dragStartScreen[0];
                const dy = (sy - dragStartScreen[1]) / (mapState.is3D ? Math.max(0.42, Math.cos(mapState.pitchDeg * DEG2RAD)) : 1);
                const yawRad = -mapState.yawDeg * DEG2RAD;
                const cosY = Math.cos(yawRad);
                const sinY = Math.sin(yawRad);
                const gx = dx * cosY + dy * sinY;
                const gy = -dx * sinY + dy * cosY;
                const nextU = dragStartCam.u - gx / worldPx;
                const nextV = dragStartCam.v - gy / worldPx;
                mapState.centerLon = Math.max(10, Math.min(23, mercXToLon(nextU)));
                mapState.centerLat = Math.max(40, Math.min(49, mercYToLat(nextV)));
                render();
                return;
            }

            const [lon, lat] = screenToGeo(sx, sy);
            mapState.cursorGeo = [lon, lat];
            mapState.cursorCounty = findCountyAtGeo(lon, lat);

            if (isDraggingItem && dragItemOrig && dragStartGeo) {
                const dxPx = sx - dragStartScreen[0];
                const dyPx = sy - dragStartScreen[1];
                if (Math.hypot(dxPx, dyPx) > 3) dragMoved = true;

                const item = mapState.items.find((it) => it.id === dragItemOrig.id);
                if (item) {
                    if (isDraggingCircleRadius && item.kind === "circle") {
                        const distKm = Math.max(0.1, Math.min(300, haversineKm(item.lon, item.lat, lon, lat)));
                        item.radiusKm = Math.round(distKm * 100) / 100;
                        const radInput = document.getElementById("mapEditRadius");
                        if (radInput) radInput.value = String(item.radiusKm);
                    } else if (dragVertexIdx >= 0 && Array.isArray(item.points)) {
                        item.points[dragVertexIdx] = [
                            Math.round(lon * 100000) / 100000,
                            Math.round(lat * 100000) / 100000
                        ];
                    } else {
                        const dLon = lon - dragStartGeo[0];
                        const dLat = lat - dragStartGeo[1];
                        if (item.kind === "unit" || item.kind === "circle" || item.kind === "label") {
                            item.lon = dragItemOrig.lon + dLon;
                            item.lat = dragItemOrig.lat + dLat;
                        } else if (Array.isArray(dragItemOrig.points)) {
                            item.points = dragItemOrig.points.map((p) => [p[0] + dLon, p[1] + dLat]);
                        }
                    }
                    render();
                }
                return;
            }

            if (mapState.tool === "select") {
                const handle = hitTestSelectedHandle(sx, sy);
                if (handle) {
                    canvas.style.cursor = handle.type === "circle-radius" ? "ew-resize" : "crosshair";
                    updateStatusReadout();
                    return;
                }
                const hit = hitTestItem(sx, sy);
                const nextHover = hit ? hit.id : null;
                canvas.style.cursor = hit ? "move" : "grab";
                if (nextHover !== mapState.hoverId) {
                    mapState.hoverId = nextHover;
                    render();
                } else {
                    updateStatusReadout();
                }
            } else {
                canvas.style.cursor = "crosshair";
                if (mapState.draftPoints.length > 0) render();
                else updateStatusReadout();
            }
        });

        window.addEventListener("mouseup", () => {
            if (isRotatingCam) {
                isRotatingCam = false;
                dragStartScreen = null;
                dragStartCam = null;
                canvas.style.cursor = mapState.tool === "select" ? "grab" : "crosshair";
            }
            if (isPanning) {
                isPanning = false;
                dragStartScreen = null;
                dragStartCam = null;
                dragStartGeo = null;
                canvas.style.cursor = mapState.tool === "select" ? "grab" : "crosshair";
            }
            if (isDraggingItem && dragItemOrig) {
                const movedItem = mapState.items.find((it) => it.id === dragItemOrig.id);
                if (dragMoved && movedItem) {
                    pushUndo({
                        type: "update",
                        prevItem: JSON.parse(JSON.stringify(dragItemOrig)),
                        nextItem: JSON.parse(JSON.stringify(movedItem))
                    });
                    onUpsertItem(movedItem);
                    syncInspectorPanel();
                }
                isDraggingItem = false;
                dragVertexIdx = -1;
                isDraggingCircleRadius = false;
                dragItemOrig = null;
                dragStartScreen = null;
                dragStartGeo = null;
                dragMoved = false;
            }
        });

        canvas.addEventListener("dblclick", (e) => {
            if (mapState.draftPoints.length > 0) {
                e.preventDefault();
                if (mapState.draftPoints.length > 2) mapState.draftPoints.pop();
                finishDraft();
            }
        });

        canvas.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            if (mapState.draftPoints.length > 0) finishDraft();
        });

        window.addEventListener("keydown", (e) => {
            const viewMap = document.getElementById("viewMap");
            if (!viewMap || !viewMap.classList.contains("active")) return;
            const tag = (document.activeElement?.tagName || "").toLowerCase();
            if (tag === "input" || tag === "textarea" || tag === "select") return;

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
                e.preventDefault();
                performUndo();
                return;
            }
            if (e.key === "Escape") {
                if (mapState.draftPoints.length > 0 || mapState.lastMeasurePoints.length > 0) cancelDraft();
                else setTool("select");
            } else if (e.key === "Enter" && mapState.draftPoints.length > 0) {
                finishDraft();
            } else if ((e.key === "Delete" || e.key === "Backspace") && mapState.selectedId) {
                if (getPermissions().canEdit) {
                    const target = mapState.items.find((it) => it.id === mapState.selectedId);
                    if (target) pushUndo({ type: "delete", prevItem: JSON.parse(JSON.stringify(target)) });
                    onDeleteItem(mapState.selectedId);
                    mapState.selectedId = null;
                    syncInspectorPanel();
                }
            } else if (mapState.is3D && (e.key === "q" || e.key === "Q")) {
                mapState.yawDeg = (mapState.yawDeg - 10 + 360) % 360;
                sync3DControlsUI();
                render();
            } else if (mapState.is3D && (e.key === "e" || e.key === "E")) {
                mapState.yawDeg = (mapState.yawDeg + 10) % 360;
                sync3DControlsUI();
                render();
            } else if (e.key === "+" || e.key === "=") {
                zoomAt(1.35);
            } else if (e.key === "-") {
                zoomAt(1 / 1.35);
            }
        });

        // ==================== UI BINDINGS & INSPECTOR ====================

        function setBaseStyle(nextStyle) {
            mapState.baseStyle = nextStyle;
            syncStyleButtonsUI();
            syncZoomSliderUI();
            render();
        }

        function setTool(nextTool) {
            mapState.tool = nextTool;
            mapState.draftPoints = [];
            document.querySelectorAll("[data-map-tool]").forEach((btn) => {
                btn.classList.toggle("active", btn.dataset.mapTool === nextTool);
            });
            const unitPaletteWrap = document.getElementById("mapSymbolPaletteWrap");
            const prevVis = unitPaletteWrap ? unitPaletteWrap.style.display : "";
            if (unitPaletteWrap) {
                unitPaletteWrap.style.display = nextTool === "unit" ? "flex" : "none";
            }
            const finishDraftBtn = document.getElementById("mapFinishDraftBtn");
            if (finishDraftBtn) {
                finishDraftBtn.style.display = ["arrow", "line", "zone", "measure"].includes(nextTool) ? "inline-flex" : "none";
            }
            canvas.style.cursor = nextTool === "select" ? "grab" : "crosshair";
            updateStatusReadout();
            if (unitPaletteWrap && unitPaletteWrap.style.display !== prevVis) {
                requestAnimationFrame(() => resize());
            } else {
                render();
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
            const coordEl = document.getElementById("mapCoordsReadout");
            if (coordEl) {
                const zoomTxt = mapState.zoom >= 10 ? `${Math.round(mapState.zoom)}×` : `${mapState.zoom.toFixed(1)}×`;
                const styleLabel = { vector: "Vektor", satellite: "Satelit", hybrid: "Hibrid", topo: "Topo" }[mapState.baseStyle] || "Karta";
                const modeTxt = `${styleLabel}${mapState.is3D ? " 3D" : ""}`;
                const tileInfo = isSatelliteActive() ? ` Z${getCurrentTileZ()}` : "";
                if (mapState.cursorGeo) {
                    const [lon, lat] = mapState.cursorGeo;
                    const countyTxt = mapState.cursorCounty ? ` • ${mapState.cursorCounty}` : "";
                    coordEl.textContent = `${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E${countyTxt} • ${modeTxt} ${zoomTxt}${tileInfo}`;
                } else {
                    coordEl.textContent = `Republika Hrvatska (WGS84) • ${modeTxt} ${zoomTxt}${tileInfo}`;
                }
            }

            const hintEl = document.getElementById("mapToolHint");
            if (hintEl) {
                const hints = {
                    select: mapState.is3D
                        ? "Klik za uređivanje • Povuci oznaku/vrh • Desni klik ili Shift+povlačenje za 3D rotaciju (Q/E) • Kotačić za max zoom (Z18)"
                        : "Klik na oznaku za uređivanje ili povuci vrh • Kotačić za max zoom do 1200× (Z18 / 10 m) • Ctrl+Z poništi",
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
            if (countEl) countEl.textContent = `${mapState.items.length} oznaka`;

            const perms = getPermissions();
            const permBtn = document.getElementById("mapTogglePermBtn");
            if (permBtn) {
                permBtn.style.display = perms.isCommanderOrAdmin ? "inline-flex" : "none";
                permBtn.textContent = mapState.allowAllEdit ? "🔓 Uređuju: Svi" : "🔒 Uređuju: Samo ADM/ZAP";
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
                const listHtml = mapState.items.length === 0
                    ? `<div class="tcc-map-empty-hint">Karta je prazna.<br>Odaberite alat gore (Jedinica, Smjer, Zona...) i kliknite na kartu.<br><br><strong>Savjet:</strong> Koristite <b>Satelit / Hibrid</b>, <b>3D Nagib</b> i zoom do <b>Z18 (10 m)</b>. Gumb <b>⬇ Cache regiju</b> sprema satelitske slike na server za 100% offline LAN rad!</div>`
                    : `<div class="tcc-map-items-list">${mapState.items.slice().reverse().map((it) => {
                        const aff = AFFILIATIONS[it.affiliation] || AFFILIATIONS.friendly;
                        const kindNames = { unit: SYMBOL_MAP[it.symbol]?.label || "Jedinica", arrow: "Smjer", line: "Linija", zone: "Zona", circle: "Krug", label: "Bilješka" };
                        return `
                            <button type="button" class="tcc-map-list-row" data-select-item="${it.id}">
                                <span class="tcc-map-list-dot" style="background:${aff.stroke};"></span>
                                <span class="tcc-map-list-text">
                                    <strong>${escapeHtml(it.label || kindNames[it.kind] || it.kind)}</strong>
                                    <small>${escapeHtml(kindNames[it.kind] || it.kind)} • ${escapeHtml(it.author || "")}</small>
                                </span>
                            </button>`;
                    }).join("")}</div>`;

                box.innerHTML = `<div class="tcc-map-insp-section-title">AKTIVNE OZNAKE (${mapState.items.length})</div>${listHtml}`;
                box.querySelectorAll("[data-select-item]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        const target = mapState.items.find((x) => x.id === btn.dataset.selectItem);
                        if (!target) return;
                        mapState.selectedId = target.id;
                        if (typeof target.lon === "number" && typeof target.lat === "number") {
                            mapState.centerLon = target.lon;
                            mapState.centerLat = target.lat;
                        } else if (Array.isArray(target.points) && target.points.length > 0) {
                            mapState.centerLon = target.points[0][0];
                            mapState.centerLat = target.points[0][1];
                        }
                        syncInspectorPanel();
                        render();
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
                    <span>Visina u 3D / Zrak (<strong id="mapEditAltVal">${item.altitudeM || 0} m</strong>)</span>
                    <input type="range" id="mapEditAltitude" min="0" max="5000" step="50" value="${item.altitudeM || 0}" ${dis}>
                </label>
                <label class="tcc-map-field">
                    <span>Veličina ikone (<strong id="mapEditScaleVal">${(item.scale || 1).toFixed(1)}×</strong>)</span>
                    <input type="range" id="mapEditScale" min="0.7" max="1.7" step="0.1" value="${item.scale || 1.0}" ${dis}>
                </label>
            ` : "";

            const circleExtra = item.kind === "circle" ? `
                <label class="tcc-map-field">
                    <span>Radijus zone (km, min 0.1)</span>
                    <input type="number" id="mapEditRadius" min="0.1" max="300" step="0.5" value="${item.radiusKm || 15}" ${dis}>
                </label>
            ` : "";

            const dashedExtra = ["arrow", "line", "zone", "circle"].includes(item.kind) ? `
                <label class="tcc-map-check-row">
                    <input type="checkbox" id="mapEditDashed" ${item.dashed ? "checked" : ""} ${dis}>
                    <span>Isprekidana linija (planirano)</span>
                </label>
            ` : "";

            let metricsHtml = "";
            if (typeof item.lon === "number") {
                metricsHtml = `<div><strong>Pozicija:</strong> ${item.lat.toFixed(5)}° N, ${item.lon.toFixed(5)}° E</div>`;
            } else if (Array.isArray(item.points) && item.points.length >= 2) {
                let lenKm = 0;
                for (let i = 1; i < item.points.length; i++) {
                    lenKm += haversineKm(item.points[i - 1][0], item.points[i - 1][1], item.points[i][0], item.points[i][1]);
                }
                if (item.kind === "zone") {
                    const area = polygonAreaKm2(item.points);
                    metricsHtml = `<div><strong>Površina:</strong> ${area < 1 ? `${(area * 100).toFixed(1)} ha` : `${area.toFixed(1)} km²`} (${item.points.length} vrhova)</div>`;
                } else {
                    metricsHtml = `<div><strong>Duljina:</strong> ${formatDist(lenKm)} (${item.points.length} točaka)</div>`;
                }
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
                        <button type="button" id="mapSaveEditBtn" class="tcc-sub-primary-btn">Spremi</button>
                        <button type="button" id="mapDuplicateSelectedBtn" class="tcc-subtle-btn" title="Dupliciraj oznaku">⧉ Kopiraj</button>
                        <button type="button" id="mapDeleteSelectedBtn" class="tcc-leave-ch-header-btn">Obriši</button>
                    </div>
                ` : `<div class="tcc-map-empty-hint">Samo pregled (uređivanje zaključano).</div>`}
            `;

            document.getElementById("mapDeselectBtn")?.addEventListener("click", () => {
                mapState.selectedId = null;
                syncInspectorPanel();
                render();
            });

            const beforeEditSnap = JSON.parse(JSON.stringify(item));

            const applyLiveEdit = (persist = false, fromRotationSlider = false) => {
                if (!canEdit) return;
                item.label = (document.getElementById("mapEditLabel")?.value || "").trim().slice(0, 80);
                item.affiliation = document.getElementById("mapEditAff")?.value || item.affiliation;
                item.notes = (document.getElementById("mapEditNotes")?.value || "").trim().slice(0, 300);
                if (item.kind === "unit") {
                    item.symbol = document.getElementById("mapEditSymbol")?.value || item.symbol;
                    item.echelon = document.getElementById("mapEditEchelon")?.value || "";
                    item.rotation = Number(document.getElementById("mapEditRotation")?.value || 0);
                    if (fromRotationSlider) {
                        const chk = document.getElementById("mapEditShowHeading");
                        if (chk && !chk.checked) chk.checked = true;
                    }
                    item.showHeading = Boolean(document.getElementById("mapEditShowHeading")?.checked);
                    item.altitudeM = Number(document.getElementById("mapEditAltitude")?.value || 0);
                    item.scale = Number(document.getElementById("mapEditScale")?.value || 1);
                    const rv = document.getElementById("mapEditRotVal");
                    if (rv) rv.textContent = `${item.rotation}° ${cardinalFromDeg(item.rotation)}`;
                    const av = document.getElementById("mapEditAltVal");
                    if (av) av.textContent = `${item.altitudeM} m`;
                    const sv = document.getElementById("mapEditScaleVal");
                    if (sv) sv.textContent = `${item.scale.toFixed(1)}×`;
                }
                if (item.kind === "circle") {
                    item.radiusKm = Math.max(0.1, Math.min(300, Number(document.getElementById("mapEditRadius")?.value || 15)));
                }
                if (["arrow", "line", "zone", "circle"].includes(item.kind)) {
                    item.dashed = Boolean(document.getElementById("mapEditDashed")?.checked);
                }
                render();
                if (persist) {
                    pushUndo({ type: "update", prevItem: beforeEditSnap, nextItem: JSON.parse(JSON.stringify(item)) });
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
            ["mapEditScale", "mapEditAltitude"].forEach((id) => {
                const el = document.getElementById(id);
                el?.addEventListener("input", () => applyLiveEdit(false));
                el?.addEventListener("change", () => applyLiveEdit(true));
            });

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
                const offsetDeg = Math.max(0.0005, 0.08 / mapState.zoom);
                if (typeof clone.lon === "number") {
                    clone.lon += offsetDeg;
                    clone.lat -= offsetDeg * 0.6;
                } else if (Array.isArray(clone.points)) {
                    clone.points = clone.points.map((p) => [p[0] + offsetDeg, p[1] - offsetDeg * 0.6]);
                }
                mapState.selectedId = clone.id;
                pushUndo({ type: "create", nextItem: JSON.parse(JSON.stringify(clone)) });
                onUpsertItem(clone);
                syncInspectorPanel();
                render();
            });

            document.getElementById("mapDeleteSelectedBtn")?.addEventListener("click", () => {
                const delId = item.id;
                pushUndo({ type: "delete", prevItem: JSON.parse(JSON.stringify(item)) });
                mapState.selectedId = null;
                onDeleteItem(delId);
                syncInspectorPanel();
                render();
            });
        }

        function populateJumpLocations() {
            const sel = document.getElementById("mapJumpSelect");
            if (!sel) return;
            sel.innerHTML = [
                `<option value="">📍 Skok na lokaciju...</option>`,
                `<option value="fit">🇭🇷 Cijela Republika Hrvatska (1×)</option>`,
                `<optgroup label="Vojne lokacije i poligoni">`,
                ...(data.militarySites || []).map((s) => `<option value="loc:${s.lon}:${s.lat}:85">${escapeHtml(s.name)}</option>`),
                `</optgroup>`,
                `<optgroup label="Veći gradovi">`,
                ...(data.cities || []).filter((c) => c.tier === 1).map((c) => `<option value="loc:${c.lon}:${c.lat}:45">${escapeHtml(c.name)}</option>`),
                `</optgroup>`,
                `<optgroup label="Planine / Reljef">`,
                ...(data.reliefPeaks || []).slice(0, 8).map((p) => `<option value="loc:${p.lon}:${p.lat}:14">${escapeHtml(p.name)} (${p.elevM}m)</option>`),
                `</optgroup>`
            ].join("");
            sel.addEventListener("change", () => {
                const val = sel.value;
                if (!val) return;
                if (val === "fit") fitCroatia();
                else if (val.startsWith("loc:")) {
                    const parts = val.split(":");
                    jumpToLocation(Number(parts[1]), Number(parts[2]), Number(parts[3]) || 45);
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

            document.querySelectorAll("[data-map-layer]").forEach((chk) => {
                chk.addEventListener("change", () => {
                    mapState.layers[chk.dataset.mapLayer] = Boolean(chk.checked);
                    render();
                });
            });

            document.getElementById("mapDashedToggle")?.addEventListener("change", (e) => {
                mapState.activeDashed = Boolean(e.target.checked);
            });

            document.getElementById("mapFinishDraftBtn")?.addEventListener("click", finishDraft);
            document.getElementById("mapUndoBtn")?.addEventListener("click", performUndo);
            document.getElementById("mapCacheRegionBtn")?.addEventListener("click", cacheCurrentRegionOffline);
            document.getElementById("mapZoomInBtn")?.addEventListener("click", () => zoomAt(1.5));
            document.getElementById("mapZoomOutBtn")?.addEventListener("click", () => zoomAt(1 / 1.5));
            document.getElementById("mapFitBtn")?.addEventListener("click", fitCroatia);
            document.getElementById("mapMaxZoomBtn")?.addEventListener("click", () => setZoomAbsolute(650));

            document.getElementById("mapZoomSlider")?.addEventListener("input", (e) => {
                const pct = Number(e.target.value) / 100;
                const minL = Math.log(mapState.minZoom);
                const maxL = Math.log(mapState.maxZoom);
                setZoomAbsolute(Math.exp(minL + pct * (maxL - minL)));
            });

            document.getElementById("map3DToggleBtn")?.addEventListener("click", () => {
                mapState.is3D = !mapState.is3D;
                if (!mapState.is3D) mapState.yawDeg = 0;
                sync3DControlsUI();
                render();
            });

            document.getElementById("mapPitchSlider")?.addEventListener("input", (e) => {
                mapState.pitchDeg = Number(e.target.value);
                sync3DControlsUI();
                render();
            });

            document.getElementById("mapYawSlider")?.addEventListener("input", (e) => {
                mapState.yawDeg = Number(e.target.value);
                sync3DControlsUI();
                render();
            });

            document.getElementById("mapReset3DCamBtn")?.addEventListener("click", () => {
                mapState.pitchDeg = 48;
                mapState.yawDeg = 0;
                sync3DControlsUI();
                render();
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
                }
            });

            document.getElementById("mapExportPngBtn")?.addEventListener("click", () => {
                const prevSel = mapState.selectedId;
                mapState.selectedId = null;
                render();
                const dataUrl = canvas.toDataURL("image/png");
                mapState.selectedId = prevSel;
                render();
                const a = document.createElement("a");
                a.href = dataUrl;
                a.download = `TCS-Karta-RH-${mapState.baseStyle}${mapState.is3D ? "-3D" : ""}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.png`;
                document.body.appendChild(a);
                a.click();
                a.remove();
            });

            document.getElementById("mapShareToChatBtn")?.addEventListener("click", async () => {
                if (typeof onSharePngToChat !== "function") return;
                const prevSel = mapState.selectedId;
                mapState.selectedId = null;
                render();
                const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
                mapState.selectedId = prevSel;
                render();
                if (blob) onSharePngToChat(blob);
            });
        }

        bindToolbarEvents();
        setBaseStyle("hybrid");
        setTool("select");
        setAffiliation("friendly");
        syncZoomSliderUI();
        sync3DControlsUI();

        window.addEventListener("resize", () => {
            const viewMap = document.getElementById("viewMap");
            if (viewMap && viewMap.classList.contains("active")) resize();
        });

        return {
            setServerState(serverMap) {
                if (!serverMap || typeof serverMap !== "object") return;
                mapState.items = Array.isArray(serverMap.items) ? serverMap.items.map((x) => ({ ...x })) : [];
                if (typeof serverMap.allowAllEdit === "boolean") mapState.allowAllEdit = serverMap.allowAllEdit;
                mapState.updatedAt = serverMap.updatedAt || null;
                if (mapState.selectedId && !mapState.items.some((it) => it.id === mapState.selectedId)) {
                    mapState.selectedId = null;
                }
                syncInspectorPanel();
                render();
            },
            resize,
            fitCroatia,
            render,
            onThemeChange() { render(); }
        };
    }

    window.createTacticalMapController = createTacticalMapController;
})();
