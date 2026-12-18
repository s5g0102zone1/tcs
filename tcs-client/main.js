const { app, BrowserWindow, ipcMain, Menu, screen, session } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const dgram = require("dgram");
const http = require("http");
const https = require("https");

const APP_TITLE = "TACTICAL CHAT SYSTEM";
const MIN_W = 900;
const MIN_H = 580;
const DEFAULT_W = 980;
const DEFAULT_H = 620;
const ICON_PATH = path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png");

app.setPath("userData", path.join(app.getPath("appData"), "tactical-chat-system-client"));
app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
if (process.platform === "linux") {
    app.commandLine.appendSwitch("no-sandbox");
    app.commandLine.appendSwitch("disable-dev-shm-usage");
}

function isPrivateLanHostname(rawHost) {
    const host = String(rawHost || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
    if (host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal")) return true;
    if (!host.includes(".")) return true; // single-label LAN hostname
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
    return false;
}

function isPrivateLanHost(rawUrl) {
    try {
        const u = new URL(rawUrl);
        return isPrivateLanHostname(u.hostname);
    } catch (_) {
        return false;
    }
}

app.on("certificate-error", (event, _webContents, url, _error, _certificate, callback) => {
    if (isPrivateLanHost(url)) {
        event.preventDefault();
        callback(true);
        return;
    }
    callback(false);
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
    app.quit();
} else {
    app.on("second-instance", () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
        }
    });
}

let mainWindow = null;
let mapPopoutWindow = null;
let pendingMapPopoutInit = null;
let lastCustomBounds = null;
let resizeTimer = null;
let dragTimer = null;
let loginStateSnapshot = {
    wasMaximized: false,
    bounds: null
};

function stopWindowResize() {
    if (resizeTimer) {
        clearInterval(resizeTimer);
        resizeTimer = null;
    }
}

function stopWindowDrag() {
    if (dragTimer) {
        clearInterval(dragTimer);
        dragTimer = null;
    }
}

function stopAllWindowMotion() {
    stopWindowResize();
    stopWindowDrag();
}

function rememberCustomBounds() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized() || mainWindow.isMinimized()) return;
    const b = mainWindow.getBounds();
    if (b && b.width >= MIN_W && b.height >= MIN_H) {
        lastCustomBounds = {
            x: Math.round(b.x),
            y: Math.round(b.y),
            width: Math.round(b.width),
            height: Math.round(b.height)
        };
    }
}

function createWindow() {
    Menu.setApplicationMenu(null);

    const winOpts = {
        width: DEFAULT_W,
        height: DEFAULT_H,
        minWidth: MIN_W,
        minHeight: MIN_H,
        title: APP_TITLE,
        frame: false,
        transparent: process.platform !== "linux",
        resizable: true,
        hasShadow: false,
        backgroundColor: process.platform !== "linux" ? "#00000000" : "#0b100d",
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: process.platform !== "linux",
            backgroundThrottling: false
        }
    };

    if (fs.existsSync(ICON_PATH)) {
        winOpts.icon = ICON_PATH;
    }

    mainWindow = new BrowserWindow(winOpts);
    lastCustomBounds = mainWindow.getBounds();
    loginStateSnapshot = {
        wasMaximized: false,
        bounds: { ...lastCustomBounds }
    };

    mainWindow.setMenuBarVisibility(false);
    let defaultLang = null;
    try {
        const langFile = path.join(process.resourcesPath || __dirname, "default-lang.txt");
        if (fs.existsSync(langFile)) {
            const raw = fs.readFileSync(langFile, "utf8").trim().toLowerCase();
            if (raw === "en" || raw === "hr") defaultLang = raw;
        }
    } catch (_) {}
    mainWindow.loadFile(
        path.join(__dirname, "public", "index.html"),
        defaultLang ? { query: { lang: defaultLang } } : undefined
    );

    mainWindow.once("ready-to-show", () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            rememberCustomBounds();
            mainWindow.show();
        }
    });

    mainWindow.on("resize", () => {
        rememberCustomBounds();
    });

    mainWindow.on("move", () => {
        rememberCustomBounds();
    });

    mainWindow.on("maximize", () => {
        stopAllWindowMotion();
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("win-maximized-state", true);
            mainWindow.webContents.focus();
        }
    });

    mainWindow.on("unmaximize", () => {
        stopAllWindowMotion();
        if (mainWindow && !mainWindow.isDestroyed()) {
            rememberCustomBounds();
            mainWindow.webContents.send("win-maximized-state", false);
            mainWindow.webContents.focus();
        }
    });

    mainWindow.on("closed", () => {
        stopAllWindowMotion();
        if (mapPopoutWindow && !mapPopoutWindow.isDestroyed()) {
            mapPopoutWindow.close();
        }
        mapPopoutWindow = null;
        mainWindow = null;
    });
}

