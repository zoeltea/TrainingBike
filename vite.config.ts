import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  server: {
    proxy: {
      '/strava-api': {
        target: 'https://www.strava.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/strava-api/, ''),
      },
      '/intervals-api': {
        target: 'https://intervals.icu',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/intervals-api/, ''),
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'TrainingBike — Offline Indoor Cycling',
        short_name: 'TrainingBike',
        description:
          'Offline-first indoor cycling trainer with BLE FTMS/CPS/CSC/HRS, ERG & SIM modes, and Custom Workout Builder',
        theme_color: '#090d16',
        background_color: '#090d16',
        display: 'standalone',
        orientation: 'any',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,tbdem,glb,wasm}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          dexie: ['dexie'],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
