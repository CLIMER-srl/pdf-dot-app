const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame && location.href === 'reader://local/') {
  contextBridge.exposeInMainWorld('readerDesktop', {
    newWindow: (token='') => ipcRenderer.invoke('reader:window',token),
    launch: () => ipcRenderer.invoke('reader:launch'),
    receive(callback) {
      ipcRenderer.on('reader:pdf', (_, file) => callback(file));
      ipcRenderer.send('reader:ready');
    },
    save: (name, bytes, reveal=false) => ipcRenderer.invoke('reader:save', name, bytes, reveal),
    version: () => ipcRenderer.invoke('reader:version'),
    verify: () => ipcRenderer.invoke('reader:verify'),
    updates: () => ipcRenderer.invoke('reader:updates'),
  });
}
