const config = {
  appId: 'com.trainingbike.offline',
  appName: 'TrainingBike',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#090d16',
  },
  plugins: {
    BluetoothLe: {
      displayStrings: {
        scanning: 'Mencari sensor Bluetooth sepeda...',
        cancel: 'Batal',
        availableDevices: 'Sensor Tersedia',
        noDeviceFound: 'Tidak ada sensor BLE ditemukan',
      },
    },
  },
};

export default config;
