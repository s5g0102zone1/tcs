const { app, BrowserWindow, ipcMain, Menu, dialog, session, Tray, nativeImage, shell, clipboard } = require("electron");
const path = require("path");
const fs = require("fs");

const APP_TITLE = "TACTICAL CHAT SYSTEM — Poslužitelj";
const ICON_PATH = path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
let mainWindow = null;
let tray = null;
let isQuitting = false;
let currentUiLang = "hr";
let serverInfo = null;
let serverModule = null;
const logBuffer = [];

app.setPath("userData", path.join(app.getPath("appData"), "tactical-chat-system-server"));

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

function appendStartupError(prefix, err) {
    const msg = `[${new Date().toISOString()}] ${prefix}: ${err && err.stack ? err.stack : String(err)}\n`;
    try {
        const logDir = app.isReady() ? app.getPath("userData") : path.join(app.getPath("appData"), "tactical-chat-system-server");
        fs.mkdirSync(logDir, { recursive: true });
        fs.appendFileSync(path.join(logDir, "server-startup-error.log"), msg, "utf8");
    } catch (_) {}
    console.error(msg);
}

process.on("uncaughtException", (err) => {
    appendStartupError("uncaughtException", err);
    try {
        if (serverModule && typeof serverModule.emergencySave === "function") {
            serverModule.emergencySave();
        }
    } catch (_) {}
});

process.on("unhandledRejection", (reason) => {
    appendStartupError("unhandledRejection", reason);
    try {
        if (serverModule && typeof serverModule.emergencySave === "function") {
            serverModule.emergencySave();
        }
    } catch (_) {}
});

function handleGracefulShutdown() {
    try {
        if (serverModule && typeof serverModule.shutdownServer === "function") {
            serverModule.shutdownServer();
        }
    } catch (err) {
        appendStartupError("shutdownServer", err);
    }
}

process.on("SIGINT", () => {
    handleGracefulShutdown();
    app.quit();
});

process.on("SIGTERM", () => {
    handleGracefulShutdown();
    app.quit();
});

function loadEnvIfPresent() {
    if (process.platform !== "linux" && process.env.TCS_ENABLE_LDAP !== "true") {
        return;
    }
    const candidates = [
        process.env.TCS_CONFIG_FILE ? String(process.env.TCS_CONFIG_FILE).trim() : null,
        path.join(app.getPath("userData"), "login.env"),
        process.platform === "linux" ? "/etc/tcs-server/login.env" : null,
        path.join(process.resourcesPath || __dirname, "login.env"),
        path.join(__dirname, "login.env")
    ].filter(Boolean);
    for (const envPath of candidates) {
        try {
            if (!fs.existsSync(envPath)) continue;
            const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith("#")) continue;
                const eqIdx = trimmed.indexOf("=");
                if (eqIdx === -1) continue;
                const key = trimmed.slice(0, eqIdx).trim();
                const val = trimmed.slice(eqIdx + 1).trim();
                if (key && process.env[key] === undefined) {
                    process.env[key] = val;
                }
            }
            break;
        } catch (_) {}
    }
}

function createTray() {
    if (tray) return;
    try {
        let icon = fs.existsSync(ICON_PATH) ? nativeImage.createFromPath(ICON_PATH) : nativeImage.createEmpty();
        if (process.platform !== "win32" && !icon.isEmpty()) {
            icon = icon.resize({ width: 22, height: 22 });
        }
        tray = new Tray(icon);
        tray.setToolTip(APP_TITLE);

        const showMainWindow = () => {
            if (!mainWindow || mainWindow.isDestroyed()) {
                createWindow();
                return;
            }
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
        };

        const rebuildTrayMenu = () => {
            const isEn = currentUiLang === "en";
            const addr = serverInfo ? `${serverInfo.protocol || "https"}://${serverInfo.ip || "127.0.0.1"}:${serverInfo.port || 3000}` : "https://127.0.0.1:3000";
            const online = serverModule && typeof serverModule.getOnlineCount === "function" ? serverModule.getOnlineCount() : 0;
            const ctxMenu = Menu.buildFromTemplate([
                { label: isEn ? `TCS Server (${online} online)` : `TCS Poslužitelj (${online} online)`, enabled: false },
                { type: "separator" },
                { label: isEn ? "Open Server Window" : "Otvori prozor poslužitelja", click: showMainWindow },
                {
                    label: isEn ? `Copy LAN address (${addr})` : `Kopiraj LAN adresu (${addr})`,
                    click: () => {
                        try { clipboard.writeText(addr); } catch (_) {}
                    }
                },
                {
                    label: isEn ? "Backup now" : "Backup sada",
                    click: () => {
                        try {
                            if (serverModule && typeof serverModule.createManualBackup === "function") {
                                serverModule.createManualBackup();
                            }
                        } catch (_) {}
                    }
                },
                {
                    label: isEn ? "Open data folder (data/)" : "Otvori mapu podataka (data/)",
                    click: () => {
                        if (serverInfo && serverInfo.storageRoot) {
                            shell.openPath(serverInfo.storageRoot).catch(() => {});
                        }
                    }
                },
                { type: "separator" },
                {
                    label: isEn ? "Stop Server & Quit" : "Zaustavi poslužitelj i izađi",
                    click: () => {
                        isQuitting = true;
                        handleGracefulShutdown();
                        app.quit();
                    }
                }
            ]);
            tray.setContextMenu(ctxMenu);
        };

        rebuildTrayMenu();
        tray.on("click", showMainWindow);
        tray.on("double-click", showMainWindow);
        tray.on("right-click", rebuildTrayMenu);
    } catch (err) {
        appendStartupError("createTray", err);
    }
}

