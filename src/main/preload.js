'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cleaner', {
  list: () => ipcRenderer.invoke('list'),
  scan: () => ipcRenderer.invoke('scan'),
  scanAdmin: () => ipcRenderer.invoke('scan-admin'),
  items: (id, offset, limit, query) => ipcRenderer.invoke('items', id, offset, limit, query),
  clean: (selection) => ipcRenderer.invoke('clean', selection),
  onProgress: (callback) => ipcRenderer.on('progress', (_event, text) => callback(text)),
});
