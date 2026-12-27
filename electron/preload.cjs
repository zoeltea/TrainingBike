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
});
