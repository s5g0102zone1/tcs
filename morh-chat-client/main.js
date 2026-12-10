const { app, BrowserWindow, ipcMain, Menu, screen } = require("electron");
const path = require("path");
const fs = require("fs");

const APP_TITLE = "TACTICAL CHAT SYSTEM";
const MIN_W = 900;
const MIN_H = 580;
const DEFAULT_W = 980;
const DEFAULT_H = 620;
const ICON_PATH = path.join(__dirname, "build", "icon.ico");

app.setPath("userData", path.join(app.getPath("appData"), "tactical-chat-system-client"));
app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");

let mainWindow = null;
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
        transparent: true,
        resizable: true,
        hasShadow: false,
        backgroundColor: "#00000000",
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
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
    mainWindow.loadFile(path.join(__dirname, "public", "index.html"));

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
        mainWindow = null;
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

app.whenReady().then(() => {
    createWindow();

    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on("window-all-closed", () => {
    stopAllWindowMotion();
    if (process.platform !== "darwin") {
        app.quit();
    }
});