const { app, BrowserWindow, shell, ipcMain, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, exec } = require('child_process');
const http = require('http');

app.setAppUserModelId('com.jarvis.system');
app.name = 'JARVIS';

let mainWindow = null;
let pythonProcess = null;
let livekitProcess = null;
let nextProcess = null;

const projectRoot = path.resolve(__dirname, '..', '..');
const pythonExe = path.join(projectRoot, '.venv', 'Scripts', 'python.exe');
const agentPy = path.join(projectRoot, 'backend', 'agent.py');
const livekitExe = path.join(projectRoot, 'bin', 'livekit-server.exe');
const livekitConfig = path.join(projectRoot, 'bin', 'livekit.yaml');
const iconPath = path.join(projectRoot, 'jarvis_constellation.ico');

// Função auxiliar para testar se uma URL HTTP está pronta
function checkUrlReady(url, maxRetries = 40, intervalMs = 600) {
  return new Promise((resolve) => {
    let retries = 0;
    const check = () => {
      const req = http.get(url, (res) => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
          resolve(true);
        } else {
          retry();
        }
      });
      req.on('error', () => retry());
      req.setTimeout(3000, () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      retries++;
      if (retries >= maxRetries) {
        resolve(false);
      } else {
        setTimeout(check, intervalMs);
      }
    };

    check();
  });
}

// Inicia processos silenciosos em segundo plano (sem janela de CMD)
function startBackgroundServices() {
  // 1. LiveKit Server (silencioso)
  try {
    livekitProcess = spawn(livekitExe, ['--config', livekitConfig], {
      cwd: projectRoot,
      windowsHide: true,
      stdio: 'ignore',
    });
    console.log('[Desktop] LiveKit iniciado em segundo plano.');
  } catch (err) {
    console.error('[Desktop] Erro ao iniciar LiveKit:', err);
  }

  // 2. Python Agent (silencioso)
  try {
    pythonProcess = spawn(pythonExe, [agentPy, 'start'], {
      cwd: projectRoot,
      windowsHide: true,
      stdio: 'ignore',
    });
    console.log('[Desktop] Python Agent iniciado em segundo plano.');
  } catch (err) {
    console.error('[Desktop] Erro ao iniciar Python Agent:', err);
  }

  // 3. Frontend Next.js (silencioso)
  try {
    const frontendDir = path.resolve(__dirname, '..');
    nextProcess = spawn('pnpm.cmd', ['start'], {
      cwd: frontendDir,
      windowsHide: true,
      stdio: 'ignore',
      shell: true,
    });
    console.log('[Desktop] Frontend Next.js iniciado.');
  } catch (err) {
    console.error('[Desktop] Erro ao iniciar Next.js:', err);
  }
}

// Encerra todos os processos do Jarvis ao sair (incluindo os iniciados pelo launcher externo)
function cleanupProcesses() {
  console.log('[Desktop] Encerrando processos...');
  try {
    if (pythonProcess) {
      exec(`taskkill /F /T /PID ${pythonProcess.pid}`, () => {});
    }
    if (livekitProcess) {
      exec(`taskkill /F /T /PID ${livekitProcess.pid}`, () => {});
    }
    if (nextProcess) {
      exec(`taskkill /F /T /PID ${nextProcess.pid}`, () => {});
    }
    const psCleanup = [
      "Get-CimInstance Win32_Process -Filter \"Name = 'python.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'agent\\.py' } | ForEach-Object { & taskkill /F /T /PID $_.ProcessId 2>$null | Out-Null };",
      "Get-Process -Name 'livekit-server' -ErrorAction SilentlyContinue | ForEach-Object { & taskkill /F /T /PID $_.Id 2>$null | Out-Null };",
      "Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'next|pnpm|start-server\\.js|whatsapp_bridge' } | ForEach-Object { & taskkill /F /T /PID $_.ProcessId 2>$null | Out-Null };",
    ].join(' ');
    spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCleanup],
      { detached: true, stdio: 'ignore', windowsHide: true }
    ).unref();
  } catch {}
}

