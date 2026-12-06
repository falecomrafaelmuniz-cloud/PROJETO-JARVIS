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
  });

  mainWindow.on('restore', () => {
    if (!mainWindow) return;
    if (wasFullScreenBeforeMinimize) {
      wasFullScreenBeforeMinimize = false;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
          mainWindow.setFullScreen(true);
        }
      }, 35);
      return;
    }
    if (!boundsBeforeMinimize) return;
    const target = { ...boundsBeforeMinimize };
    boundsBeforeMinimize = null;
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
        mainWindow.setBounds(target);
      }
    }, 35);
  });

  mainWindow.on('maximize', () => {
    mainWindow.unmaximize();
    mainWindow.webContents.send('jarvis:toggle-orb-mode');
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
  });

  ipcMain.removeHandler('jarvis:toggle-maximize-window');
  ipcMain.handle('jarvis:toggle-maximize-window', () => {
    if (!mainWindow) return false;
    const current = mainWindow.getBounds();
    const display = screen.getDisplayMatching(current);
    const alreadyMaximized = Boolean(mainWindow.isFullScreen() || isWindowPseudoMaximized);

    if (alreadyMaximized) {
      if (mainWindow.isFullScreen()) {
        mainWindow.setFullScreen(false);
      }
      const target = savedMaxBounds ? { ...savedMaxBounds } : null;
      savedMaxBounds = null;
      isWindowPseudoMaximized = false;
      setTimeout(() => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (target && target.x !== undefined && target.y !== undefined) {
          mainWindow.setBounds(target);
        } else {
          mainWindow.setSize(1320, 840);
          mainWindow.center();
        }
      }, 40);
      return false;
    } else {
      savedMaxBounds = { ...current };
      isWindowPseudoMaximized = true;
      mainWindow.setFullScreen(true);
      if (!mainWindow.isFullScreen()) {
        mainWindow.setBounds(display.bounds);
      }
      return true;
    }
  });

  // Abre links externos no navegador padrão do usuário
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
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
