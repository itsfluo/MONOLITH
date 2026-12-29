import { app, BrowserWindow, shell, Menu } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');
const IS_MAC = process.platform === 'darwin';

let mainWindow = null;
let serverProc = null;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3001;
      srv.close(() => resolve(port));
    });
  });
}

function getBundledFfmpegPath() {
  const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  if (app.isPackaged) {
    const p = path.join(process.resourcesPath, 'bin', binName);
    if (fs.existsSync(p)) return p;
  }
  const devP = path.join(APP_ROOT, 'bin', binName);
  if (fs.existsSync(devP)) return devP;
  return '';
}

function getDefaultExportsDir() {
  // On macOS, app.getPath('videos') maps cleanly to ~/Movies
  const dir = path.join(app.getPath('videos'), 'MONOLITH Exports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getServerEntry() {
  if (app.isPackaged) {
    const unpacked = path.join(process.resourcesPath, 'app.asar.unpacked', 'server', 'index.mjs');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return path.join(APP_ROOT, 'server', 'index.mjs');
}

function getDistDir() {
  if (app.isPackaged) {
    const unpacked = path.join(process.resourcesPath, 'app.asar.unpacked', 'dist');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return path.join(APP_ROOT, 'dist');
}

async function waitForHealth(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return true;
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

function startBackendServer(port) {
  const entry = getServerEntry();
  const ffmpegPath = getBundledFfmpegPath();
  const exportsDir = getDefaultExportsDir();
  const distDir = getDistDir();

  // Electron binary doubles as Node runtime when ELECTRON_RUN_AS_NODE=1
  const proc = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(port),
      ...(ffmpegPath ? { FFMPEG_PATH: ffmpegPath } : {}),
      MONOLITH_EXPORTS_DIR: exportsDir,
      MONOLITH_DIST_DIR: distDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  proc.stdout.on('data', (d) => process.stdout.write(`[SERVER] ${d}`));
  proc.stderr.on('data', (d) => process.stderr.write(`[SERVER ERR] ${d}`));
  return proc;
}

function stopBackendServer() {
  if (!serverProc) return;
  try {
    serverProc.kill('SIGTERM');
  } catch {
    // ignore
  }
  serverProc = null;
}

function installAppMenu() {
  if (!IS_MAC) {
    Menu.setApplicationMenu(null);
    return;
  }
  // Minimal native macOS menu keeps Cmd+C / Cmd+V / Cmd+A / Cmd+Z / Cmd+Q working in inputs
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createMainWindow() {
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  serverProc = startBackendServer(port);

  const ok = await waitForHealth(baseUrl, 20000);
  if (!ok) {
    console.error('[MONOLITH] Local export server failed to start in time.');
  }

  installAppMenu();

  const iconCandidates = IS_MAC
    ? ['icon.icns', 'icon.png']
    : ['icon.ico', 'icon.png'];
  const iconPath = iconCandidates
    .map((f) => path.join(APP_ROOT, 'assets', f))
    .find((p) => fs.existsSync(p));

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    title: 'MONOLITH // Beat Visualizer',
    backgroundColor: '#000000',
    icon: iconPath,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Keep Electron page chrome locked at 100% so Cmd/Ctrl++/-/Scroll zooms the preview canvas only
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow?.webContents.setZoomFactor(1);
    mainWindow?.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  });

  await mainWindow.loadURL(baseUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createMainWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (!IS_MAC) {
      stopBackendServer();
      app.quit();
    } else {
      stopBackendServer();
    }
  });

  app.on('before-quit', () => {
    stopBackendServer();
  });
}
