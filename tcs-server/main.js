const { app, BrowserWindow, ipcMain, Menu, dialog, session } = require("electron");
const path = require("path");
const fs = require("fs");

const APP_TITLE = "TACTICAL CHAT SYSTEM — Poslužitelj";
const ICON_PATH = path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
let mainWindow = null;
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
            if (raw === "en" || raw === "hr") defaultLang = raw;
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
ipcMain.handle("test-ldap-connection", async (_event, payload) => {
    if (serverModule && typeof serverModule.testLdapConnection === "function") {
        return await serverModule.testLdapConnection(payload);
    }
    return { ok: false, error: "Server module not ready." };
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

        app.on("activate", () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                createWindow();
            }
        });
    });
}

app.on("before-quit", () => {
    handleGracefulShutdown();
});

app.on("window-all-closed", () => {
    handleGracefulShutdown();
    if (process.platform !== "darwin") {
        app.quit();
    }
});