function createWindow() {
    Menu.setApplicationMenu(null);

    const winOpts = {
        width: 1280,
        height: 760,
        minWidth: 980,
        minHeight: 620,
        title: APP_TITLE,
        backgroundColor: "#f2f5f3",
        autoHideMenuBar: true,
        webPreferences: {
            preload: path.join(__dirname, "preload.js"),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            backgroundThrottling: false
        }
    };

    if (fs.existsSync(ICON_PATH)) {
        winOpts.icon = ICON_PATH;
    }

    mainWindow = new BrowserWindow(winOpts);

    mainWindow.setMenuBarVisibility(false);
    let defaultLang = null;
    try {
        const langFile = path.join(process.resourcesPath || __dirname, "default-lang.txt");
        if (fs.existsSync(langFile)) {
            const raw = fs.readFileSync(langFile, "utf8").trim().toLowerCase();
            if (raw === "en" || raw === "hr") {
                defaultLang = raw;
                currentUiLang = raw;
            }
        }
    } catch (_) {}
    mainWindow.loadFile(
        path.join(__dirname, "server-ui.html"),
        defaultLang ? { query: { lang: defaultLang } } : undefined
    );

    mainWindow.webContents.on("did-fail-load", (_e, code, desc, url) => {
        appendStartupError("did-fail-load", `${code} ${desc} (${url})`);
    });

    mainWindow.webContents.on("render-process-gone", (_e, details) => {
        appendStartupError("render-process-gone", JSON.stringify(details || {}));
        try {
            if (serverModule && typeof serverModule.emergencySave === "function") {
                serverModule.emergencySave();
            }
        } catch (_) {}
        if (mainWindow && !mainWindow.isDestroyed()) {
            setTimeout(() => {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.loadFile(path.join(__dirname, "server-ui.html"));
                }
            }, 1000);
        }
    });

    mainWindow.on("close", (event) => {
        if (isQuitting) return;
        event.preventDefault();
        const isEn = currentUiLang === "en";
        const online = serverModule && typeof serverModule.getOnlineCount === "function"
            ? serverModule.getOnlineCount()
            : 0;
        const choice = dialog.showMessageBoxSync(mainWindow, {
            type: "question",
            title: isEn ? "TCS Server — Active Service" : "TCS Poslužitelj — Aktivan servis",
            message: isEn
                ? `TCS Server is running (${online} connected operator${online === 1 ? "" : "s"}).`
                : `TCS Poslužitelj je aktivan (${online} spojenih operatera).`,
            detail: isEn
                ? "Hide to System Tray to keep the server running in the background without disconnecting LAN clients, or stop the server completely."
                : "Sakrijte prozor u sistemsku traku (pokraj sata) kako bi poslužitelj nastavio raditi u pozadini bez prekidanja veze za klijente, ili potpuno zaustavite poslužitelj.",
            buttons: isEn
                ? ["Hide to System Tray", "Cancel", "Stop Server"]
                : ["Sakrij u sistemsku traku", "Odustani", "Zaustavi poslužitelj"],
            defaultId: 0,
            cancelId: 1
        });
        if (choice === 0) {
            if (!tray) createTray();
            mainWindow.hide();
        } else if (choice === 2) {
            isQuitting = true;
            handleGracefulShutdown();
            app.quit();
        }
    });

    mainWindow.on("closed", () => {
        mainWindow = null;
    });
}

ipcMain.handle("get-server-info", () => serverInfo);
ipcMain.handle("get-log-history", () => logBuffer);
ipcMain.handle("get-auth-config", () => {
    if (serverModule && typeof serverModule.getAuthConfig === "function") {
        return serverModule.getAuthConfig();
    }
    return null;
});
ipcMain.handle("save-auth-config", (_event, payload) => {
    if (serverModule && typeof serverModule.saveAuthConfig === "function") {
        return serverModule.saveAuthConfig(payload);
    }
    return { ok: false, error: "Server module not ready." };
});
ipcMain.handle("save-local-auth-config", (_event, payload) => {
    if (serverModule && typeof serverModule.saveLocalAuthConfig === "function") {
        return serverModule.saveLocalAuthConfig(payload);
    }
    return { ok: false, error: "Server module not ready." };
});
ipcMain.handle("test-ldap-connection", async (_event, payload) => {
    if (serverModule && typeof serverModule.testLdapConnection === "function") {
        return await serverModule.testLdapConnection(payload);
    }
    return { ok: false, error: "Server module not ready." };
});