function closeMapPopoutWindow() {
    if (mapPopoutWindow && !mapPopoutWindow.isDestroyed()) {
        mapPopoutWindow.close();
    }
    mapPopoutWindow = null;
}

function openMapPopoutWindow(initPayload = null) {
    if (initPayload) {
        pendingMapPopoutInit = initPayload;
    }

    if (mapPopoutWindow && !mapPopoutWindow.isDestroyed()) {
        if (mapPopoutWindow.isMinimized()) mapPopoutWindow.restore();
        mapPopoutWindow.focus();
        if (initPayload) {
            mapPopoutWindow.webContents.send("map-sync-from-main", { type: "init", ...initPayload });
        }
        return;
    }

    const workArea = screen.getPrimaryDisplay()?.workAreaSize || { width: 1440, height: 900 };
    const w = Math.min(1440, Math.max(980, Math.round(workArea.width * 0.86)));
    const h = Math.min(920, Math.max(640, Math.round(workArea.height * 0.86)));

    const popOpts = {
        width: w,
        height: h,
        minWidth: 820,
        minHeight: 540,
        title: "TAKTIČKA KARTA RH • TACTICAL CHAT SYSTEM",
        frame: true,
        resizable: true,
        maximizable: true,
        minimizable: true,
        fullscreenable: true,
        backgroundColor: (pendingMapPopoutInit && pendingMapPopoutInit.isDark) ? "#0c110e" : "#f2f5f3",
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: process.platform !== "linux",
            backgroundThrottling: false
        }
    };

    if (fs.existsSync(ICON_PATH)) {
        popOpts.icon = ICON_PATH;
    }

    mapPopoutWindow = new BrowserWindow(popOpts);
    mapPopoutWindow.setMenuBarVisibility(false);
    const popQuery = pendingMapPopoutInit && pendingMapPopoutInit.tileBaseUrl
        ? { server: String(pendingMapPopoutInit.tileBaseUrl) }
        : undefined;
    mapPopoutWindow.loadFile(path.join(__dirname, "public", "map-popout.html"), popQuery ? { query: popQuery } : undefined);

    mapPopoutWindow.once("ready-to-show", () => {
        if (mapPopoutWindow && !mapPopoutWindow.isDestroyed()) {
            mapPopoutWindow.show();
            mapPopoutWindow.focus();
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send("map-popout-state", { open: true });
            }
        }
    });

    mapPopoutWindow.on("enter-full-screen", () => {
        if (mapPopoutWindow && !mapPopoutWindow.isDestroyed()) {
            mapPopoutWindow.webContents.send("map-popout-fullscreen-state", true);
        }
    });

    mapPopoutWindow.on("leave-full-screen", () => {
        if (mapPopoutWindow && !mapPopoutWindow.isDestroyed()) {
            mapPopoutWindow.webContents.send("map-popout-fullscreen-state", false);
        }
    });

    mapPopoutWindow.on("closed", () => {
        mapPopoutWindow = null;
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("map-popout-state", { open: false });
        }
    });
}

ipcMain.on("win-drag-start", () => {
    stopAllWindowMotion();
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) return;

    const startCursor = screen.getCursorScreenPoint();
    const startBounds = mainWindow.getBounds();

    dragTimer = setInterval(() => {
        if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) {
            stopWindowDrag();
            return;
        }

        const cursor = screen.getCursorScreenPoint();
        const dx = cursor.x - startCursor.x;
        const dy = cursor.y - startCursor.y;

        const nextBounds = {
            x: Math.round(startBounds.x + dx),
            y: Math.round(startBounds.y + dy),
            width: startBounds.width,
            height: startBounds.height
        };

        mainWindow.setBounds(nextBounds);
        lastCustomBounds = { ...nextBounds };
    }, 16);
});

ipcMain.on("win-drag-stop", () => {
    stopWindowDrag();
    rememberCustomBounds();
});

