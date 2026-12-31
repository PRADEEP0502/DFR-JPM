import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development all /api calls (login, shared data, ERP proxy) go to server.js.
// Run `npm start` in one terminal and `npm run dev` in another.
const proxy = { '/api': { target: process.env.API_URL || 'http://localhost:3000', changeOrigin: true } };

export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
});