let savedBounds = null;
let savedMaxBounds = null;
let boundsBeforeMinimize = null;
let isWindowPseudoMaximized = false;
let wasFullScreenBeforeMinimize = false;
const detachedPanelWindows = new Map();

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 320,
    minHeight: 220,
    resizable: true,
    title: 'JARVIS SYSTEM V3.0',
    transparent: true,
    frame: false,
    icon: iconPath,
    autoHideMenuBar: true,
    hasShadow: false,
    maximizable: false,
    fullscreenable: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      devTools: false,
    },
  });

  function getWindowStatePayload() {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { isMaximized: false, isMinimized: false, isFullScreen: false };
    }
    const isFs = mainWindow.isFullScreen();
    return {
      isMaximized: Boolean(isFs || isWindowPseudoMaximized),
      isMinimized: mainWindow.isMinimized(),
      isFullScreen: isFs,
    };
  }

  function emitWindowState() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send('jarvis:window-state-changed', getWindowStatePayload());
    } catch {}
  }

  function setWindowMaximized(shouldMaximize) {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const currentlyMaximized = Boolean(mainWindow.isFullScreen() || isWindowPseudoMaximized);
    const current = mainWindow.getBounds();
    const display = screen.getDisplayMatching(current);

    if (shouldMaximize) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setMinimumSize(320, 220);
      if (!currentlyMaximized && !savedMaxBounds && current.width > 300) {
        savedMaxBounds = { ...current };
      }
      isWindowPseudoMaximized = true;
      mainWindow.show();
      mainWindow.focus();
      mainWindow.setFullScreen(true);
      if (!mainWindow.isFullScreen()) {
        mainWindow.setBounds(display.bounds);
      }
      emitWindowState();
      return true;
    }

    if (mainWindow.isMinimized()) mainWindow.restore();
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
    }
    const target = savedMaxBounds ? { ...savedMaxBounds } : null;
    savedMaxBounds = null;
    isWindowPseudoMaximized = false;
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setMinimumSize(320, 220);
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (target && target.x !== undefined && target.y !== undefined) {
        mainWindow.setBounds(target);
      } else {
        mainWindow.setSize(1320, 840);
        mainWindow.center();
      }
      mainWindow.show();
      mainWindow.focus();
      emitWindowState();
    }, 40);
    emitWindowState();
    return false;
  }

  mainWindow.on('minimize', () => {
    if (!mainWindow) return;
    wasFullScreenBeforeMinimize = Boolean(isWindowPseudoMaximized || mainWindow.isFullScreen());
    if (!wasFullScreenBeforeMinimize && !boundsBeforeMinimize) {
      try {
        const b = mainWindow.getBounds();
        if (b && b.width > 50 && b.height > 50 && b.x > -10000) {
          boundsBeforeMinimize = { ...b };
        }
      } catch {}
    }
    emitWindowState();
  });

  mainWindow.on('restore', () => {
    if (!mainWindow) return;
    if (wasFullScreenBeforeMinimize) {
      wasFullScreenBeforeMinimize = false;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
          mainWindow.setFullScreen(true);
          emitWindowState();
        }
      }, 35);
      return;
    }
    if (!boundsBeforeMinimize) {
      emitWindowState();
      return;
    }
    const target = { ...boundsBeforeMinimize };
    boundsBeforeMinimize = null;
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
        mainWindow.setBounds(target);
        emitWindowState();
      }
    }, 35);
  });

  mainWindow.on('enter-full-screen', () => {
    isWindowPseudoMaximized = true;
    emitWindowState();
  });

  mainWindow.on('leave-full-screen', () => {
    isWindowPseudoMaximized = false;
    emitWindowState();
  });

  mainWindow.on('maximize', () => {
    mainWindow.unmaximize();
    mainWindow.webContents.send('jarvis:toggle-orb-mode');
  });

  ipcMain.removeHandler('jarvis:detach-panel');
  ipcMain.handle('jarvis:detach-panel', (_event, payload = {}) => {
    const panelId = String(payload.panelId || '').trim();
    if (!panelId) return false;

    const existing = detachedPanelWindows.get(panelId);
    if (existing && !existing.isDestroyed()) {
      existing.show();
      existing.focus();
      return true;
    }

    const display = screen.getDisplayMatching(mainWindow.getBounds());
    const width = Math.min(920, display.workArea.width);
    const height = Math.min(720, display.workArea.height);
    const panelWindow = new BrowserWindow({
      width,
      height,
      minWidth: 320,
      minHeight: 220,
      title: payload.title ? `JARVIS - ${payload.title}` : 'JARVIS',
      icon: iconPath,
      resizable: true,
      minimizable: true,
      maximizable: true,
      fullscreenable: true,
      alwaysOnTop: false,
      transparent: false,
      frame: true,
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, 'preload.cjs'),
        devTools: false,
      },
    });

    detachedPanelWindows.set(panelId, panelWindow);
    panelWindow.on('closed', () => {
      detachedPanelWindows.delete(panelId);
    });
    panelWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });

    panelWindow.loadURL(`http://localhost:3000/panel?panel=${encodeURIComponent(panelId)}`);
    panelWindow.once('ready-to-show', () => {
      panelWindow.show();
      panelWindow.focus();
    });
    return true;
  });

  ipcMain.removeHandler('jarvis:get-window-pos');
  ipcMain.handle('jarvis:get-window-pos', () => {
    if (!mainWindow) return [0, 0];
    return mainWindow.getPosition();
  });

  ipcMain.removeAllListeners('jarvis:move-window');
  ipcMain.on('jarvis:move-window', (event, { x, y }) => {
    if (!mainWindow) return;
    if (mainWindow.isFullScreen() || isWindowPseudoMaximized) return;
    mainWindow.setPosition(Math.round(x), Math.round(y));
  });

  // Listener para alternar entre Modo Orb (200x200 flutuante) e Modo Completo
  ipcMain.removeAllListeners('jarvis:set-orb-mode');
  ipcMain.on('jarvis:set-orb-mode', (event, isOrb) => {
    if (!mainWindow) return;
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    if (isOrb) {
      if (isWindowPseudoMaximized && savedMaxBounds && savedMaxBounds.width > 300) {
        savedBounds = savedMaxBounds;
      } else {
        const current = mainWindow.getBounds();
        if (current.width > 300) {
          savedBounds = current;
        }
      }
      isWindowPseudoMaximized = false;
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      mainWindow.setMinimumSize(100, 100);
      const targetSize = 200;
      const origin = savedBounds || mainWindow.getBounds();
      const x = Math.max(10, Math.round(origin.x + (origin.width - targetSize) / 2));
      const y = Math.max(10, Math.round(origin.y + (origin.height - targetSize) / 2));
      mainWindow.setBounds({ x, y, width: targetSize, height: targetSize });
    } else {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setMinimumSize(320, 220);
      if (savedBounds && savedBounds.width > 300) {
        mainWindow.setBounds(savedBounds);
      } else {
        mainWindow.setSize(1320, 840);
        mainWindow.center();
      }
    }
    emitWindowState();
  });

  ipcMain.removeAllListeners('jarvis:set-ignore-mouse');
  ipcMain.on('jarvis:set-ignore-mouse', (event, ignore) => {
    if (!mainWindow) return;
    mainWindow.setIgnoreMouseEvents(ignore, { forward: true });
  });

  ipcMain.removeAllListeners('jarvis:close-window');
  ipcMain.on('jarvis:close-window', () => {
    if (mainWindow) mainWindow.close();
  });

  ipcMain.removeAllListeners('jarvis:minimize-window');
  ipcMain.on('jarvis:minimize-window', () => {
    if (!mainWindow) return;
    wasFullScreenBeforeMinimize = Boolean(isWindowPseudoMaximized || mainWindow.isFullScreen());
    if (!wasFullScreenBeforeMinimize) {
      try {
        const current = mainWindow.getBounds();
        if (current && current.width > 50 && current.height > 50 && current.x > -10000) {
          boundsBeforeMinimize = { ...current };
        }
      } catch {}
    }
    mainWindow.minimize();
    emitWindowState();
  });

  ipcMain.removeHandler('jarvis:toggle-maximize-window');
  ipcMain.handle('jarvis:toggle-maximize-window', () => {
    if (!mainWindow) return false;
    const alreadyMaximized = Boolean(mainWindow.isFullScreen() || isWindowPseudoMaximized);
    return setWindowMaximized(!alreadyMaximized);
  });

  ipcMain.removeHandler('jarvis:set-maximize-window');
  ipcMain.handle('jarvis:set-maximize-window', (_event, maximize) => {
    return setWindowMaximized(Boolean(maximize));
  });

  ipcMain.removeHandler('jarvis:restore-window');
  ipcMain.handle('jarvis:restore-window', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { isMaximized: false };
    if (mainWindow.isMinimized()) {
      wasFullScreenBeforeMinimize = false;
      mainWindow.restore();
    }
    if (mainWindow.isFullScreen() || isWindowPseudoMaximized) {
      setWindowMaximized(false);
    } else {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setMinimumSize(320, 220);
      mainWindow.show();
      mainWindow.focus();
      emitWindowState();
    }
    return { isMaximized: false };
  });

  ipcMain.removeHandler('jarvis:focus-window');
  ipcMain.handle('jarvis:focus-window', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    emitWindowState();
    return true;
  });

  ipcMain.removeHandler('jarvis:get-window-state');
  ipcMain.handle('jarvis:get-window-state', () => {
    return getWindowStatePayload();
  });

  ipcMain.removeHandler('jarvis:move-to-monitor');
  ipcMain.handle('jarvis:move-to-monitor', (_event, target = 'next') => {
    if (!mainWindow || mainWindow.isDestroyed()) return { moved: false, count: 0 };
    const displays = screen.getAllDisplays();
    if (!displays || displays.length <= 1) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      emitWindowState();
      return { moved: false, count: displays ? displays.length : 1 };
    }

    const currentBounds = mainWindow.getBounds();
    const currentDisplay = screen.getDisplayMatching(currentBounds);
    const primaryDisplay = screen.getPrimaryDisplay();
    let currentIdx = displays.findIndex((d) => d.id === currentDisplay.id);
    if (currentIdx < 0) currentIdx = 0;

    const targetNorm = String(target || 'next').toLowerCase().trim();
    let targetIdx = (currentIdx + 1) % displays.length;
    if (targetNorm === 'prev' || targetNorm === 'anterior') {
      targetIdx = (currentIdx - 1 + displays.length) % displays.length;
    } else if (targetNorm === 'primary' || targetNorm === 'principal') {
      const idx = displays.findIndex((d) => d.id === primaryDisplay.id);
      targetIdx = idx >= 0 ? idx : 0;
    } else if (targetNorm === 'secondary' || targetNorm === 'secundario') {
      const idx = displays.findIndex((d) => d.id !== primaryDisplay.id);
      targetIdx = idx >= 0 ? idx : (currentIdx + 1) % displays.length;
    } else if (/^\d+$/.test(targetNorm)) {
      const num = parseInt(targetNorm, 10) - 1;
      if (num >= 0 && num < displays.length) {
        targetIdx = num;
      }
    }

    const targetDisplay = displays[targetIdx];
    const workArea = targetDisplay.workArea || targetDisplay.bounds;
    if (mainWindow.isMinimized()) mainWindow.restore();
    const wasFs = Boolean(mainWindow.isFullScreen() || isWindowPseudoMaximized);
    if (wasFs) {
      mainWindow.setFullScreen(false);
    }

    const refBounds = wasFs && savedMaxBounds ? savedMaxBounds : currentBounds;
    const width = Math.min(Math.max(refBounds.width || 1320, 320), workArea.width);
    const height = Math.min(Math.max(refBounds.height || 840, 220), workArea.height);
    const x = Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2));
    const y = Math.round(workArea.y + Math.max(0, (workArea.height - height) / 2));

    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.setBounds({ x, y, width, height });
      if (wasFs) {
        savedMaxBounds = { x, y, width, height };
        isWindowPseudoMaximized = true;
        setTimeout(() => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          mainWindow.setFullScreen(true);
          mainWindow.show();
          mainWindow.focus();
          emitWindowState();
        }, 60);
      } else {
        mainWindow.show();
        mainWindow.focus();
        emitWindowState();
      }
    }, wasFs ? 40 : 0);

    return { moved: true, monitorIndex: targetIdx + 1, count: displays.length };
  });

  // Abre links externos no navegador padrão do usuário
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Regra de entrada: iniciar sempre em Modo Clássico pegando toda a tela (maximizado)
  try {
    const wa = screen.getPrimaryDisplay().workArea;
    savedMaxBounds = {
      width: 1320,
      height: 840,
      x: Math.round(wa.x + Math.max(0, (wa.width - 1320) / 2)),
      y: Math.round(wa.y + Math.max(0, (wa.height - 840) / 2)),
    };
  } catch {}
  setWindowMaximized(true);

  mainWindow.once('ready-to-show', () => {
    setWindowMaximized(true);
  });
  mainWindow.webContents.once('did-finish-load', () => {
    setWindowMaximized(true);
  });

  // Aguarda o servidor web estar pronto
  const isReady = await checkUrlReady('http://localhost:3000');
  if (isReady && mainWindow) {
    mainWindow.loadURL('http://localhost:3000');
  } else if (mainWindow) {
    mainWindow.loadURL('http://localhost:3000');
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Previne múltiplas instâncias
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  function registerJarvisGlobalHotkey(enabled = true, accelerator = 'Alt+Space') {
    try {
      globalShortcut.unregisterAll();
      if (!enabled) return true;
      const keyCombo = accelerator || 'Alt+Space';
      return globalShortcut.register(keyCombo, () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('jarvis:global-hotkey');
      });
    } catch {
      return false;
    }
  }

  app.whenReady().then(() => {
    // Carrega preferência de atalho global (padrão: Alt+Space ativo)
    let hotkeyEnabled = true;
    let hotkeyKey = 'Alt+Space';
    try {
      const cfgPath = path.join(projectRoot, 'backend', 'jarvis_power_config.json');
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (typeof cfg.global_hotkey_enabled === 'boolean') hotkeyEnabled = cfg.global_hotkey_enabled;
        if (cfg.global_hotkey) hotkeyKey = String(cfg.global_hotkey);
      }
    } catch {}
    registerJarvisGlobalHotkey(hotkeyEnabled, hotkeyKey);

    ipcMain.removeAllListeners('jarvis:set-global-hotkey');
    ipcMain.on('jarvis:set-global-hotkey', (_event, payload) => {
      const enabled = payload?.enabled !== false;
      const key = payload?.accelerator || 'Alt+Space';
      registerJarvisGlobalHotkey(enabled, key);
    });

    // Verifica se os serviços já estão rodando
    http.get('http://localhost:3000', () => {
      createWindow();
    }).on('error', () => {
      startBackgroundServices();
      createWindow();
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => {
    try {
      globalShortcut.unregisterAll();
    } catch {}
  });

  app.on('before-quit', () => {
    cleanupProcesses();
  });

  app.on('window-all-closed', () => {
    cleanupProcesses();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
