// Brygga mellan skrivbordsappen och webbgränssnittet (contextIsolation är på).
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const handler = (_e, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('naviNative', {
  isDesktop: true,
  platform: process.platform,
  hasWindowsLocation: process.platform === 'win32',
  startLocation: () => ipcRenderer.invoke('loc:start'),
  stopLocation: () => ipcRenderer.invoke('loc:stop'),
  onLocation: (cb) => subscribe('loc:fix', cb),
  onLocationStatus: (cb) => subscribe('loc:status', cb),
  keepAwake: (on) => ipcRenderer.invoke('power:keepAwake', !!on),
});
