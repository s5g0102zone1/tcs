const { contextBridge, ipcRenderer } = require("electron");

const ALLOWED_INVOKE_CHANNELS = new Set([
    "get-server-info",
    "start-server-service",
    "stop-server-service",
    "get-log-history",
    "trigger-manual-backup",
    "reset-all-server-data",
    "get-auth-config",
    "save-auth-config",
    "test-ldap-connection",
    "kick-connected-user",
    "open-data-folder",
    "export-server-logs",
    "hide-to-tray"
]);

const ALLOWED_RECEIVE_CHANNELS = new Set([
    "server-log",
    "server-state-changed"
]);

contextBridge.exposeInMainWorld("tcsServerDesktop", {
    platform: process.platform,
    invoke(channel, ...args) {
        if (!ALLOWED_INVOKE_CHANNELS.has(channel)) {
            return Promise.reject(new Error(`Unauthorized IPC channel: ${channel}`));
        }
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
