const { app, BrowserWindow, ipcMain, powerSaveBlocker, safeStorage, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Enable Web Bluetooth support in Chromium/Electron on Windows
app.commandLine.appendSwitch('enable-web-bluetooth');
app.commandLine.appendSwitch('enable-experimental-web-platform-features');
// Keep cycling physics, BLE telemetry, Virtual Simulator, and WebSocket sync running smoothly when minimized/standby
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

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
let activeServerPort = PREFERRED_PORT;
let powerSaveBlockerId = null;
let pendingBluetoothCallback = null;
let pendingStravaOAuth = null;
let pendingGoogleOAuth = null;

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
      const parsedUrl = new URL(req.url || '/', `http://localhost:${activeServerPort}`);
      const urlPath = parsedUrl.pathname;

      // Built-in Google OAuth2 PKCE loopback callback handler (http://127.0.0.1:17421/auth/callback)
      if (urlPath === '/auth/callback') {
        const authCode = parsedUrl.searchParams.get('auth_code');
        const errParam = parsedUrl.searchParams.get('error');

        if (pendingGoogleOAuth) {
          const pending = pendingGoogleOAuth;
          pendingGoogleOAuth = null;
          clearTimeout(pending.timer);
          if (authCode) {
            pending.resolve({ authCode });
          } else {
            pending.reject(new Error(errParam ? `Login Google dibatalkan (${errParam})` : 'Kode otorisasi Google tidak ditemukan'));
          }
        }

        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><meta charset="utf-8"><title>TrainingBike × Google Login</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0c0d0f;color:#f4f4f2;font-family:system-ui,-apple-system,sans-serif;}
.card{max-width:420px;padding:28px;border-radius:14px;background:#131518;border:1px solid rgba(255,255,255,0.1);text-align:center;}
.dot{width:46px;height:46px;border-radius:999px;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;background:${authCode ? '#10b981' : '#ef4444'};font-size:22px;font-weight:700;}
p{color:#9ca3af;font-size:14px;line-height:1.5;}</style></head>
<body><div class="card"><div class="dot">${authCode ? '✓' : '!'}</div><h2>${authCode ? 'Login Google Berhasil!' : 'Login Dibatalkan'}</h2>
<p>${authCode ? 'Silakan tutup tab browser ini dan kembali ke aplikasi TrainingBike Desktop.' : 'Login Google tidak selesai. Silakan coba lagi dari TrainingBike.'}</p></div></body></html>`);
        return;
      }

      // Built-in Strava OAuth2 loopback callback handler (http://localhost:17421/strava/callback)
      if (urlPath === '/strava/callback') {
        const code = parsedUrl.searchParams.get('code');
        const scope = parsedUrl.searchParams.get('scope') || '';
        const errParam = parsedUrl.searchParams.get('error');

        if (pendingStravaOAuth) {
          const pending = pendingStravaOAuth;
          pendingStravaOAuth = null;
          clearTimeout(pending.timer);
          if (code) {
            pending.resolve({ code, scope });
          } else {
            pending.reject(new Error(errParam ? `Otorisasi Strava dibatalkan (${errParam})` : 'Kode otorisasi Strava tidak ditemukan'));
          }
        }

        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><meta charset="utf-8"><title>TrainingBike × Strava</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0c0d0f;color:#f4f4f2;font-family:system-ui,-apple-system,sans-serif;}
.card{max-width:420px;padding:28px;border-radius:14px;background:#131518;border:1px solid rgba(255,255,255,0.1);text-align:center;}
.dot{width:46px;height:46px;border-radius:999px;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;background:${code ? '#fc4c02' : '#ef4444'};font-size:22px;font-weight:700;}
p{color:#9ca3af;font-size:14px;line-height:1.5;}</style></head>
<body><div class="card"><div class="dot">${code ? '✓' : '!'}</div><h2>${code ? 'Strava Terhubung!' : 'Otorisasi Dibatalkan'}</h2>
<p>${code ? 'Otorisasi berhasil diterima oleh TrainingBike. Silakan tutup tab browser ini dan kembali ke aplikasi.' : 'Otorisasi Strava tidak diselesaikan. Silakan coba lagi dari aplikasi TrainingBike.'}</p></div></body></html>`);
        return;
      }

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
      backgroundThrottling: false,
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
    activeServerPort = started.port;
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

// --- STRAVA OAUTH2 & CORS-FREE UPLOAD BRIDGE (Main Process) ---
async function parseStravaJson(res, label) {
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg = (json && (json.message || json.error)) || text.slice(0, 200);
    throw new Error(`${label} (HTTP ${res.status}): ${msg}`);
  }
  return json;
}

ipcMain.handle('strava:get-callback-url', () => {
  return `http://localhost:${activeServerPort}/strava/callback`;
});

ipcMain.handle('strava:start-oauth', async (_event, clientId) => {
  if (pendingStravaOAuth) {
    clearTimeout(pendingStravaOAuth.timer);
    pendingStravaOAuth.reject(new Error('Sesi otorisasi Strava sebelumnya digantikan.'));
    pendingStravaOAuth = null;
  }

  const redirectUri = `http://localhost:${activeServerPort}/strava/callback`;
  const params = new URLSearchParams({
    client_id: String(clientId || '').trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    approval_prompt: 'force',
    scope: 'activity:write,read',
  });
  const authUrl = `https://www.strava.com/oauth/authorize?${params.toString()}`;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingStravaOAuth = null;
      reject(new Error('Waktu tunggu otorisasi Strava habis (3 menit). Silakan coba lagi.'));
    }, 180000);

    pendingStravaOAuth = { resolve, reject, timer };
    void shell.openExternal(authUrl);
  });
});