ipcMain.on("win-resize-start", (_event, dir) => {
    stopAllWindowMotion();
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized() || !dir) return;

    const startCursor = screen.getCursorScreenPoint();
    const startBounds = mainWindow.getBounds();

    resizeTimer = setInterval(() => {
        if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) {
            stopWindowResize();
            return;
        }

        const cursor = screen.getCursorScreenPoint();
        const dx = cursor.x - startCursor.x;
        const dy = cursor.y - startCursor.y;

        let x = startBounds.x;
        let y = startBounds.y;
        let width = startBounds.width;
        let height = startBounds.height;

        if (dir.includes("e")) {
            width = Math.max(MIN_W, startBounds.width + dx);
        }
        if (dir.includes("s")) {
            height = Math.max(MIN_H, startBounds.height + dy);
        }
        if (dir.includes("w")) {
            const nextW = Math.max(MIN_W, startBounds.width - dx);
            x = startBounds.x + (startBounds.width - nextW);
            width = nextW;
        }
        if (dir.includes("n")) {
            const nextH = Math.max(MIN_H, startBounds.height - dy);
            y = startBounds.y + (startBounds.height - nextH);
            height = nextH;
        }

        const nextBounds = {
            x: Math.round(x),
            y: Math.round(y),
            width: Math.round(width),
            height: Math.round(height)
        };

        mainWindow.setBounds(nextBounds);
        lastCustomBounds = { ...nextBounds };
    }, 16);
});

ipcMain.on("win-resize-stop", () => {
    stopWindowResize();
    rememberCustomBounds();
});

ipcMain.on("win-minimize", () => {
    stopAllWindowMotion();
    if (mainWindow && !mainWindow.isDestroyed()) {
        rememberCustomBounds();
        mainWindow.minimize();
    }
});

ipcMain.on("win-maximize-toggle", () => {
    stopAllWindowMotion();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
    } else {
        rememberCustomBounds();
        mainWindow.maximize();
    }
});

ipcMain.on("win-close", () => {
    stopAllWindowMotion();
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close();
    }
});

ipcMain.on("win-enter-chat", () => {
    stopAllWindowMotion();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setTitle(APP_TITLE);
    mainWindow.setResizable(true);
    mainWindow.setMinimumSize(MIN_W, MIN_H);

    const isMaxNow = mainWindow.isMaximized();
    if (!isMaxNow) {
        rememberCustomBounds();
    }

    loginStateSnapshot = {
        wasMaximized: isMaxNow,
        bounds: lastCustomBounds ? { ...lastCustomBounds } : mainWindow.getBounds()
    };

    if (!isMaxNow) {
        mainWindow.maximize();
    }

    mainWindow.focus();
    mainWindow.webContents.focus();
    mainWindow.webContents.send("win-maximized-state", true);
});

ipcMain.on("win-back-to-login", () => {
    stopAllWindowMotion();
    closeMapPopoutWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setTitle(APP_TITLE);
    mainWindow.setResizable(true);
    mainWindow.setMinimumSize(MIN_W, MIN_H);

    if (loginStateSnapshot.wasMaximized) {
        if (!mainWindow.isMaximized()) {
            mainWindow.maximize();
        }
        mainWindow.webContents.send("win-maximized-state", true);
        return;
    }

    if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
    }

    const targetBounds = loginStateSnapshot.bounds || lastCustomBounds;
    if (targetBounds) {
        mainWindow.setBounds(targetBounds);
        lastCustomBounds = { ...targetBounds };
    } else {
        mainWindow.setSize(DEFAULT_W, DEFAULT_H);
        mainWindow.center();
    }
    mainWindow.webContents.send("win-maximized-state", false);
});

ipcMain.on("open-map-popout", (_event, initPayload) => {
    openMapPopoutWindow(initPayload || null);
});

ipcMain.on("close-map-popout", () => {
    closeMapPopoutWindow();
});

ipcMain.on("map-popout-ready", () => {
    if (mapPopoutWindow && !mapPopoutWindow.isDestroyed() && pendingMapPopoutInit) {
        mapPopoutWindow.webContents.send("map-sync-from-main", { type: "init", ...pendingMapPopoutInit });
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("map-popout-request-sync");
    }
});

ipcMain.on("map-popout-toggle-fullscreen", () => {
    if (!mapPopoutWindow || mapPopoutWindow.isDestroyed()) return;
    const nextFs = !mapPopoutWindow.isFullScreen();
    mapPopoutWindow.setFullScreen(nextFs);
    mapPopoutWindow.webContents.send("map-popout-fullscreen-state", nextFs);
});

ipcMain.on("map-sync-to-popout", (_event, msg) => {
    if (msg && msg.tacticalMap && pendingMapPopoutInit) {
        pendingMapPopoutInit.tacticalMap = msg.tacticalMap;
    }
    if (mapPopoutWindow && !mapPopoutWindow.isDestroyed()) {
        mapPopoutWindow.webContents.send("map-sync-from-main", msg);
    }
});

