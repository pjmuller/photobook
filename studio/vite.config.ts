import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  base: './',
  worker: { format: 'es' },
  optimizeDeps: { include: ['geotiff', 'libheif-js/libheif-wasm/libheif.js'] }, // loaded on first use, inside a worker
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
} as never)
