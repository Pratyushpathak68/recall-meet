// Opens Edge with a local page that has a Meet title and uses the mic, and checks that
// the app notices it, records after consent, and stops when the call ends (about 2 min, mostly waiting for the 90 s of quiet).
// No sound from the mic is saved. Usage: node scripts/check-detect.mjs <empty folder>
// With "auto" after it: chooses "Record by itself" on the first screen, and nobody clicks anything after that.
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const out = resolve(process.argv[2])
const data = join(out, 'data')
mkdirSync(data, { recursive: true })
const byItself = process.argv[3] === 'auto'
if (!byItself) writeFileSync(join(data, 'settings.json'), JSON.stringify({ consentAccepted: true, autoMode: 'ask', recordMic: false }))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const server = createServer((_q, r) => r.setHeader('Content-Type', 'text/html').end(
  '<title>Meet - abc-defg-hij</title><h1>Recall Meet detection test</h1>')).listen(9340, '127.0.0.1')
const env = { ...process.env, RECALL_DATA_DIR: data, GROQ_API_KEY: '' }
delete env.ELECTRON_RUN_AS_NODE
const app = spawn(createRequire(import.meta.url)('electron'), ['.', '--remote-debugging-port=9338'], { env, stdio: 'ignore' })
const profile = join(out, 'edge')
const ps = (c) => { try { execFileSync('powershell', ['-NoProfile', '-Command', c], { stdio: 'ignore' }) } catch {} }
// Only the Edge windows that use this test's own profile folder.
const closeEdge = () => ps(`Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${profile.replaceAll("'", "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`)
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`)
  if (!ok) process.exitCode = 1
}
async function connect(match, port = 9338) {
  for (let i = 0; i < 60; i++) {
    const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])
    const t = list.find((x) => x.type === 'page' && match(x.url))
    if (t) {
      const ws = new WebSocket(t.webSocketDebuggerUrl)
      await new Promise((r) => (ws.onopen = r))
      const send = (method, params) => new Promise((r, j) => {
        setTimeout(() => j(new Error(method + ' did not answer')), 40000)
        ws.onmessage = (e) => r(JSON.parse(e.data).result)
        ws.send(JSON.stringify({ id: 1, method, params }))
      })
      return { send, run: async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })).result.value }
    }
    await wait(250)
  }
  throw new Error('no window')
}
const until = async (f, sec) => {
  const t = Date.now()
  while (Date.now() - t < sec * 1000) {
    if (await f()) return ((Date.now() - t) / 1000).toFixed(1) + ' s'
    await wait(400)
  }
  return null
}
try {
  const pill = await connect((u) => u.includes('#pill'))
  const live = () => pill.run('window.recall.getLive()')
  if (byItself) {
    await wait(1500)
    const main = await connect((u) => u.includes('index.html') && !u.includes('#pill'))
    const click = (text) => main.run(`(() => { const b = [...document.querySelectorAll('button, label')].find((x) => x.textContent.includes('${text}') && !x.disabled); b?.click(); return !!b })()`)
    await until(() => main.run(`document.body.innerText.includes('Before you record')`), 10)
    check('the first screen waits for a choice', !(await click('I understand')))
    writeFileSync(join(out, 'welcome.png'), Buffer.from((await main.send('Page.captureScreenshot')).data, 'base64'))
    await click('Record by itself')
    await wait(300)
    check('then it goes on', await click('I understand'))
    await wait(500)
    const s = await main.run(`window.recall.saveSettings({ recordMic: false })`)
    check('the choice is saved', s.autoMode === 'auto' && !!s.standingConsentAt && s.openAtLogin)
  }
  await wait(4000)
  check('nothing is offered without a call', !(await live()).suggestion)
  // Opened through Explorer, like a user would. Started directly from a packaged
  // terminal or editor, Windows books the mic to that program instead of Edge.
  const q = (v) => `'${v.replaceAll("'", "''")}'`
  const lnk = join(out, 'edge.lnk')
  ps(`$l = (New-Object -ComObject WScript.Shell).CreateShortcut(${q(lnk)}); $l.TargetPath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; $l.Arguments = ${q(`--user-data-dir="${profile}" --no-first-run --remote-debugging-port=9339 --new-window http://localhost:9340`)}; $l.Save(); explorer.exe ${q(lnk)}`)
  const call = await connect((u) => u.includes('9340'), 9339)
  await call.send('Browser.grantPermissions', { permissions: ['audioCapture'], origin: 'http://localhost:9340' })
  const mic = await call.run(`navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => (window.s = s).getAudioTracks()[0].readyState, (e) => e.name)`)
  check('the test call uses the mic', mic === 'live', mic)
  if (byItself) {
    const began = await until(async () => (await live()).startedAt, 25)
    check('it records without a click', !!began, `${(await live()).app} after ${began}`)
    if (!began) throw new Error('stopping here')
  } else {
  const seen = await until(async () => (await live()).suggestion, 25)
  check('the call is noticed', !!seen, `${(await live()).suggestion} after ${seen}`)
  if (!seen) throw new Error('stopping here')
  check('it is not recorded before consent', !(await live()).recordingId)
  await wait(400)
  writeFileSync(join(out, 'pill-ask.png'), Buffer.from((await pill.send('Page.captureScreenshot')).data, 'base64'))
  await pill.run(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Everyone agreed')).click()`)
  check('it records after consent', !!(await until(async () => (await live()).startedAt, 8)))
  }
  await wait(500)
  writeFileSync(join(out, 'pill-recording.png'), Buffer.from((await pill.send('Page.captureScreenshot')).data, 'base64'))
  await wait(3000)
  check('it keeps recording during the call', !!(await live()).recordingId)
  closeEdge()
  const ended = await until(async () => !(await live()).recordingId, 115)
  check('it stops by itself after the call', !!ended, `after ${ended}`)
} catch (e) {
  check(e.message, false)
} finally {
  closeEdge()
  app.kill()
  server.close()
  try { console.log(readFileSync(join(data, 'consent-log.jsonl'), 'utf8')) } catch {}
}
process.exit()
