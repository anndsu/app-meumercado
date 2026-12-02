const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronUpdater', {
  downloadAndInstall: (url) => ipcRenderer.invoke('updater:download-and-install', url),
  onProgress: (cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('updater:progress', handler);
    return () => ipcRenderer.removeListener('updater:progress', handler);
  }
});
