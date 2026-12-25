import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { ONLINE } from './src/shared/online.ts'

const at = (p: string): string => resolve(import.meta.dirname, p)

/**
 * The phone app: the same screens and the same core as the laptop, with the phone's own files and encryption.
 * With `--mode site` it is the website: plans can be bought, and the apps can be installed.
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  const services = ['https://api.groq.com', 'https://api.elevenlabs.io', env.VITE_RECALL_SERVER || (mode === 'site' ? ONLINE : null), env.VITE_RECALL_GROQ_URL, env.VITE_RECALL_ELEVENLABS_URL].flatMap((u) => (u ? [new URL(u).origin] : []))
  const CSP = `default-src 'self'; script-src 'self' blob:; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src blob:; connect-src 'self' ${[...new Set(services)].join(' ')}`
  return {
    root: at('src/phone'),
    envDir: import.meta.dirname,
    base: './',
    publicDir: mode === 'site' ? at('src/phone/site') : false,
    // Its own folder: the desktop app's dev server would replace these files, and the page would hang.
    cacheDir: at('node_modules/.vite-phone'),
    optimizeDeps: { include: ['buffer/'] },
    resolve: { alias: { 'node:fs': at('src/phone/node/fs.ts'), 'node:path': at('src/phone/node/path.ts'), 'node:crypto': at('src/phone/node/crypto.ts') } },
    build: { outDir: at('out-phone'), emptyOutDir: true, target: 'chrome120' },
    plugins: [react(), { name: 'csp', apply: 'build', transformIndexHtml: () => [...(mode === 'site' ? [{ tag: 'link', attrs: { rel: 'manifest', href: './app.webmanifest' } }] : []), { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }] }]
  }
})
