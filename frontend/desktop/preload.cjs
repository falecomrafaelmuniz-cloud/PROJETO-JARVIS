const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jarvisDesktop', {
  setOrbMode: (isOrb) => ipcRenderer.send('jarvis:set-orb-mode', isOrb),
  setIgnoreMouse: (ignore) => ipcRenderer.send('jarvis:set-ignore-mouse', ignore),
  closeWindow: () => ipcRenderer.send('jarvis:close-window'),
  minimizeWindow: () => ipcRenderer.send('jarvis:minimize-window'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('jarvis:toggle-maximize-window'),
  setMaximizeWindow: (maximize) => ipcRenderer.invoke('jarvis:set-maximize-window', maximize),
  restoreWindow: () => ipcRenderer.invoke('jarvis:restore-window'),
  focusWindow: () => ipcRenderer.invoke('jarvis:focus-window'),
  getWindowState: () => ipcRenderer.invoke('jarvis:get-window-state'),
  moveToMonitor: (target = 'next') => ipcRenderer.invoke('jarvis:move-to-monitor', target),
  getWindowPos: () => ipcRenderer.invoke('jarvis:get-window-pos'),
  moveWindow: (x, y) => ipcRenderer.send('jarvis:move-window', { x, y }),
  detachPanel: (panelId, title) => ipcRenderer.invoke('jarvis:detach-panel', { panelId, title }),
  onToggleOrbMode: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('jarvis:toggle-orb-mode', handler);
    return () => ipcRenderer.removeListener('jarvis:toggle-orb-mode', handler);
  },
  onWindowStateChanged: (callback) => {
    const handler = (_e, state) => callback(state);
    ipcRenderer.on('jarvis:window-state-changed', handler);
    return () => ipcRenderer.removeListener('jarvis:window-state-changed', handler);
  },
  setGlobalHotkey: (enabled, accelerator = 'Alt+Space') =>
    ipcRenderer.send('jarvis:set-global-hotkey', { enabled, accelerator }),
  onGlobalHotkey: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('jarvis:global-hotkey', handler);
    return () => ipcRenderer.removeListener('jarvis:global-hotkey', handler);
  },
});
