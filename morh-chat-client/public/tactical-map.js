/* Tactical Chat System (TCS) — Offline Interactive Tactical Map of Croatia
 * 100% offline vector map (21 counties, islands, cities, military sites, highways, rivers)
 * with realtime Socket.IO collaboration for tactical units, arrows, frontlines, zones & ruler.
 */
(function () {
    "use strict";

    const AFFILIATIONS = {
        friendly: { label: "Prijateljske (Plavi)", stroke: "#2563eb", fill: "rgba(37, 99, 235, 0.22)", badge: "#1d4ed8", text: "#ffffff", darkStroke: "#60a5fa", darkFill: "rgba(59, 130, 246, 0.26)" },
        hostile:  { label: "Protivničke (Crveni)", stroke: "#dc2626", fill: "rgba(220, 38, 38, 0.22)", badge: "#b91c1c", text: "#ffffff", darkStroke: "#f87171", darkFill: "rgba(239, 68, 68, 0.26)" },
        neutral:  { label: "Neutralne (Zeleni)",   stroke: "#16a34a", fill: "rgba(22, 163, 74, 0.22)", badge: "#15803d", text: "#ffffff", darkStroke: "#4ade80", darkFill: "rgba(34, 197, 94, 0.24)" },
        unknown:  { label: "Nepoznato (Žuti)",     stroke: "#d97706", fill: "rgba(217, 119, 6, 0.22)", badge: "#b45309", text: "#ffffff", darkStroke: "#fbbf24", darkFill: "rgba(245, 158, 11, 0.24)" }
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

    const SYMBOL_MAP = Object.fromEntries(SYMBOLS.map((s) => [s.id, s]));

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

    function createTacticalMapController(opts) {
        const data = window.TCS_CROATIA_MAP_DATA;
        const canvas = document.getElementById("tacticalMapCanvas");
        if (!canvas || !data) {
            return {
                setServerState() {},
                resize() {},
                render() {},
                onThemeChange() {}
            };
        }

        const ctx = canvas.getContext("2d");
        const getPermissions = opts.getPermissions || (() => ({ canEdit: true, isCommanderOrAdmin: false }));
        const onUpsertItem = opts.onUpsertItem || (() => {});
        const onDeleteItem = opts.onDeleteItem || (() => {});
        const onClearMap = opts.onClearMap || (() => {});
        const onTogglePermissions = opts.onTogglePermissions || (() => {});
        const onSharePngToChat = opts.onSharePngToChat || null;
        const onConfirm = opts.onConfirm || ((msg) => Promise.resolve(window.confirm(msg)));
        const onAlert = opts.onAlert || ((msg) => Promise.resolve(window.alert(msg)));

        // Projection anchor for Croatia (centered at ~16.45E, 44.55N)
        const REF_LAT = 44.65;
        const COS_LAT = Math.cos(REF_LAT * DEG2RAD);
        const BOUNDS = data.bounds;
        const WORLD_W = (BOUNDS.maxLon - BOUNDS.minLon) * COS_LAT;
        const WORLD_H = BOUNDS.maxLat - BOUNDS.minLat;

        // Interactive state
        const mapState = {
            items: [],
            allowAllEdit: true,
            updatedAt: null,
            tool: "select",          // select | unit | arrow | line | zone | circle | label | measure
            activeSymbol: "infantry",
            activeAffiliation: "friendly",
            activeDashed: false,
            selectedId: null,
            hoverId: null,
            draftPoints: [],         // For arrow, line, zone, measure
            cursorGeo: null,
            cursorCounty: "",
            layers: {
                counties: true,
                cities: true,
                military: true,
                highways: true,
                rivers: true,
                grid: true
            },
            // Camera (center in geo coords + zoom multiplier relative to fit)
            centerLon: 16.38,
            centerLat: 44.52,
            zoom: 1.0,
            minZoom: 0.75,
            maxZoom: 16.0,
            cssW: 900,
            cssH: 560,
            dpr: window.devicePixelRatio || 1
        };

        // Dragging state
        let isPanning = false;
        let isDraggingItem = false;
        let dragStartScreen = null;
        let dragStartCenter = null;
        let dragItemOrig = null;
        let dragMoved = false;

        function getBaseScale() {
            const pad = 18;
            const availW = Math.max(120, mapState.cssW - pad * 2);
            const availH = Math.max(120, mapState.cssH - pad * 2);
            return Math.min(availW / WORLD_W, availH / WORLD_H);
        }

        function geoToScreen(lon, lat) {
            const pxPerDeg = getBaseScale() * mapState.zoom;
            const x = mapState.cssW / 2 + (lon - mapState.centerLon) * COS_LAT * pxPerDeg;
            const y = mapState.cssH / 2 - (lat - mapState.centerLat) * pxPerDeg;
            return [x, y];
        }

        function screenToGeo(x, y) {
            const pxPerDeg = getBaseScale() * mapState.zoom;
            const lon = mapState.centerLon + (x - mapState.cssW / 2) / (COS_LAT * pxPerDeg);
            const lat = mapState.centerLat - (y - mapState.cssH / 2) / pxPerDeg;
            return [lon, lat];
        }

        function kmToPixels(km) {
            const degLat = km / 111.32;
            return degLat * getBaseScale() * mapState.zoom;
        }

        function isDarkTheme() {
            return document.body.classList.contains("tcc-dark");
        }

        function getAffStyle(affKey) {
            const base = AFFILIATIONS[affKey] || AFFILIATIONS.friendly;
            const dark = isDarkTheme();
            return {
                ...base,
                stroke: dark ? base.darkStroke : base.stroke,
                fill: dark ? base.darkFill : base.fill
            };
        }

        function fitCroatia() {
            mapState.centerLon = (BOUNDS.minLon + BOUNDS.maxLon) / 2 - 0.08;
            mapState.centerLat = (BOUNDS.minLat + BOUNDS.maxLat) / 2;
            mapState.zoom = 1.0;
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
            render();
        }

        function findCountyAtGeo(lon, lat) {
            for (const c of data.counties) {
                for (const poly of c.polygons) {
                    if (poly[0] && pointInPolygon(lon, lat, poly[0])) {
                        return c.name;
                    }
                }
            }
            return "";
        }

        // ==================== DRAWING HELPERS ====================

        function drawGrid(dark) {
            const topLeft = screenToGeo(0, 0);
            const botRight = screenToGeo(mapState.cssW, mapState.cssH);
            const minLon = Math.min(topLeft[0], botRight[0]);
            const maxLon = Math.max(topLeft[0], botRight[0]);
            const minLat = Math.min(topLeft[1], botRight[1]);
            const maxLat = Math.max(topLeft[1], botRight[1]);

            let step = 1.0;
            if (mapState.zoom >= 6) step = 0.1;
            else if (mapState.zoom >= 3) step = 0.25;
            else if (mapState.zoom >= 1.6) step = 0.5;

            ctx.save();
            ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.12)" : "rgba(15, 23, 42, 0.08)";
            ctx.lineWidth = 1;
            ctx.font = "600 9.5px Consolas, monospace";
            ctx.fillStyle = dark ? "rgba(148, 163, 184, 0.55)" : "rgba(71, 85, 105, 0.65)";

            const startLon = Math.ceil(minLon / step) * step;
            for (let lon = startLon; lon <= maxLon; lon += step) {
                const [x] = geoToScreen(lon, minLat);
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, mapState.cssH);
                ctx.stroke();
                ctx.fillText(`${lon.toFixed(step < 0.5 ? 2 : 1)}°E`, x + 3, 12);
            }

            const startLat = Math.ceil(minLat / step) * step;
            for (let lat = startLat; lat <= maxLat; lat += step) {
                const [, y] = geoToScreen(minLon, lat);
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(mapState.cssW, y);
                ctx.stroke();
                ctx.fillText(`${lat.toFixed(step < 0.5 ? 2 : 1)}°N`, 6, y - 3);
            }
            ctx.restore();
        }

        function drawCroatiaBase(dark) {
            // Sea / Canvas background
            const bgGrad = ctx.createLinearGradient(0, 0, 0, mapState.cssH);
            if (dark) {
                bgGrad.addColorStop(0, "#0b1522");
                bgGrad.addColorStop(1, "#0f1e30");
            } else {
                bgGrad.addColorStop(0, "#dceaf7");
                bgGrad.addColorStop(1, "#cfe2f3");
            }
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, 0, mapState.cssW, mapState.cssH);

            if (mapState.layers.grid) {
                drawGrid(dark);
            }

            // Adriatic Sea label
            const [seaX, seaY] = geoToScreen(14.65, 43.35);
            ctx.save();
            ctx.font = "italic 600 13px Segoe UI, sans-serif";
            ctx.fillStyle = dark ? "rgba(125, 211, 252, 0.25)" : "rgba(30, 64, 175, 0.24)";
            ctx.textAlign = "center";
            ctx.fillText("J A D R A N S K O   M O R E", seaX, seaY);
            ctx.restore();

            // Neighbor labels (subtle orientation cues)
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

            // Draw Croatia counties polygons
            ctx.save();
            for (let i = 0; i < data.counties.length; i++) {
                const county = data.counties[i];
                ctx.beginPath();
                for (const poly of county.polygons) {
                    for (const ring of poly) {
                        if (!ring || ring.length < 3) continue;
                        const [sx, sy] = geoToScreen(ring[0][0], ring[0][1]);
                        ctx.moveTo(sx, sy);
                        for (let k = 1; k < ring.length; k++) {
                            const [px, py] = geoToScreen(ring[k][0], ring[k][1]);
                            ctx.lineTo(px, py);
                        }
                        ctx.closePath();
                    }
                }
                const isHoveredCounty = mapState.cursorCounty && mapState.cursorCounty === county.name && mapState.layers.counties;
                if (dark) {
                    ctx.fillStyle = isHoveredCounty ? "#243b30" : (i % 2 === 0 ? "#1a2a24" : "#1d3028");
                } else {
                    ctx.fillStyle = isHoveredCounty ? "#dff0d8" : (i % 2 === 0 ? "#edf3e8" : "#e6efe0");
                }
                ctx.fill("evenodd");

                ctx.strokeStyle = mapState.layers.counties
                    ? (dark ? "rgba(74, 222, 128, 0.36)" : "rgba(22, 101, 52, 0.34)")
                    : (dark ? "rgba(74, 222, 128, 0.16)" : "rgba(22, 101, 52, 0.16)");
                ctx.lineWidth = mapState.layers.counties ? 1.15 : 0.7;
                ctx.stroke();
            }
            ctx.restore();

            // Rivers
            if (mapState.layers.rivers) {
                ctx.save();
                ctx.strokeStyle = dark ? "rgba(56, 189, 248, 0.45)" : "rgba(37, 99, 235, 0.42)";
                ctx.lineWidth = Math.min(2.6, 1.3 * Math.sqrt(mapState.zoom));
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

            // Highways
            if (mapState.layers.highways) {
                ctx.save();
                ctx.strokeStyle = dark ? "rgba(251, 191, 36, 0.34)" : "rgba(217, 119, 6, 0.42)";
                ctx.lineWidth = Math.min(2.4, 1.2 * Math.sqrt(mapState.zoom));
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

            // County labels (at zoom >= 1.55)
            if (mapState.layers.counties && mapState.zoom >= 1.55) {
                ctx.save();
                ctx.font = "600 9.5px Segoe UI, sans-serif";
                ctx.textAlign = "center";
                ctx.fillStyle = dark ? "rgba(134, 239, 172, 0.45)" : "rgba(22, 101, 52, 0.48)";
                for (const c of data.counties) {
                    const [cx, cy] = geoToScreen(c.center[0], c.center[1]);
                    ctx.fillText(c.name.toUpperCase(), cx, cy);
                }
                ctx.restore();
            }

            // Island labels (at zoom >= 1.35)
            if (mapState.layers.cities && mapState.zoom >= 1.35) {
                ctx.save();
                ctx.font = "italic 500 9px Segoe UI, sans-serif";
                ctx.textAlign = "center";
                ctx.fillStyle = dark ? "rgba(186, 230, 253, 0.62)" : "rgba(30, 58, 138, 0.62)";
                for (const isl of data.islands) {
                    const [ix, iy] = geoToScreen(isl.lon, isl.lat);
                    ctx.fillText(isl.name, ix, iy);
                }
                ctx.restore();
            }

            // Military sites / training grounds
            if (mapState.layers.military) {
                ctx.save();
                for (const site of data.militarySites) {
                    const [sx, sy] = geoToScreen(site.lon, site.lat);
                    if (sx < -40 || sx > mapState.cssW + 40 || sy < -40 || sy > mapState.cssH + 40) continue;
                    // Draw subtle tactical diamond/star base marker
                    ctx.fillStyle = dark ? "rgba(74, 222, 128, 0.85)" : "rgba(21, 128, 61, 0.88)";
                    ctx.beginPath();
                    ctx.moveTo(sx, sy - 4.5);
                    ctx.lineTo(sx + 4.5, sy);
                    ctx.lineTo(sx, sy + 4.5);
                    ctx.lineTo(sx - 4.5, sy);
                    ctx.closePath();
                    ctx.fill();
                    ctx.strokeStyle = dark ? "#052e16" : "#ffffff";
                    ctx.lineWidth = 1;
                    ctx.stroke();

                    if (mapState.zoom >= 1.45) {
                        ctx.font = "700 9px Consolas, monospace";
                        ctx.textAlign = "left";
                        ctx.fillStyle = dark ? "rgba(134, 239, 172, 0.92)" : "#14532d";
                        ctx.fillText(mapState.zoom >= 2.6 ? site.name : site.code, sx + 7, sy + 3);
                    }
                }
                ctx.restore();
            }

            // Cities
            if (mapState.layers.cities) {
                ctx.save();
                for (const city of data.cities) {
                    if (city.tier === 2 && mapState.zoom < 1.7) continue;
                    const [cx, cy] = geoToScreen(city.lon, city.lat);
                    if (cx < -50 || cx > mapState.cssW + 50 || cy < -30 || cy > mapState.cssH + 30) continue;

                    const r = city.capital ? 4.2 : (city.tier === 1 ? 2.8 : 2.1);
                    ctx.beginPath();
                    ctx.arc(cx, cy, r, 0, Math.PI * 2);
                    ctx.fillStyle = city.capital
                        ? (dark ? "#fbbf24" : "#b91c1c")
                        : (dark ? "#e2e8f0" : "#1e293b");
                    ctx.fill();
                    ctx.strokeStyle = dark ? "#0f172a" : "#ffffff";
                    ctx.lineWidth = 1.2;
                    ctx.stroke();

                    ctx.font = city.capital
                        ? "800 11.5px Segoe UI, sans-serif"
                        : (city.tier === 1 ? "600 10px Segoe UI, sans-serif" : "500 9.5px Segoe UI, sans-serif");
                    ctx.textAlign = "left";
                    // Halo for crisp readability
                    ctx.lineWidth = 2.6;
                    ctx.strokeStyle = dark ? "rgba(11, 21, 34, 0.85)" : "rgba(255, 255, 255, 0.88)";
                    ctx.strokeText(city.name, cx + r + 4, cy + 3.5);
                    ctx.fillStyle = dark ? "#f1f5f9" : "#0f172a";
                    ctx.fillText(city.name, cx + r + 4, cy + 3.5);
                }
                ctx.restore();
            }
        }

        function drawUnitSymbolInner(symbol, x, y, r, color) {
            ctx.save();
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = Math.max(1.5, r * 0.13);
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            switch (symbol) {
                case "infantry": {
                    // NATO crossed X
                    const dx = r * 0.72;
                    const dy = r * 0.48;
                    ctx.beginPath();
                    ctx.moveTo(x - dx, y - dy);
                    ctx.lineTo(x + dx, y + dy);
                    ctx.moveTo(x + dx, y - dy);
                    ctx.lineTo(x - dx, y + dy);
                    ctx.stroke();
                    break;
                }
                case "armor": {
                    // NATO tank oval track
                    const w = r * 0.72;
                    const h = r * 0.36;
                    ctx.beginPath();
                    ctx.roundRect(x - w, y - h, w * 2, h * 2, h);
                    ctx.stroke();
                    break;
                }
                case "vehicle": {
                    // Wheeled armored vehicle / truck
                    const w = r * 0.68;
                    const h = r * 0.34;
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
                    // NATO rotary wing bowtie
                    const w = r * 0.68;
                    const h = r * 0.38;
                    ctx.beginPath();
                    ctx.moveTo(x - w, y - h);
                    ctx.lineTo(x + w, y + h);
                    ctx.lineTo(x + w, y - h);
                    ctx.lineTo(x - w, y + h);
                    ctx.closePath();
                    ctx.fill();
                    break;
                }
                case "artillery": {
                    // NATO artillery solid dot
                    ctx.beginPath();
                    ctx.arc(x, y, r * 0.34, 0, Math.PI * 2);
                    ctx.fill();
                    break;
                }
                case "airdef": {
                    // NATO air defense dome arc
                    ctx.beginPath();
                    ctx.arc(x, y + r * 0.42, r * 0.65, Math.PI, 0);
                    ctx.stroke();
                    break;
                }
                case "hq": {
                    // Command post HQ + flagstaff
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
                    // NATO diagonal recon line + dot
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
                    // Logistics horizontal bar + "LOG"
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
                    // Medical cross
                    const s = r * 0.52;
                    ctx.lineWidth = Math.max(2.4, r * 0.22);
                    ctx.beginPath();
                    ctx.moveTo(x - s, y);
                    ctx.lineTo(x + s, y);
                    ctx.moveTo(x, y - s);
                    ctx.lineTo(x, y + s);
                    ctx.stroke();
                    break;
                }
                case "checkpoint": {
                    // KT badge
                    ctx.font = `800 ${Math.round(r * 0.75)}px Segoe UI, sans-serif`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText("KT", x, y + 1);
                    break;
                }
                case "hazard": {
                    // Warning triangle + !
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

        function drawUnitItem(item, isSelected, isHover, dark) {
            const [x, y] = geoToScreen(item.lon, item.lat);
            const aff = getAffStyle(item.affiliation);
            const scale = item.scale || 1.0;
            const r = 16 * scale;

            ctx.save();

            // Optional heading arrow
            if (item.showHeading || (typeof item.rotation === "number" && item.rotation !== 0 && item.showHeading !== false)) {
                const rad = ((item.rotation || 0) - 90) * DEG2RAD;
                const len = r * 2.15;
                const ex = x + Math.cos(rad) * len;
                const ey = y + Math.sin(rad) * len;
                ctx.strokeStyle = aff.stroke;
                ctx.fillStyle = aff.stroke;
                ctx.lineWidth = 2.4;
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(ex, ey);
                ctx.stroke();
                // Arrowhead
                const ah = 8;
                ctx.beginPath();
                ctx.moveTo(ex, ey);
                ctx.lineTo(ex - ah * Math.cos(rad - 0.42), ey - ah * Math.sin(rad - 0.42));
                ctx.lineTo(ex - ah * Math.cos(rad + 0.42), ey - ah * Math.sin(rad + 0.42));
                ctx.closePath();
                ctx.fill();
            }

            // Selection / hover halo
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

            // Frame shape by NATO affiliation
            ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.92)" : "rgba(255, 255, 255, 0.95)";
            ctx.strokeStyle = aff.stroke;
            ctx.lineWidth = 2.3;

            if (item.affiliation === "hostile") {
                // Diamond frame
                ctx.beginPath();
                ctx.moveTo(x, y - r * 1.05);
                ctx.lineTo(x + r * 1.15, y);
                ctx.lineTo(x, y + r * 1.05);
                ctx.lineTo(x - r * 1.15, y);
                ctx.closePath();
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.stroke();
            } else if (item.affiliation === "neutral") {
                // Square frame
                ctx.beginPath();
                ctx.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.stroke();
            } else if (item.affiliation === "unknown") {
                // Dashed rounded diamond/circle
                ctx.beginPath();
                ctx.arc(x, y, r * 0.95, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.setLineDash([4, 2]);
                ctx.stroke();
                ctx.setLineDash([]);
            } else {
                // Friendly rounded tactical rectangle
                const rw = r * 1.15;
                const rh = r * 0.82;
                ctx.beginPath();
                ctx.roundRect(x - rw, y - rh, rw * 2, rh * 2, 4);
                ctx.fill();
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.stroke();
            }

            // Inner symbol
            drawUnitSymbolInner(item.symbol, x, y, r * 0.9, aff.stroke);

            // Label pill below icon
            const labelText = item.label || SYMBOL_MAP[item.symbol]?.short || "";
            if (labelText) {
                ctx.font = "700 10.5px Segoe UI, sans-serif";
                const tw = ctx.measureText(labelText).width;
                const px = 6;
                const py = y + r + 11;
                ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.88)" : "rgba(255, 255, 255, 0.92)";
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

        function drawVectorItem(item, isSelected, isHover, dark) {
            const aff = getAffStyle(item.affiliation);
            ctx.save();

            if (item.kind === "circle") {
                const [cx, cy] = geoToScreen(item.lon, item.lat);
                const radPx = Math.max(8, kmToPixels(item.radiusKm || 15));
                ctx.beginPath();
                ctx.arc(cx, cy, radPx, 0, Math.PI * 2);
                ctx.fillStyle = aff.fill;
                ctx.fill();
                ctx.strokeStyle = isSelected ? "#facc15" : aff.stroke;
                ctx.lineWidth = isSelected ? 3 : 2;
                if (item.dashed) ctx.setLineDash([7, 5]);
                ctx.stroke();
                ctx.setLineDash([]);

                // Center dot
                ctx.beginPath();
                ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
                ctx.fillStyle = aff.stroke;
                ctx.fill();

                const cap = item.label
                    ? `${item.label} (${item.radiusKm || 15} km)`
                    : `Zona • R=${item.radiusKm || 15} km`;
                ctx.font = "700 10.5px Segoe UI, sans-serif";
                ctx.textAlign = "center";
                ctx.lineWidth = 3;
                ctx.strokeStyle = dark ? "rgba(15, 23, 42, 0.9)" : "rgba(255, 255, 255, 0.9)";
                ctx.strokeText(cap, cx, cy - 8);
                ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                ctx.fillText(cap, cx, cy - 8);
                ctx.restore();
                return;
            }

            if (item.kind === "label") {
                const [lx, ly] = geoToScreen(item.lon, item.lat);
                const txt = item.label || "Bilješka";
                ctx.font = "700 11.5px Segoe UI, sans-serif";
                const tw = ctx.measureText(txt).width;
                const w = tw + 16;
                const h = 24;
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

            const pts = (item.points || []).map((p) => geoToScreen(p[0], p[1]));
            if (pts.length < 2) {
                ctx.restore();
                return;
            }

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
                    ctx.strokeStyle = dark ? "rgba(15, 23, 42, 0.9)" : "rgba(255, 255, 255, 0.92)";
                    ctx.strokeText(item.label, cx, cy);
                    ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                    ctx.fillText(item.label, cx, cy);
                }
            } else {
                // arrow or line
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

                // Vertices when selected
                if (isSelected) {
                    pts.forEach((p) => {
                        ctx.beginPath();
                        ctx.arc(p[0], p[1], 4.5, 0, Math.PI * 2);
                        ctx.fillStyle = "#facc15";
                        ctx.fill();
                        ctx.strokeStyle = "#0f172a";
                        ctx.lineWidth = 1.2;
                        ctx.stroke();
                    });
                }

                if (item.label) {
                    const mid = pts[Math.floor(pts.length / 2)];
                    ctx.font = "700 10.5px Segoe UI, sans-serif";
                    ctx.textAlign = "center";
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = dark ? "rgba(15, 23, 42, 0.9)" : "rgba(255, 255, 255, 0.92)";
                    ctx.strokeText(item.label, mid[0], mid[1] - 10);
                    ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
                    ctx.fillText(item.label, mid[0], mid[1] - 10);
                }
            }
            ctx.restore();
        }

        function drawDraftOverlay(dark) {
            if (mapState.draftPoints.length === 0) return;
            const pts = mapState.draftPoints.map((p) => geoToScreen(p[0], p[1]));
            const cursorScreen = mapState.cursorGeo ? geoToScreen(mapState.cursorGeo[0], mapState.cursorGeo[1]) : null;
            const allPts = cursorScreen ? [...pts, cursorScreen] : pts;

            ctx.save();
            const isMeasure = mapState.tool === "measure";
            const aff = getAffStyle(mapState.activeAffiliation);
            const strokeColor = isMeasure ? "#eab308" : aff.stroke;

            ctx.beginPath();
            allPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
            if (mapState.tool === "zone" && allPts.length >= 3) {
                ctx.closePath();
                ctx.fillStyle = aff.fill;
                ctx.fill();
            }
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = 2.6;
            ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.setLineDash([]);

            if (mapState.tool === "arrow" && allPts.length >= 2) {
                drawArrowhead(
                    allPts[allPts.length - 2][0], allPts[allPts.length - 2][1],
                    allPts[allPts.length - 1][0], allPts[allPts.length - 1][1],
                    13, strokeColor
                );
            }

            pts.forEach((p) => {
                ctx.beginPath();
                ctx.arc(p[0], p[1], 4.5, 0, Math.PI * 2);
                ctx.fillStyle = strokeColor;
                ctx.fill();
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 1.5;
                ctx.stroke();
            });

            // Live distance + azimuth tooltip for measure / arrow / line
            if (allPts.length >= 2 && (isMeasure || mapState.tool === "arrow" || mapState.tool === "line")) {
                const geoPts = mapState.cursorGeo ? [...mapState.draftPoints, mapState.cursorGeo] : mapState.draftPoints;
                let totalKm = 0;
                for (let i = 1; i < geoPts.length; i++) {
                    totalKm += haversineKm(geoPts[i - 1][0], geoPts[i - 1][1], geoPts[i][0], geoPts[i][1]);
                }
                const lastA = geoPts[geoPts.length - 2];
                const lastB = geoPts[geoPts.length - 1];
                const az = bearingDeg(lastA[0], lastA[1], lastB[0], lastB[1]);
                const tip = `${totalKm.toFixed(1)} km • Az ${Math.round(az)}°`;
                const endPt = allPts[allPts.length - 1];
                ctx.font = "700 11px Consolas, monospace";
                const tw = ctx.measureText(tip).width;
                ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.92)" : "rgba(15, 23, 42, 0.88)";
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
            // Dynamic Scale Bar (bottom-left)
            const targetPx = 110;
            const pxPerKm = kmToPixels(1);
            const rawKm = targetPx / Math.max(pxPerKm, 0.001);
            const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200];
            let bestKm = steps[steps.length - 1];
            for (const s of steps) {
                if (s >= rawKm * 0.65) {
                    bestKm = s;
                    break;
                }
            }
            const barPx = bestKm * pxPerKm;

            ctx.save();
            const bx = 14;
            const by = mapState.cssH - 34;
            ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.78)" : "rgba(255, 255, 255, 0.86)";
            ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.25)" : "rgba(15, 23, 42, 0.14)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(bx - 6, by - 22, barPx + 66, 28, 6);
            ctx.fill();
            ctx.stroke();

            ctx.strokeStyle = dark ? "#e2e8f0" : "#0f172a";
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
            ctx.fillText(`${bestKm} km`, bx + barPx + 8, by - 2);

            // Compass N indicator (top-right)
            const nx = mapState.cssW - 28;
            const ny = 28;
            ctx.fillStyle = dark ? "rgba(15, 23, 42, 0.78)" : "rgba(255, 255, 255, 0.86)";
            ctx.beginPath();
            ctx.arc(nx, ny, 16, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.3)" : "rgba(15, 23, 42, 0.16)";
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.fillStyle = "#ef4444";
            ctx.beginPath();
            ctx.moveTo(nx, ny - 11);
            ctx.lineTo(nx + 4, ny - 2);
            ctx.lineTo(nx - 4, ny - 2);
            ctx.closePath();
            ctx.fill();

            ctx.font = "800 9px Segoe UI, sans-serif";
            ctx.fillStyle = dark ? "#f8fafc" : "#0f172a";
            ctx.textAlign = "center";
            ctx.fillText("N", nx, ny + 9);
            ctx.restore();
        }

        function render() {
            ctx.save();
            ctx.scale(mapState.dpr, mapState.dpr);
            const dark = isDarkTheme();

            drawCroatiaBase(dark);

            // Draw zones & circles first (underneath lines & units)
            const order = { zone: 1, circle: 1, line: 2, arrow: 2, label: 3, unit: 4 };
            const sorted = [...mapState.items].sort((a, b) => (order[a.kind] || 2) - (order[b.kind] || 2));

            for (const item of sorted) {
                const sel = item.id === mapState.selectedId;
                const hov = item.id === mapState.hoverId;
                if (item.kind === "unit") {
                    drawUnitItem(item, sel, hov, dark);
                } else {
                    drawVectorItem(item, sel, hov, dark);
                }
            }

            drawDraftOverlay(dark);
            drawHudOverlay(dark);
            ctx.restore();
            updateStatusReadout();
        }

        // ==================== HIT TESTING ====================

        function hitTestItem(sx, sy) {
            // Check units and labels first (topmost)
            for (let i = mapState.items.length - 1; i >= 0; i--) {
                const it = mapState.items[i];
                if (it.kind === "unit") {
                    const [x, y] = geoToScreen(it.lon, it.lat);
                    const r = 18 * (it.scale || 1.0);
                    if (Math.hypot(sx - x, sy - y) <= r + 4) return it;
                } else if (it.kind === "label") {
                    const [x, y] = geoToScreen(it.lon, it.lat);
                    if (Math.abs(sx - x) <= 56 && Math.abs(sy - y) <= 15) return it;
                }
            }
            // Check arrows & lines
            for (let i = mapState.items.length - 1; i >= 0; i--) {
                const it = mapState.items[i];
                if (it.kind === "arrow" || it.kind === "line") {
                    const pts = (it.points || []).map((p) => geoToScreen(p[0], p[1]));
                    for (let k = 1; k < pts.length; k++) {
                        if (pointToSegmentDistSq(sx, sy, pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]) <= 100) {
                            return it;
                        }
                    }
                }
            }
            // Check circles & zones
            for (let i = mapState.items.length - 1; i >= 0; i--) {
                const it = mapState.items[i];
                if (it.kind === "circle") {
                    const [cx, cy] = geoToScreen(it.lon, it.lat);
                    const radPx = Math.max(8, kmToPixels(it.radiusKm || 15));
                    if (Math.hypot(sx - cx, sy - cy) <= radPx + 4) return it;
                } else if (it.kind === "zone") {
                    const pts = (it.points || []).map((p) => geoToScreen(p[0], p[1]));
                    if (pts.length >= 3 && pointInPolygon(sx, sy, pts)) return it;
                }
            }
            return null;
        }

        // ==================== DRAFT COMPLETION ====================

        function finishDraft() {
            const pts = mapState.draftPoints;
            if (mapState.tool === "measure") {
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
                onUpsertItem(newItem);
            }
            mapState.draftPoints = [];
            syncInspectorPanel();
            render();
        }

        function cancelDraft() {
            if (mapState.draftPoints.length > 0) {
                mapState.draftPoints = [];
                render();
            }
        }

        // ==================== MOUSE & WHEEL EVENTS ====================

        function getCanvasPoint(e) {
            const rect = canvas.getBoundingClientRect();
            return [e.clientX - rect.left, e.clientY - rect.top];
        }

        canvas.addEventListener("wheel", (e) => {
            e.preventDefault();
            const [sx, sy] = getCanvasPoint(e);
            const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
            zoomAt(factor, sx, sy);
        }, { passive: false });

        canvas.addEventListener("mousedown", (e) => {
            const [sx, sy] = getCanvasPoint(e);
            const [lon, lat] = screenToGeo(sx, sy);

            // Middle click or right click starts pan
            if (e.button === 1 || e.button === 2) {
                isPanning = true;
                dragStartScreen = [sx, sy];
                dragStartCenter = [mapState.centerLon, mapState.centerLat];
                canvas.style.cursor = "grabbing";
                return;
            }
            if (e.button !== 0) return;

            const perms = getPermissions();

            if (mapState.tool === "select") {
                const hit = hitTestItem(sx, sy);
                if (hit) {
                    mapState.selectedId = hit.id;
                    syncInspectorPanel();
                    if (perms.canEdit) {
                        isDraggingItem = true;
                        dragMoved = false;
                        dragStartScreen = [sx, sy];
                        dragItemOrig = JSON.parse(JSON.stringify(hit));
                    }
                    render();
                } else {
                    mapState.selectedId = null;
                    syncInspectorPanel();
                    isPanning = true;
                    dragStartScreen = [sx, sy];
                    dragStartCenter = [mapState.centerLon, mapState.centerLat];
                    canvas.style.cursor = "grabbing";
                    render();
                }
                return;
            }

            if (mapState.tool === "measure") {
                mapState.draftPoints.push([lon, lat]);
                render();
                return;
            }

            if (!perms.canEdit) {
                onAlert("Uređivanje taktičke karte trenutno je ograničeno na Zapovjednika i Administratora.", "Ovlasti karte");
                return;
            }

            if (mapState.tool === "unit") {
                const symMeta = SYMBOL_MAP[mapState.activeSymbol] || SYMBOLS[0];
                const newItem = {
                    id: `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
                    kind: "unit",
                    symbol: mapState.activeSymbol,
                    affiliation: mapState.activeAffiliation,
                    label: symMeta.short,
                    notes: "",
                    lon,
                    lat,
                    rotation: 0,
                    scale: 1.0,
                    showHeading: false
                };
                mapState.selectedId = newItem.id;
                onUpsertItem(newItem);
                syncInspectorPanel();
                render();
                return;
            }

            if (mapState.tool === "circle") {
                const newItem = {
                    id: `map-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
                    kind: "circle",
                    affiliation: mapState.activeAffiliation,
                    label: "Zona djelovanja",
                    notes: "",
                    lon,
                    lat,
                    radiusKm: Math.max(2, Math.round(25 / Math.sqrt(mapState.zoom))),
                    dashed: mapState.activeDashed
                };
                mapState.selectedId = newItem.id;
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
            const [lon, lat] = screenToGeo(sx, sy);
            mapState.cursorGeo = [lon, lat];
            mapState.cursorCounty = findCountyAtGeo(lon, lat);

            if (isPanning && dragStartScreen && dragStartCenter) {
                const pxPerDeg = getBaseScale() * mapState.zoom;
                const dx = sx - dragStartScreen[0];
                const dy = sy - dragStartScreen[1];
                mapState.centerLon = dragStartCenter[0] - dx / (COS_LAT * pxPerDeg);
                mapState.centerLat = dragStartCenter[1] + dy / pxPerDeg;
                render();
                return;
            }

            if (isDraggingItem && dragItemOrig && dragStartScreen) {
                const pxPerDeg = getBaseScale() * mapState.zoom;
                const dx = sx - dragStartScreen[0];
                const dy = sy - dragStartScreen[1];
                if (Math.hypot(dx, dy) > 3) dragMoved = true;

                const dLon = dx / (COS_LAT * pxPerDeg);
                const dLat = -dy / pxPerDeg;
                const item = mapState.items.find((it) => it.id === dragItemOrig.id);
                if (item) {
                    if (item.kind === "unit" || item.kind === "circle" || item.kind === "label") {
                        item.lon = dragItemOrig.lon + dLon;
                        item.lat = dragItemOrig.lat + dLat;
                    } else if (Array.isArray(dragItemOrig.points)) {
                        item.points = dragItemOrig.points.map((p) => [p[0] + dLon, p[1] + dLat]);
                    }
                    render();
                }
                return;
            }

            if (mapState.tool === "select") {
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
                if (mapState.draftPoints.length > 0) {
                    render();
                } else {
                    updateStatusReadout();
                }
            }
        });

        window.addEventListener("mouseup", () => {
            if (isPanning) {
                isPanning = false;
                dragStartScreen = null;
                dragStartCenter = null;
                canvas.style.cursor = mapState.tool === "select" ? "grab" : "crosshair";
            }
            if (isDraggingItem && dragItemOrig) {
                const movedItem = mapState.items.find((it) => it.id === dragItemOrig.id);
                if (dragMoved && movedItem) {
                    onUpsertItem(movedItem);
                    syncInspectorPanel();
                }
                isDraggingItem = false;
                dragItemOrig = null;
                dragStartScreen = null;
                dragMoved = false;
            }
        });

        canvas.addEventListener("dblclick", (e) => {
            if (mapState.draftPoints.length > 0) {
                e.preventDefault();
                // Remove duplicate point added by the 2nd click of dblclick
                if (mapState.draftPoints.length > 2) {
                    mapState.draftPoints.pop();
                }
                finishDraft();
            }
        });

        canvas.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            if (mapState.draftPoints.length > 0) {
                finishDraft();
            }
        });

        window.addEventListener("keydown", (e) => {
            const viewMap = document.getElementById("viewMap");
            if (!viewMap || !viewMap.classList.contains("active")) return;
            const tag = (document.activeElement?.tagName || "").toLowerCase();
            if (tag === "input" || tag === "textarea" || tag === "select") return;

            if (e.key === "Escape") {
                if (mapState.draftPoints.length > 0) {
                    cancelDraft();
                } else {
                    setTool("select");
                }
            } else if (e.key === "Enter" && mapState.draftPoints.length > 0) {
                finishDraft();
            } else if ((e.key === "Delete" || e.key === "Backspace") && mapState.selectedId) {
                if (getPermissions().canEdit) {
                    onDeleteItem(mapState.selectedId);
                    mapState.selectedId = null;
                    syncInspectorPanel();
                }
            }
        });

        // ==================== UI BINDINGS ====================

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
                if (mapState.cursorGeo) {
                    const [lon, lat] = mapState.cursorGeo;
                    const countyTxt = mapState.cursorCounty ? ` • ${mapState.cursorCounty}` : "";
                    coordEl.textContent = `${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E${countyTxt} • Zoom ${mapState.zoom.toFixed(1)}×`;
                } else {
                    coordEl.textContent = `Republika Hrvatska (WGS84) • Zoom ${mapState.zoom.toFixed(1)}×`;
                }
            }

            const hintEl = document.getElementById("mapToolHint");
            if (hintEl) {
                const hints = {
                    select: "Kliknite oznaku za uređivanje ili povucite za premještanje • Povucite praznu kartu za pomicanje • Kotačić za zumiranje",
                    unit: `Kliknite na kartu za postavljanje: ${SYMBOL_MAP[mapState.activeSymbol]?.label || "Jedinica"} (${AFFILIATIONS[mapState.activeAffiliation]?.label})`,
                    arrow: "Klikajte točke smjera kretanja • Dvoklik, desni klik ili Enter za završetak strelice",
                    line: "Klikajte točke linije bojišnice / faze • Dvoklik, desni klik ili Enter za završetak",
                    zone: "Klikajte vrhove zone / sektora (min. 3 točke) • Dvoklik ili Enter za zatvaranje poligona",
                    circle: "Kliknite na kartu za postavljanje kružne zone / dometa (radijus možete urediti desno)",
                    label: "Kliknite na kartu za dodavanje tekstualne taktičke bilješke",
                    measure: "Klikajte točke za mjerenje udaljenosti (km) i azimuta (°) • Esc za poništavanje"
                };
                hintEl.textContent = hints[mapState.tool] || "";
            }

            const countEl = document.getElementById("mapItemsCountBadge");
            if (countEl) {
                countEl.textContent = `${mapState.items.length} oznaka`;
            }

            const permBtn = document.getElementById("mapTogglePermBtn");
            if (permBtn) {
                const { isCommanderOrAdmin } = getPermissions();
                permBtn.style.display = isCommanderOrAdmin ? "inline-flex" : "none";
                permBtn.textContent = mapState.allowAllEdit ? "🔓 Uređuju: Svi" : "🔒 Uređuju: Samo ADM/ZAP";
            }

            const clearBtn = document.getElementById("mapClearAllBtn");
            if (clearBtn) {
                clearBtn.style.display = getPermissions().isCommanderOrAdmin ? "inline-flex" : "none";
            }
        }

        function syncInspectorPanel() {
            const box = document.getElementById("mapInspectorContent");
            if (!box) return;
            const item = mapState.items.find((it) => it.id === mapState.selectedId);
            const { canEdit } = getPermissions();

            if (!item) {
                const listHtml = mapState.items.length === 0
                    ? `<div class="tcc-map-empty-hint">Karta je prazna.<br>Odaberite alat gore (Jedinica, Strelica, Zona...) i kliknite na kartu Hrvatske.</div>`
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

                box.innerHTML = `
                    <div class="tcc-map-insp-section-title">AKTIVNE OZNAKE (${mapState.items.length})</div>
                    ${listHtml}
                `;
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
                    <span>Smjer / Azimut (<strong id="mapEditRotVal">${item.rotation || 0}°</strong>)</span>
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
                    <span>Radijus zone (km)</span>
                    <input type="number" id="mapEditRadius" min="1" max="300" step="1" value="${item.radiusKm || 15}" ${dis}>
                </label>
            ` : "";

            const dashedExtra = ["arrow", "line", "zone", "circle"].includes(item.kind) ? `
                <label class="tcc-map-check-row">
                    <input type="checkbox" id="mapEditDashed" ${item.dashed ? "checked" : ""} ${dis}>
                    <span>Isprekidana linija (planirano)</span>
                </label>
            ` : "";

            const coordInfo = typeof item.lon === "number"
                ? `${item.lat.toFixed(4)}° N, ${item.lon.toFixed(4)}° E`
                : `${(item.points || []).length} točaka`;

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
                    <textarea id="mapEditNotes" rows="3" maxlength="300" placeholder="Snaga, zadaća, pozivni znak..." ${dis}>${escapeHtml(item.notes || "")}</textarea>
                </label>
                <div class="tcc-map-meta-box">
                    <div><strong>Pozicija:</strong> ${coordInfo}</div>
                    <div><strong>Dodao:</strong> ${escapeHtml(item.author || "Operater")} (${escapeHtml(item.time || "")})</div>
                </div>
                ${canEdit ? `
                    <div class="tcc-map-insp-actions">
                        <button type="button" id="mapSaveEditBtn" class="tcc-sub-primary-btn">Spremi</button>
                        <button type="button" id="mapDeleteSelectedBtn" class="tcc-leave-ch-header-btn">Obriši</button>
                    </div>
                ` : `<div class="tcc-map-empty-hint">Samo pregled (uređivanje zaključano).</div>`}
            `;

            document.getElementById("mapDeselectBtn")?.addEventListener("click", () => {
                mapState.selectedId = null;
                syncInspectorPanel();
                render();
            });

            const applyLiveEdit = (persist = false) => {
                if (!canEdit) return;
                item.label = (document.getElementById("mapEditLabel")?.value || "").trim().slice(0, 80);
                item.affiliation = document.getElementById("mapEditAff")?.value || item.affiliation;
                item.notes = (document.getElementById("mapEditNotes")?.value || "").trim().slice(0, 300);
                if (item.kind === "unit") {
                    item.symbol = document.getElementById("mapEditSymbol")?.value || item.symbol;
                    item.rotation = Number(document.getElementById("mapEditRotation")?.value || 0);
                    item.showHeading = Boolean(document.getElementById("mapEditShowHeading")?.checked);
                    item.scale = Number(document.getElementById("mapEditScale")?.value || 1);
                    const rv = document.getElementById("mapEditRotVal");
                    if (rv) rv.textContent = `${item.rotation}°`;
                    const sv = document.getElementById("mapEditScaleVal");
                    if (sv) sv.textContent = `${item.scale.toFixed(1)}×`;
                }
                if (item.kind === "circle") {
                    item.radiusKm = Math.max(1, Math.min(300, Number(document.getElementById("mapEditRadius")?.value || 15)));
                }
                if (["arrow", "line", "zone", "circle"].includes(item.kind)) {
                    item.dashed = Boolean(document.getElementById("mapEditDashed")?.checked);
                }
                render();
                if (persist) onUpsertItem(item);
            };

            ["mapEditAff", "mapEditSymbol", "mapEditShowHeading", "mapEditDashed", "mapEditRadius"].forEach((id) => {
                document.getElementById(id)?.addEventListener("change", () => applyLiveEdit(true));
            });
            ["mapEditRotation", "mapEditScale"].forEach((id) => {
                const el = document.getElementById(id);
                el?.addEventListener("input", () => applyLiveEdit(false));
                el?.addEventListener("change", () => applyLiveEdit(true));
            });
            document.getElementById("mapSaveEditBtn")?.addEventListener("click", () => applyLiveEdit(true));
            document.getElementById("mapDeleteSelectedBtn")?.addEventListener("click", () => {
                const delId = item.id;
                mapState.selectedId = null;
                onDeleteItem(delId);
                syncInspectorPanel();
                render();
            });
        }

        function escapeHtml(text) {
            return String(text || "")
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;");
        }

        function bindToolbarEvents() {
            // Populate symbol buttons dynamically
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
            document.getElementById("mapZoomInBtn")?.addEventListener("click", () => zoomAt(1.3));
            document.getElementById("mapZoomOutBtn")?.addEventListener("click", () => zoomAt(1 / 1.3));
            document.getElementById("mapFitBtn")?.addEventListener("click", fitCroatia);

            document.getElementById("mapTogglePermBtn")?.addEventListener("click", () => {
                onTogglePermissions(!mapState.allowAllEdit);
            });

            document.getElementById("mapClearAllBtn")?.addEventListener("click", async () => {
                if (mapState.items.length === 0) return;
                const ok = await onConfirm("Ukloniti sve taktičke oznake s karte za sve korisnike?", "Čišćenje karte");
                if (ok) {
                    mapState.selectedId = null;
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
                a.download = `TCS-Takticka-Karta-RH-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.png`;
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
                if (blob) {
                    onSharePngToChat(blob);
                }
            });
        }

        bindToolbarEvents();
        setTool("select");
        setAffiliation("friendly");
        window.addEventListener("resize", () => {
            const viewMap = document.getElementById("viewMap");
            if (viewMap && viewMap.classList.contains("active")) {
                resize();
            }
        });

        return {
            setServerState(serverMap) {
                if (!serverMap || typeof serverMap !== "object") return;
                mapState.items = Array.isArray(serverMap.items) ? serverMap.items.map((x) => ({ ...x })) : [];
                if (typeof serverMap.allowAllEdit === "boolean") {
                    mapState.allowAllEdit = serverMap.allowAllEdit;
                }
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
            onThemeChange() {
                render();
            }
        };
    }

    window.createTacticalMapController = createTacticalMapController;
})();
