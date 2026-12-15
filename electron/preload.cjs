// Web版の画面から使える最小限の機能だけを公開する
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('igoNative', {
  isElectron: true,
  saveFile: (name, text) => ipcRenderer.invoke('igo:save-file', { name, text }),
  openFile: () => ipcRenderer.invoke('igo:open-file'),
  quit: () => ipcRenderer.send('igo:quit'),
});
