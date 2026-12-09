const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronConfig', {
  getServerUrl: () => ipcRenderer.sendSync('get-server-url')
});