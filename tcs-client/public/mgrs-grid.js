/* Exact WGS84 UTM & NATO MGRS Coordinate Engine + Leaflet Canvas Grid Layer
 * Supports full Croatia coverage across UTM Zones 33T (12°E–18°E) and 34T (18°E–24°E)
 * with zoom-adaptive 100 km / 10 km / 1 km / 100 m true metric UTM/MGRS grid squares.
 */
(function (global) {
    "use strict";

    const WGS84_A = 6378137.0;
    const WGS84_F = 1 / 298.257223563;
    const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
    const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);
    const K0 = 0.9996;
    const DEG2RAD = Math.PI / 180;
    const RAD2DEG = 180 / Math.PI;

    const LAT_BANDS = "CDEFGHJKLMNPQRSTUVWX";
    const COL_SETS = ["ABCDEFGH", "JKLMNPQR", "STUVWXYZ"];
    const ROW_LETTERS = "ABCDEFGHJKLMNPQRSTUV";

    function getLatBand(lat) {
        if (lat < -80 || lat > 84) return "Z";
        const idx = Math.min(LAT_BANDS.length - 1, Math.max(0, Math.floor((lat + 80) / 8)));
        return LAT_BANDS[idx];
    }

    function getUtmZone(lon, lat) {
        let zone = Math.floor((lon + 180) / 6) + 1;
        if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32;
        return Math.max(1, Math.min(60, zone));
    }

    function latLonToUtm(lat, lon, forcedZone) {
        const zone = forcedZone || getUtmZone(lon, lat);
        const lon0 = ((zone - 1) * 6 - 180 + 3) * DEG2RAD;
        const phi = lat * DEG2RAD;
        const lam = lon * DEG2RAD;

        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        const tanP = Math.tan(phi);

        const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinP * sinP);
        const T = tanP * tanP;
        const C = WGS84_EP2 * cosP * cosP;
        const A = cosP * (lam - lon0);

        const e2 = WGS84_E2;
        const e4 = e2 * e2;
        const e6 = e4 * e2;
        const M = WGS84_A * (
            (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
            - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
            + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi)
            - (35 * e6 / 3072) * Math.sin(6 * phi)
        );

        const easting = K0 * N * (
            A
            + (1 - T + C) * Math.pow(A, 3) / 6
            + (5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * Math.pow(A, 5) / 120
        ) + 500000.0;

        let northing = K0 * (
            M + N * tanP * (
                A * A / 2
                + (5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4) / 24
                + (61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * Math.pow(A, 6) / 720
            )
        );
        if (lat < 0) northing += 10000000.0;

        return { zone, band: getLatBand(lat), easting, northing };
    }

    function utmToLatLon(zone, easting, northing, isNorthern = true) {
        const x = easting - 500000.0;
        const y = isNorthern ? northing : northing - 10000000.0;
        const lon0 = ((zone - 1) * 6 - 180 + 3) * DEG2RAD;

        const e2 = WGS84_E2;
        const e4 = e2 * e2;
        const e6 = e4 * e2;
        const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

        const M = y / K0;
        const mu = M / (WGS84_A * (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256));

        const phi1 = mu
            + (3 * e1 / 2 - 27 * Math.pow(e1, 3) / 32) * Math.sin(2 * mu)
            + (21 * e1 * e1 / 16 - 55 * Math.pow(e1, 4) / 32) * Math.sin(4 * mu)
            + (151 * Math.pow(e1, 3) / 96) * Math.sin(6 * mu)
            + (1097 * Math.pow(e1, 4) / 512) * Math.sin(8 * mu);

        const sinP1 = Math.sin(phi1);
        const cosP1 = Math.cos(phi1);
        const tanP1 = Math.tan(phi1);

        const N1 = WGS84_A / Math.sqrt(1 - e2 * sinP1 * sinP1);
        const T1 = tanP1 * tanP1;
        const C1 = WGS84_EP2 * cosP1 * cosP1;
        const R1 = WGS84_A * (1 - e2) / Math.pow(1 - e2 * sinP1 * sinP1, 1.5);
        const D = x / (N1 * K0);

        const lat = (phi1 - (N1 * tanP1 / R1) * (
            D * D / 2
            - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * WGS84_EP2) * Math.pow(D, 4) / 24
            + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * WGS84_EP2 - 3 * C1 * C1) * Math.pow(D, 6) / 720
        )) * RAD2DEG;

        const lon = (lon0 + (
            D
            - (1 + 2 * T1 + C1) * Math.pow(D, 3) / 6
            + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * WGS84_EP2 + 24 * T1 * T1) * Math.pow(D, 5) / 120
        ) / cosP1) * RAD2DEG;

        return [lat, lon];
    }

    function get100kSquareId(zone, easting, northing) {
        const colSet = COL_SETS[(zone - 1) % 3];
        const colIdx = Math.floor(easting / 100000) - 1;
        const colChar = (colIdx >= 0 && colIdx < colSet.length) ? colSet[colIdx] : "?";
        const rowOffset = (zone % 2 === 0) ? 5 : 0;
        const rowIdx = (Math.floor(northing / 100000) + rowOffset) % 20;
        const rowChar = ROW_LETTERS[(rowIdx + 20) % 20];
        return colChar + rowChar;
    }

    function latLonToMgrs(lat, lon, precisionDigits = 4) {
        const utm = latLonToUtm(lat, lon);
        const sq = get100kSquareId(utm.zone, utm.easting, utm.northing);
        const eRem = Math.floor(((utm.easting % 100000) + 100000) % 100000);
        const nRem = Math.floor(((utm.northing % 100000) + 100000) % 100000);
        const eStr = String(eRem).padStart(5, "0").slice(0, precisionDigits);
        const nStr = String(nRem).padStart(5, "0").slice(0, precisionDigits);
        return {
            gzd: `${utm.zone}${utm.band}`,
            square: sq,
            eastingStr: eStr,
            northingStr: nStr,
            formatted: `${utm.zone}${utm.band} ${sq} ${eStr} ${nStr}`,
            utm
        };
    }

    function mgrsToLatLon(rawStr) {
        const cleaned = String(rawStr || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
        const m = /^(\d{1,2})([C-HJ-NP-X])([A-HJ-NP-Z])([A-HJ-NP-V])(\d*)$/.exec(cleaned);
        if (!m) return null;
        const zone = parseInt(m[1], 10);
        if (zone < 1 || zone > 60) return null;
        const band = m[2];
        const colChar = m[3];
        const rowChar = m[4];
        const digits = m[5] || "";
        if (digits.length % 2 !== 0 || digits.length > 10) return null;

        const colSet = COL_SETS[(zone - 1) % 3];
        const colIdx = colSet.indexOf(colChar);
        if (colIdx === -1) return null;
        const rowIdx = ROW_LETTERS.indexOf(rowChar);
        if (rowIdx === -1) return null;

        const half = digits.length / 2;
        const mult = half === 0 ? 100000 : Math.pow(10, 5 - half);
        const eOffset = half === 0 ? 50000 : (parseInt(digits.slice(0, half), 10) * mult + mult / 2);
        const nOffset = half === 0 ? 50000 : (parseInt(digits.slice(half), 10) * mult + mult / 2);

        const easting = (colIdx + 1) * 100000 + eOffset;
        const rowOffset = (zone % 2 === 0) ? 5 : 0;
        const baseRow = (rowIdx - rowOffset + 20) % 20;

        // Resolve 2,000 km northing cycle using the latitude band minimum latitude
        const bandIdx = LAT_BANDS.indexOf(band);
        const bandMinLat = -80 + bandIdx * 8;
        const isNorthern = band >= "N";
        const refUtm = latLonToUtm(Math.max(-79.5, Math.min(83.5, bandMinLat + 0.5)), (zone - 1) * 6 - 180 + 3, zone);
        let northing = baseRow * 100000 + nOffset;
        while (northing < refUtm.northing - 200000) {
            northing += 2000000;
        }

        const [lat, lon] = utmToLatLon(zone, easting, northing, isNorthern);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85) return null;
        return { lat, lon, mgrs: latLonToMgrs(lat, lon, 4).formatted };
    }

    function parseCoordinateInput(raw) {
        const txt = String(raw || "").trim();
        if (!txt) return null;
        // 1. Decimal Lat, Lon (e.g. "45.8150, 15.9819" or "45.815 15.981")
        const decMatch = /^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(txt);
        if (decMatch) {
            const lat = parseFloat(decMatch[1]);
            const lon = parseFloat(decMatch[2]);
            if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
                return { lat, lon, mgrs: latLonToMgrs(lat, lon, 4).formatted };
            }
        }
        // 2. NATO MGRS (e.g. "33T WL 7245 6812" or "33TWL72456812")
        return mgrsToLatLon(txt);
    }

    function formatDms(val, posHem, negHem) {
        const hem = val >= 0 ? posHem : negHem;
        const abs = Math.abs(val);
        const d = Math.floor(abs);
        const mFloat = (abs - d) * 60;
        const m = Math.floor(mFloat);
        const s = ((mFloat - m) * 60).toFixed(1);
        return `${d}°${String(m).padStart(2, "0")}'${String(s).padStart(4, "0")}"${hem}`;
    }

    function createLeafletMgrsGridLayer(L) {
        const MgrsGridLayer = L.Layer.extend({
            options: {
                enabled: true,
                highContrast: true
            },
            initialize(options) {
                L.setOptions(this, options);
            },
            onAdd(map) {
                this._map = map;
                this._canvas = L.DomUtil.create("canvas", "tcs-mgrs-grid-canvas");
                this._canvas.style.position = "absolute";
                this._canvas.style.top = "0";
                this._canvas.style.left = "0";
                this._canvas.style.pointerEvents = "none";
                this._canvas.style.zIndex = "410";
                map.getContainer().appendChild(this._canvas);
                this._ctx = this._canvas.getContext("2d");

                map.on("move zoom resize viewreset", this._redraw, this);
                this._redraw();
            },
            onRemove(map) {
                map.off("move zoom resize viewreset", this._redraw, this);
                if (this._canvas && this._canvas.parentNode) {
                    this._canvas.parentNode.removeChild(this._canvas);
                }
                this._canvas = null;
                this._map = null;
            },
            setEnabled(val) {
                this.options.enabled = Boolean(val);
                if (this._canvas) {
                    this._canvas.style.display = this.options.enabled ? "block" : "none";
                }
                if (this.options.enabled) this._redraw();
            },
            setContrast(isDarkBg) {
                this.options.highContrast = Boolean(isDarkBg);
                this._redraw();
            },
            _redraw() {
                if (!this._map || !this._canvas || !this.options.enabled) return;
                const map = this._map;
                const size = map.getSize();
                if (size.x < 10 || size.y < 10) return;

                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                this._canvas.width = Math.floor(size.x * dpr);
                this._canvas.height = Math.floor(size.y * dpr);
                this._canvas.style.width = `${size.x}px`;
                this._canvas.style.height = `${size.y}px`;

                const ctx = this._ctx;
                ctx.save();
                ctx.scale(dpr, dpr);
                ctx.clearRect(0, 0, size.x, size.y);

                const zoom = map.getZoom();
                const bounds = map.getBounds();
                const west = Math.max(-179.9, bounds.getWest() - 0.15);
                const east = Math.min(179.9, bounds.getEast() + 0.15);
                const south = Math.max(-79, bounds.getSouth() - 0.15);
                const north = Math.min(83, bounds.getNorth() + 0.15);

                const darkBg = this.options.highContrast;
                const minorStroke = darkBg ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 23, 42, 0.18)";
                const majorStroke = darkBg ? "rgba(74, 222, 128, 0.58)" : "rgba(21, 128, 61, 0.52)";
                const zoneStroke  = darkBg ? "rgba(251, 191, 36, 0.85)" : "rgba(180, 83, 9, 0.85)";
                const textFill    = darkBg ? "#f8fafc" : "#0f172a";
                const textHalo    = darkBg ? "rgba(10, 16, 28, 0.88)" : "rgba(255, 255, 255, 0.9)";

                // Choose metric grid spacing based on zoom
                let stepM = 100000; // 100 km
                if (zoom >= 16) stepM = 100;         // 100 m fine grid
                else if (zoom >= 12) stepM = 1000;   // 1 km standard NATO map grid
                else if (zoom >= 9) stepM = 10000;   // 10 km operational grid
                else stepM = 100000;                 // 100 km strategic MGRS squares

                const minZone = getUtmZone(west, (south + north) / 2);
                const maxZone = getUtmZone(east, (south + north) / 2);

                const usedTopLabelXs = [];
                const usedLeftLabelYs = [];

                const drawEdgeLabel = (txt, x, y, align, color) => {
                    ctx.save();
                    ctx.font = "700 10px Consolas, monospace";
                    ctx.textAlign = align;
                    ctx.textBaseline = "middle";
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = textHalo;
                    ctx.strokeText(txt, x, y);
                    ctx.fillStyle = color || textFill;
                    ctx.fillText(txt, x, y);
                    ctx.restore();
                };

                for (let zone = minZone; zone <= maxZone; zone++) {
                    const zWest = Math.max(west, (zone - 1) * 6 - 180);
                    const zEast = Math.min(east, zone * 6 - 180);
                    if (zWest >= zEast) continue;

                    // Compute UTM extent inside this zone's visible slice
                    const sampleCorners = [
                        latLonToUtm(south, zWest, zone),
                        latLonToUtm(south, zEast, zone),
                        latLonToUtm(north, zWest, zone),
                        latLonToUtm(north, zEast, zone),
                        latLonToUtm((south + north) / 2, zWest, zone),
                        latLonToUtm((south + north) / 2, zEast, zone)
                    ];
                    const minE = Math.min(...sampleCorners.map((c) => c.easting));
                    const maxE = Math.max(...sampleCorners.map((c) => c.easting));
                    const minN = Math.min(...sampleCorners.map((c) => c.northing));
                    const maxN = Math.max(...sampleCorners.map((c) => c.northing));

                    // Guard against drawing excessive lines
                    let effStep = stepM;
                    if ((maxE - minE) / effStep > 55 || (maxN - minN) / effStep > 55) {
                        effStep *= 10;
                    }

                    const startE = Math.floor(minE / effStep) * effStep;
                    const startN = Math.floor(minN / effStep) * effStep;
                    const segs = zoom >= 12 ? 3 : 8;

                    // Clip drawing cleanly to this UTM zone's longitude wedge!
                    ctx.save();
                    const clipPts = [];
                    for (let i = 0; i <= 6; i++) {
                        const p = map.latLngToContainerPoint([south + (north - south) * (i / 6), zWest]);
                        clipPts.push([p.x, p.y]);
                    }
                    for (let i = 6; i >= 0; i--) {
                        const p = map.latLngToContainerPoint([south + (north - south) * (i / 6), zEast]);
                        clipPts.push([p.x, p.y]);
                    }
                    ctx.beginPath();
                    clipPts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])));
                    ctx.closePath();
                    ctx.clip();

                    // Draw vertical Easting grid lines
                    for (let e = startE; e <= maxE + effStep; e += effStep) {
                        const is100k = Math.round(e) % 100000 === 0;
                        const is1k = Math.round(e) % 1000 === 0;
                        ctx.beginPath();
                        let topPt = null;
                        for (let s = 0; s <= segs; s++) {
                            const n = minN + (maxN - minN) * (s / segs);
                            const ll = utmToLatLon(zone, e, n, true);
                            const pt = map.latLngToContainerPoint(ll);
                            if (s === 0) ctx.moveTo(pt.x, pt.y);
                            else ctx.lineTo(pt.x, pt.y);
                            if (s === segs) topPt = pt;
                        }
                        ctx.strokeStyle = is100k ? majorStroke : (effStep === 100 && is1k ? majorStroke : minorStroke);
                        ctx.lineWidth = is100k ? 1.8 : (effStep === 100 && is1k ? 1.4 : 0.85);
                        ctx.stroke();

                        // Edge label at top of viewport
                        if (topPt) {
                            const midLl = utmToLatLon(zone, e, (minN + maxN) / 2, true);
                            if (midLl[1] >= zWest && midLl[1] <= zEast) {
                                const topScreenPt = map.latLngToContainerPoint([bounds.getNorth(), midLl[1]]);
                                const lx = topScreenPt.x;
                                if (lx >= 52 && lx <= size.x - 42 && usedTopLabelXs.every((ox) => Math.abs(ox - lx) >= 54)) {
                                    let lbl = "";
                                    if (effStep >= 100000) lbl = `${Math.floor(e / 100000)}00k`;
                                    else if (effStep === 10000) lbl = String(Math.floor((e % 100000) / 1000)).padStart(2, "0");
                                    else if (effStep === 1000) lbl = String(Math.floor((e % 100000) / 1000)).padStart(2, "0");
                                    else lbl = `${String(Math.floor((e % 100000) / 1000)).padStart(2, "0")}.${Math.floor((e % 1000) / 100)}`;
                                    drawEdgeLabel(lbl, lx, 12, "center", is100k ? "#4ade80" : textFill);
                                    usedTopLabelXs.push(lx);
                                }
                            }
                        }
                    }

                    // Draw horizontal Northing grid lines
                    for (let n = startN; n <= maxN + effStep; n += effStep) {
                        const is100k = Math.round(n) % 100000 === 0;
                        const is1k = Math.round(n) % 1000 === 0;
                        ctx.beginPath();
                        for (let s = 0; s <= segs; s++) {
                            const e = minE + (maxE - minE) * (s / segs);
                            const ll = utmToLatLon(zone, e, n, true);
                            const pt = map.latLngToContainerPoint(ll);
                            if (s === 0) ctx.moveTo(pt.x, pt.y);
                            else ctx.lineTo(pt.x, pt.y);
                        }
                        ctx.strokeStyle = is100k ? majorStroke : (effStep === 100 && is1k ? majorStroke : minorStroke);
                        ctx.lineWidth = is100k ? 1.8 : (effStep === 100 && is1k ? 1.4 : 0.85);
                        ctx.stroke();

                        const leftLl = utmToLatLon(zone, (minE + maxE) / 2, n, true);
                        const leftPt = map.latLngToContainerPoint([leftLl[0], bounds.getWest()]);
                        const ly = leftPt.y;
                        if (ly >= 34 && ly <= size.y - 44 && usedLeftLabelYs.every((oy) => Math.abs(oy - ly) >= 26)) {
                            let lbl = "";
                            if (effStep >= 100000) lbl = `${Math.floor(n / 100000)}00k`;
                            else if (effStep >= 1000) lbl = String(Math.floor((n % 100000) / 1000)).padStart(2, "0");
                            else lbl = `${String(Math.floor((n % 100000) / 1000)).padStart(2, "0")}.${Math.floor((n % 1000) / 100)}`;
                            drawEdgeLabel(lbl, 10, ly, "left", is100k ? "#4ade80" : textFill);
                            usedLeftLabelYs.push(ly);
                        }
                    }

                    // Draw 100 km MGRS Square Designators (e.g., WL, WK, XJ, CR)
                    if (zoom >= 6 && zoom <= 13) {
                        const sqStartE = Math.floor(minE / 100000) * 100000;
                        const sqStartN = Math.floor(minN / 100000) * 100000;
                        ctx.font = zoom >= 10 ? "800 13px Consolas, monospace" : "800 11.5px Consolas, monospace";
                        ctx.textAlign = "center";
                        ctx.textBaseline = "middle";
                        for (let e = sqStartE; e <= maxE; e += 100000) {
                            for (let n = sqStartN; n <= maxN; n += 100000) {
                                const ll = utmToLatLon(zone, e + 50000, n + 50000, true);
                                if (ll[1] < zWest || ll[1] > zEast) continue;
                                const pt = map.latLngToContainerPoint(ll);
                                if (pt.x < -30 || pt.x > size.x + 30 || pt.y < -20 || pt.y > size.y + 20) continue;
                                const sq = get100kSquareId(zone, e + 50000, n + 50000);
                                const tag = zoom <= 8 ? `${zone}${getLatBand(ll[0])} ${sq}` : sq;
                                ctx.lineWidth = 3.2;
                                ctx.strokeStyle = textHalo;
                                ctx.strokeText(tag, pt.x, pt.y);
                                ctx.fillStyle = darkBg ? "rgba(134, 239, 172, 0.82)" : "rgba(21, 128, 61, 0.78)";
                                ctx.fillText(tag, pt.x, pt.y);
                            }
                        }
                    }

                    ctx.restore(); // end UTM zone clip

                    // Draw bold 6° Grid Zone Junction boundary line (e.g., 18°E between 33T and 34T!)
                    if (zone < maxZone) {
                        const boundaryLon = zone * 6 - 180;
                        const pTop = map.latLngToContainerPoint([north, boundaryLon]);
                        const pBot = map.latLngToContainerPoint([south, boundaryLon]);
                        ctx.save();
                        ctx.beginPath();
                        ctx.moveTo(pTop.x, pTop.y);
                        ctx.lineTo(pBot.x, pBot.y);
                        ctx.strokeStyle = zoneStroke;
                        ctx.lineWidth = 2.2;
                        ctx.setLineDash([8, 4]);
                        ctx.stroke();
                        ctx.setLineDash([]);
                        drawEdgeLabel(`${zone}T ◄`, pTop.x - 6, 32, "right", "#fbbf24");
                        drawEdgeLabel(`► ${zone + 1}T`, pTop.x + 6, 32, "left", "#fbbf24");
                        ctx.restore();
                    }
                }

                // Grid spacing indicator badge (bottom-right above status bar)
                const stepLabel = stepM >= 1000 ? `${stepM / 1000} km` : `${stepM} m`;
                drawEdgeLabel(`MGRS / UTM GRID: ${stepLabel}`, size.x - 12, size.y - 36, "right", darkBg ? "#86efac" : "#15803d");

                ctx.restore();
            }
        });
        return new MgrsGridLayer();
    }

    global.TCS_MGRS = {
        latLonToUtm,
        utmToLatLon,
        latLonToMgrs,
        mgrsToLatLon,
        parseCoordinateInput,
        get100kSquareId,
        formatDms,
        createLeafletMgrsGridLayer
    };
})(typeof window !== "undefined" ? window : globalThis);
