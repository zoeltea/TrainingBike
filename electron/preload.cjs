const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trainingBikeDesktop', {
  isElectron: true,
  platform: process.platform,
  onBleDeviceList: (callback) => {
    const handler = (_event, devices) => callback(devices);
    ipcRenderer.on('ble:device-list', handler);
    return () => ipcRenderer.removeListener('ble:device-list', handler);
  },
  selectBleDevice: (deviceId) => ipcRenderer.send('ble:select-device', deviceId),
  cancelBleSelection: () => ipcRenderer.send('ble:cancel-selection'),
  strava: {
    getCallbackUrl: () => ipcRenderer.invoke('strava:get-callback-url'),
    startOAuth: (clientId) => ipcRenderer.invoke('strava:start-oauth', clientId),
    exchangeToken: (params) => ipcRenderer.invoke('strava:exchange-token', params),
    refreshToken: (params) => ipcRenderer.invoke('strava:refresh-token', params),
    uploadFit: (params) => ipcRenderer.invoke('strava:upload-fit', params),
    pollUpload: (params) => ipcRenderer.invoke('strava:poll-upload', params),
  },
  intervals: {
    testConnection: (params) => ipcRenderer.invoke('intervals:test-connection', params),
    uploadFit: (params) => ipcRenderer.invoke('intervals:upload-fit', params),
  },
  auth: {
    getCallbackUrl: () => ipcRenderer.invoke('auth:get-callback-url'),
    startGoogleOAuth: (startUrl) => ipcRenderer.invoke('auth:start-google-oauth', startUrl),
    saveRefreshToken: (token) => ipcRenderer.invoke('auth:save-refresh-token', token),
    loadRefreshToken: () => ipcRenderer.invoke('auth:load-refresh-token'),
    clearRefreshToken: () => ipcRenderer.invoke('auth:clear-refresh-token'),
  },
});