ipcMain.on("map-sync-from-popout", (_event, action) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("map-action-from-popout", action);
    }
});

function probeLocalHealth(port = 3000) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            resolve(val);
        };
        const tryProto = (proto) => {
            const mod = proto === "https" ? https : http;
            const req = mod.request({
                hostname: "127.0.0.1",
                port,
                path: "/api/health",
                method: "GET",
                timeout: 650,
                rejectUnauthorized: false
            }, (res) => {
                if (res.statusCode !== 200) {
                    res.resume();
                    if (proto === "https") tryProto("http"); else finish(null);
                    return;
                }
                let raw = "";
                res.on("data", (chunk) => { raw += chunk; });
                res.on("end", () => {
                    try {
                        const data = JSON.parse(raw);
                        if (data && data.ok) {
                            const ip = data.lanIp || "127.0.0.1";
                            const p = Number(data.port) || port;
                            const pr = data.protocol || proto;
                            finish({ found: true, ip, port: p, protocol: pr, hostname: data.hostname || "", display: `${ip}:${p}`, url: `${pr}://${ip}:${p}` });
                            return;
                        }
                    } catch (_) {}
                    if (proto === "https") tryProto("http"); else finish(null);
                });
            });
            req.on("timeout", () => { try { req.destroy(); } catch (_) {} if (proto === "https") tryProto("http"); else finish(null); });
            req.on("error", () => { if (proto === "https") tryProto("http"); else finish(null); });
            req.end();
        };
        tryProto("https");
    });
}

function discoverLanServerViaUdp(timeoutMs = 1100) {
    return new Promise((resolve) => {
        let settled = false;
        let sock = null;
        let timer = null;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (sock) { try { sock.close(); } catch (_) {} }
            resolve(val);
        };

        try {
            sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
            sock.on("error", () => finish(null));
            sock.on("message", (msg, rinfo) => {
                try {
                    const data = JSON.parse(String(msg || ""));
                    if (data && data.app === "TCS-SERVER" && data.port) {
                        const ip = data.ip || (rinfo && rinfo.address) || "";
                        const p = Number(data.port) || 3000;
                        const pr = data.protocol === "http" ? "http" : "https";
                        if (ip) {
                            finish({ found: true, ip, port: p, protocol: pr, hostname: data.hostname || "", display: `${ip}:${p}`, url: `${pr}://${ip}:${p}` });
                        }
                    }
                } catch (_) {}
            });

            const sendProbes = () => {
                try { sock.setBroadcast(true); } catch (_) {}
                const targets = new Set(["127.0.0.1", "255.255.255.255"]);
                try {
                    const ifaces = os.networkInterfaces();
                    Object.values(ifaces).forEach((list) => {
                        (list || []).forEach((iface) => {
                            if (iface && iface.family === "IPv4" && !iface.internal && iface.address) {
                                const parts = iface.address.split(".");
                                if (parts.length === 4) {
                                    targets.add(`${parts[0]}.${parts[1]}.${parts[2]}.255`);
                                }
                            }
                        });
                    });
                } catch (_) {}
                const probeBuf = Buffer.from("TCS-DISCOVER", "utf8");
                targets.forEach((addr) => {
                    try { sock.send(probeBuf, 0, probeBuf.length, 41234, addr, () => {}); } catch (_) {}
                });
            };

            sock.bind(0, "0.0.0.0", sendProbes);
            timer = setTimeout(() => finish(null), timeoutMs);
        } catch (_) {
            finish(null);
        }
    });
}

ipcMain.handle("discover-lan-server", async () => {
    try {
        const udpHit = await discoverLanServerViaUdp(1100);
        if (udpHit && udpHit.found) return udpHit;
        const localHit = await probeLocalHealth(3000);
        if (localHit && localHit.found) return localHit;
    } catch (_) {}
    return { found: false };
});

if (gotSingleInstanceLock) {
    app.whenReady().then(() => {
        // Accept TCS self-signed LAN TLS certificates for all fetch/XHR/WebSocket/tile requests
        // on private LAN/loopback hosts while keeping strict Chromium CA validation for public internet.
        session.defaultSession.setCertificateVerifyProc((request, callback) => {
            if (isPrivateLanHostname(request.hostname)) {
                callback(0);
                return;
            }
            callback(-3);
        });

        createWindow();

        app.on("activate", () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                createWindow();
            }
        });
    });
}

app.on("window-all-closed", () => {
    stopAllWindowMotion();
    if (process.platform !== "darwin") {
        app.quit();
    }
});