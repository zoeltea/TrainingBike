const { app, BrowserWindow, ipcMain, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Enable Web Bluetooth support in Chromium/Electron on Windows
app.commandLine.appendSwitch('enable-web-bluetooth');
app.commandLine.appendSwitch('enable-experimental-web-platform-features');

const DIST_DIR = path.join(__dirname, '..', 'dist');
const PREFERRED_PORT = 17421;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
};

let mainWindow = null;
let staticServer = null;
let pendingBluetoothCallback = null;

function resolveBluetoothSelection(deviceId) {
  if (pendingBluetoothCallback) {
    const cb = pendingBluetoothCallback;
    pendingBluetoothCallback = null;
    try {
      cb(deviceId || '');
    } catch {
      // Callback may already have been resolved
    }
  }
}

/**
 * Serve the bundled dist/ directory on loopback http://127.0.0.1:<port> (100% offline).
 * Why: Chromium requires a non-opaque Secure Context (http://localhost) for Web Bluetooth
 * permissions on Windows AND a stable origin so IndexedDB persists across Portable .exe runs.
 */
function startOfflineStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(DIST_DIR, safeRel === '/' || safeRel === '\\' ? 'index.html' : safeRel);

      fs.readFile(filePath, (err, content) => {
        if (err) {
          // SPA fallback to index.html
          filePath = path.join(DIST_DIR, 'index.html');
          fs.readFile(filePath, (err2, fallback) => {
            if (err2) {
              res.writeHead(404);
              res.end('Not Found');
              return;
            }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(fallback);
          });
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(content);
      });
    });

    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve({ server, port: addr.port });
        });
      } else {
        reject(err);
      }
    });

    server.listen(PREFERRED_PORT, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 940,
    minHeight: 660,
    backgroundColor: '#090d16',
    title: 'TrainingBike — Offline Indoor Cycling',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const ses = mainWindow.webContents.session;

  // Handle Windows/Linux Bluetooth pairing prompts seamlessly
  if (typeof ses.setBluetoothPairingHandler === 'function') {
    ses.setBluetoothPairingHandler((details, callback) => {
      if (details.pairingKind === 'confirm' || details.pairingKind === 'confirmPin') {
        callback({ confirmed: true });
      } else if (details.pairingKind === 'providePin') {
        callback({ confirmed: true, pin: '0000' });
      } else {
        callback({ confirmed: true });
      }
    });
  }

  // Forward discovered BLE devices to renderer modal so user can choose exact sensor/trainer
  mainWindow.webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault();
    pendingBluetoothCallback = callback;

    const cleanList = deviceList.map((d) => ({
      deviceId: d.deviceId,
      deviceName: d.deviceName || 'Unnamed BLE Device',
    }));

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ble:device-list', cleanList);
    }
  });

  // Grant Bluetooth & Web Audio permissions in local desktop runtime
  ses.setPermissionCheckHandler((_wc, permission) => {
    return (
      permission === 'bluetooth' ||
      permission === 'bluetooth-scanning' ||
      permission === 'media'
    );
  });
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(
      permission === 'bluetooth' ||
        permission === 'bluetooth-scanning' ||
        permission === 'media',
    );
  });
  ses.setDevicePermissionHandler((details) => {
    return details.deviceType === 'bluetooth';
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const started = await startOfflineStaticServer();
    staticServer = started.server;
    await mainWindow.loadURL(`http://localhost:${started.port}/`);
  }

  mainWindow.on('closed', () => {
    resolveBluetoothSelection('');
    mainWindow = null;
  });
}

ipcMain.on('ble:select-device', (_event, deviceId) => {
  resolveBluetoothSelection(typeof deviceId === 'string' ? deviceId : '');
});

ipcMain.on('ble:cancel-selection', () => {
  resolveBluetoothSelection('');
});

app.whenReady().then(() => {
  void createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