ipcMain.handle("kick-connected-user", async (_event, { userId, displayName, lang = "hr" } = {}) => {
    const isEn = lang === "en";
    currentUiLang = isEn ? "en" : "hr";
    const choice = await dialog.showMessageBox(mainWindow, {
        type: "warning",
        title: isEn ? "Disconnect Operator" : "Odspoji operatera",
        message: isEn
            ? `Disconnect "${displayName || userId}" from TCS Server?`
            : `Odspojiti operatera "${displayName || userId}" s TCS poslužitelja?`,
        detail: isEn
            ? "The operator's active session will be terminated immediately."
            : "Aktivna sesija operatera bit će odmah prekinuta.",
        buttons: isEn ? ["Cancel", "Disconnect"] : ["Odustani", "Odspoji"],
        defaultId: 0,
        cancelId: 0
    });
    if (choice.response !== 1) return { ok: false, cancelled: true };
    if (serverModule && typeof serverModule.kickUserById === "function") {
        return serverModule.kickUserById(userId);
    }
    return { ok: false, error: "Server module not ready." };
});

ipcMain.handle("open-data-folder", async () => {
    if (serverInfo && serverInfo.storageRoot) {
        try {
            fs.mkdirSync(serverInfo.storageRoot, { recursive: true });
            const errStr = await shell.openPath(serverInfo.storageRoot);
            return { ok: !errStr, path: serverInfo.storageRoot, error: errStr || null };
        } catch (err) {
            return { ok: false, error: String(err && err.message ? err.message : err) };
        }
    }
    return { ok: false, error: "Storage folder not initialized." };
});

ipcMain.handle("export-server-logs", async (_event, { text = "", lang = "hr" } = {}) => {
    const isEn = lang === "en";
    currentUiLang = isEn ? "en" : "hr";
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const res = await dialog.showSaveDialog(mainWindow, {
        title: isEn ? "Export TCS Server Log" : "Izvezi zapisnik TCS poslužitelja",
        defaultPath: path.join(app.getPath("documents"), `TCS-Server-Log-${stamp}.txt`),
        filters: [{ name: "Text Files (*.txt)", extensions: ["txt"] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
    try {
        fs.writeFileSync(res.filePath, String(text || ""), "utf8");
        return { ok: true, filePath: res.filePath };
    } catch (err) {
        return { ok: false, error: String(err && err.message ? err.message : err) };
    }
});

ipcMain.handle("hide-to-tray", () => {
    if (!tray) createTray();
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide();
    }
    return { ok: true };
});

ipcMain.handle("trigger-manual-backup", () => {
    if (serverModule && typeof serverModule.createManualBackup === "function") {
        return serverModule.createManualBackup();
    }
    return { ok: false };
});

ipcMain.handle("reset-all-server-data", async (_event, lang = "hr") => {
    const isEn = lang === "en";
    const choice = await dialog.showMessageBox(mainWindow, {
        type: "warning",
        title: isEn ? "TCS Server — Fresh Start" : "TCS Poslužitelj — Friški start",
        message: isEn ? "Delete ALL stored data on the server?" : "Obrisati SVE spremljene podatke na poslužitelju?",
        detail: isEn
            ? "All messages, channels, groups, orders, SITREP reports, map markers, files, and backup snapshots will be permanently deleted. Use only when starting completely fresh."
            : "Trajno će se ukloniti sve poruke, kanali, grupe, zapovijedi, SITREP izvješća, oznake s karte, datoteke i backup snapshotovi. Koristite samo kad želite krenuti potpuno ispočetka.",
        buttons: isEn ? ["Cancel", "Yes, delete all (Fresh start)"] : ["Odustani", "Da, obriši sve (Friški start)"],
        defaultId: 0,
        cancelId: 0
    });
    if (choice.response !== 1) return { ok: false, cancelled: true };
    if (serverModule && typeof serverModule.resetAllData === "function") {
        logBuffer.length = 0;
        return serverModule.resetAllData();
    }
    return { ok: false };
});

if (gotSingleInstanceLock) {
    app.whenReady().then(() => {
        session.defaultSession.setCertificateVerifyProc((request, callback) => {
            const host = String(request.hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
            if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
                callback(0);
                return;
            }
            callback(-3);
        });

        loadEnvIfPresent();

        try {
            serverModule = require("./server/server");
            serverInfo = serverModule.startServer((entry) => {
                logBuffer.push(entry);
                if (logBuffer.length > 500) logBuffer.shift();
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send("server-log", entry);
                }
            }, 3000);
        } catch (err) {
            appendStartupError("startServer", err);
            dialog.showErrorBox(
                "TCS Poslužitelj — Greška pri pokretanju",
                `Poslužitelj nije uspio pokrenuti pozadinski servis:\n${err && err.message ? err.message : String(err)}`
            );
        }

        createWindow();
        createTray();

        app.on("activate", () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                createWindow();
            }
        });
    });
}

app.on("before-quit", () => {
    isQuitting = true;
    handleGracefulShutdown();
});

app.on("window-all-closed", () => {
    handleGracefulShutdown();
    if (process.platform !== "darwin") {
        app.quit();
    }
});