ipcMain.handle('strava:exchange-token', async (_event, { clientId, clientSecret, code }) => {
  const body = new URLSearchParams({
    client_id: String(clientId || '').trim(),
    client_secret: String(clientSecret || '').trim(),
    code: String(code || '').trim(),
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  return parseStravaJson(res, 'Gagal menukar kode OAuth Strava');
});

ipcMain.handle('strava:refresh-token', async (_event, { clientId, clientSecret, refreshToken }) => {
  const body = new URLSearchParams({
    client_id: String(clientId || '').trim(),
    client_secret: String(clientSecret || '').trim(),
    refresh_token: String(refreshToken || '').trim(),
    grant_type: 'refresh_token',
  });
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  return parseStravaJson(res, 'Gagal refresh token Strava');
});

ipcMain.handle(
  'strava:upload-fit',
  async (_event, { accessToken, fitBase64, filename, name, description, externalId, activityType, trainer }) => {
    const bytes = Buffer.from(fitBase64, 'base64');
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), filename || 'ride.fit');
    form.append('data_type', 'fit');
    form.append('name', name || 'TrainingBike Ride');
    form.append('description', description || '');
    form.append('external_id', externalId || `trainingbike_${Date.now()}`);
    form.append('trainer', trainer ? '1' : '0');
    form.append('activity_type', activityType === 'ride' ? 'ride' : 'virtualride');

    const res = await fetch('https://www.strava.com/api/v3/uploads', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    });
    return parseStravaJson(res, 'Gagal mengunggah .FIT ke Strava');
  },
);

ipcMain.handle('strava:poll-upload', async (_event, { accessToken, uploadId }) => {
  const res = await fetch(`https://www.strava.com/api/v3/uploads/${encodeURIComponent(uploadId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return parseStravaJson(res, 'Gagal cek status upload Strava');
});

// --- INTERVALS.ICU OFFICIAL API v1 BRIDGE (100% Free Personal API Key, Zero CORS) ---
function buildIntervalsBasicAuth(apiKey) {
  return `Basic ${Buffer.from(`API_KEY:${String(apiKey || '').trim()}`, 'utf-8').toString('base64')}`;
}

async function parseIntervalsResponse(res, label) {
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg =
      (json && (json.error || json.message)) ||
      (res.status === 401 || res.status === 403
        ? 'API Key tidak valid atau Athlete ID salah.'
        : text.slice(0, 200));
    throw new Error(`${label} (HTTP ${res.status}): ${msg}`);
  }
  return json || {};
}

ipcMain.handle('intervals:test-connection', async (_event, { apiKey, athleteId }) => {
  const aid = encodeURIComponent(String(athleteId || '0').trim() || '0');
  const res = await fetch(`https://intervals.icu/api/v1/athlete/${aid}`, {
    method: 'GET',
    headers: {
      Authorization: buildIntervalsBasicAuth(apiKey),
      Accept: 'application/json',
    },
  });
  return parseIntervalsResponse(res, 'Gagal verifikasi Intervals.icu');
});

