// Installs the built app in a test folder, opens it, installs over it, and removes it again.
// node scripts/check-installer.mjs <empty folder>     (after npm run dist)
// node scripts/check-installer.mjs <empty folder> zip     unpacks the zip version and opens it
// The test copy uses its own data folder. Recordings of the owner are not touched: a silent uninstall never deletes them.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'

const out = resolve(process.argv[2])
mkdirSync(out, { recursive: true })
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const setup = resolve(`release/RecallMeet-Setup-${version}.exe`)
const dir = join(out, 'app')
const exe = join(dir, 'RecallMeet.exe')
const data = join(out, 'data')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
  return ok
}
if (existsSync(join(process.env.LOCALAPPDATA, 'Programs', 'RecallMeet'))) {
  check('no real copy is installed on this laptop (uninstall it first)', false)
  process.exit(1)
}
const install = () => {
  const t = Date.now()
  const r = spawnSync(setup, ['/S', `/D=${dir}`], { windowsVerbatimArguments: true, timeout: 120000 })
  return { ok: r.status === 0 && existsSync(exe), info: r.error ? `Windows did not start it: ${r.error.message}` : `code ${r.status}, ${((Date.now() - t) / 1000).toFixed(1)} s` }
}
const env = { ...process.env, RECALL_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const open = async () => {
  let failed = ''
  let p
  try {
    p = spawn(exe, ['--remote-debugging-port=9364'], { env, stdio: 'ignore', detached: true }).on('error', (e) => { failed = e.message })
  } catch (e) {
    return { p: {}, text: `Windows did not start it: ${e.message}` }
  }
  for (let i = 0; i < 80 && !failed; i++) {
    await wait(250)
    const pages = await fetch('http://127.0.0.1:9364/json').then((r) => r.json(), () => [])
    const page = pages.find((x) => x.type === 'page' && x.url.endsWith('index.html'))
    if (!page) continue
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((r) => (ws.onopen = r))
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'document.body.innerText', returnByValue: true } }))
    const text = await new Promise((r) => (ws.onmessage = (m) => r(JSON.parse(m.data).result?.result?.value ?? '')))
    ws.close()
    if (text) return { p, text }
  }
  return { p, text: failed }
}
const uninstaller = join(dir, 'Uninstall RecallMeet.exe')
if (process.argv[3] === 'zip') {
  mkdirSync(dir)
  const r = spawnSync('C:/Windows/System32/tar.exe', ['-xf', resolve(`release/RecallMeet-${version}.zip`), '-C', dir], { timeout: 60000 })
  check('the zip unpacks', r.status === 0 && existsSync(exe))
  const a = await open()
  check('the unpacked app opens with the welcome page', a.text.includes('Remember every meeting'), a.text.slice(0, 80))
  if (a.p.pid) spawnSync('taskkill', ['/PID', String(a.p.pid), '/T', '/F'])
  process.exit()
}
let first = install()
if (check('it installs without administrator rights', first.ok, first.info)) {
  const a = await open()
  check('the installed app opens with the welcome page', a.text.includes('Remember every meeting'), a.text.slice(0, 80))
  first = install()
  await wait(500) // so that Node hears that the old copy closed
  check('installing again closes the open copy and works', first.ok && a.p.exitCode !== null, first.info)
  const b = await open()
  check('it opens after that too', b.text.includes('RecallMeet records'), b.text.slice(0, 80))
  // _?= makes it wait; the uninstaller cannot delete itself then.
  const r = spawnSync(uninstaller, ['/S', `_?=${dir}`], { windowsVerbatimArguments: true, timeout: 60000 })
  check('uninstalling removes the app', r.status === 0 && !existsSync(exe), r.error?.message ?? `code ${r.status}`)
  check('its data folder stays', existsSync(data))
  const left = spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'RecallMeet', '/d']).status === 0
  check('it is gone from the Windows app list', !left)
  try { execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process RecallMeet -EA 0 | ? Path -eq '${exe}' | Stop-Process -Force`]) } catch {}
}
process.exit()
