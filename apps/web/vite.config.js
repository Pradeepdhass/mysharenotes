import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const sharedSrcDir = path.resolve(rootDir, 'packages/shared/src');

export default defineConfig({
  envDir: rootDir,
  plugins: [react()],
  resolve: {
    alias: {
      '@notenest/shared': sharedSrcDir,
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          'firebase-core': ['firebase/app', 'firebase/auth', 'firebase/storage', 'firebase/analytics'],
          'firebase-firestore': ['firebase/firestore'],
          ui: ['lucide-react', 'react-hot-toast'],
        },
      },
    },
  },
});
