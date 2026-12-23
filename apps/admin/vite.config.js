import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // האתר ותוסף הקיבוץ חייבים להשתמש באותו עותק של Leaflet.
    alias: [{ find: /^leaflet$/, replacement: 'leaflet/dist/leaflet-src.esm.js' }],
  },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
