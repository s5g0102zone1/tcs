const { contextBridge, ipcRenderer } = require("electron");

const ALLOWED_SEND_CHANNELS = new Set([
    "win-drag-start",
    "win-drag-stop",
    "win-resize-start",
    "win-resize-stop",
    "win-minimize",
    "win-maximize-toggle",
    "win-close",
    "win-enter-chat",
    "win-back-to-login",
    "open-map-popout",
    "close-map-popout",
    "map-popout-ready",
    "map-popout-toggle-fullscreen",
    "map-sync-to-popout",
    "map-sync-from-popout"
]);

const ALLOWED_RECEIVE_CHANNELS = new Set([
    "win-maximized-state",
    "map-popout-state",
    "map-popout-request-sync",
    "map-action-from-popout",
    "map-popout-fullscreen-state",
    "map-sync-from-main"
]);

const ALLOWED_INVOKE_CHANNELS = new Set([
    "discover-lan-server"
]);

contextBridge.exposeInMainWorld("tcsDesktop", {
    platform: process.platform,
    send(channel, ...args) {
        if (!ALLOWED_SEND_CHANNELS.has(channel)) return;
        ipcRenderer.send(channel, ...args);
    },
    invoke(channel, ...args) {
        if (!ALLOWED_INVOKE_CHANNELS.has(channel)) return Promise.resolve(null);
        return ipcRenderer.invoke(channel, ...args);
    },
    on(channel, listener) {
        if (!ALLOWED_RECEIVE_CHANNELS.has(channel) || typeof listener !== "function") {
            return () => {};
        }
        const wrapped = (_event, ...args) => listener(null, ...args);
        ipcRenderer.on(channel, wrapped);
        return () => ipcRenderer.removeListener(channel, wrapped);
    }
});