ipcMain.handle(
  'intervals:upload-fit',
  async (_event, { apiKey, athleteId, fitBase64, filename, name, description, externalId }) => {
    const aid = encodeURIComponent(String(athleteId || '0').trim() || '0');
    const qs = new URLSearchParams({
      name: String(name || 'TrainingBike Ride'),
      description: String(description || ''),
      external_id: String(externalId || `trainingbike_${Date.now()}`),
    });

    const bytes = Buffer.from(fitBase64, 'base64');
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), filename || 'ride.fit');

    const res = await fetch(`https://intervals.icu/api/v1/athlete/${aid}/activities?${qs.toString()}`, {
      method: 'POST',
      headers: {
        Authorization: buildIntervalsBasicAuth(apiKey),
        Accept: 'application/json',
      },
      body: form,
    });
    return parseIntervalsResponse(res, 'Gagal mengunggah .FIT ke Intervals.icu');
  },
);

// --- ONLINE AUTH: GOOGLE OAUTH2 LOOPBACK + OS safeStorage TOKEN VAULT ---
const AUTH_VAULT_FILE = path.join(app.getPath('userData'), 'tb_auth_vault.enc');

ipcMain.handle('auth:get-callback-url', () => `http://127.0.0.1:${activeServerPort}/auth/callback`);

ipcMain.handle('auth:start-google-oauth', async (_event, startUrl) => {
  if (pendingGoogleOAuth) {
    clearTimeout(pendingGoogleOAuth.timer);
    pendingGoogleOAuth.reject(new Error('Login Google dibatalkan karena permintaan baru.'));
    pendingGoogleOAuth = null;
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingGoogleOAuth = null;
      reject(new Error('Waktu login Google habis (3 menit). Silakan coba lagi.'));
    }, 3 * 60 * 1000);

    pendingGoogleOAuth = { resolve, reject, timer };
    shell.openExternal(String(startUrl)).catch((err) => {
      clearTimeout(timer);
      pendingGoogleOAuth = null;
      reject(err);
    });
  });
});

ipcMain.handle('auth:save-refresh-token', (_event, token) => {
  const str = String(token || '');
  if (!str) {
    if (fs.existsSync(AUTH_VAULT_FILE)) {
      fs.unlinkSync(AUTH_VAULT_FILE);
    }
    return { encrypted: false, ok: true };
  }
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(str);
    fs.writeFileSync(AUTH_VAULT_FILE, enc);
    return { encrypted: true, ok: true };
  }
  return { encrypted: false, ok: false };
});

ipcMain.handle('auth:load-refresh-token', () => {
  if (!fs.existsSync(AUTH_VAULT_FILE)) return null;
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    try {
      const buf = fs.readFileSync(AUTH_VAULT_FILE);
      return safeStorage.decryptString(buf);
    } catch {
      return null;
    }
  }
  return null;
});

ipcMain.handle('auth:clear-refresh-token', () => {
  if (fs.existsSync(AUTH_VAULT_FILE)) {
    try {
      fs.unlinkSync(AUTH_VAULT_FILE);
    } catch {
      // Ignore missing file
    }
  }
  return { ok: true };
});

app.whenReady().then(() => {
  if (powerSaveBlocker && typeof powerSaveBlocker.start === 'function') {
    powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  }
  void createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (powerSaveBlockerId !== null && powerSaveBlocker && powerSaveBlocker.isStarted(powerSaveBlockerId)) {
    powerSaveBlocker.stop(powerSaveBlockerId);
    powerSaveBlockerId = null;
  }
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
