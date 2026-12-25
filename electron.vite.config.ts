import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const CSP =
  "default-src 'self'; script-src 'self' blob:; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src recall:; connect-src 'self'"

export default defineConfig({
  main: {},
  // A sandboxed preload must be CommonJS.
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    plugins: [
      react(),
      {
        // Build only: the dev server needs inline scripts for hot reload.
        name: 'csp',
        apply: 'build',
        transformIndexHtml: () => [
          { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }
        ]
      }
    ]
  }
})
