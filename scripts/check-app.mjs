// Opens the real built app with its own empty data folder, plays a spoken sentence
// through the speakers and checks that it was recorded. Run "npm run build" first.
// Usage: node scripts/check-app.mjs <empty folder for data and screenshots>
import { readMeeting, readSound } from './files.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const out = resolve(process.argv[2])
const data = join(out, 'data')
mkdirSync(data, { recursive: true })
const PORT = 9337
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`)
  if (!ok) process.exitCode = 1
}

const speech = join(out, 'speech.wav')
execFileSync('powershell', ['-NoProfile', '-Command',
  `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${speech.replaceAll("'", "''")}'); $s.Speak('Guys, we have to deploy this feature by Friday, and Rahul will handle the backend work.'); $s.Dispose()`])

const env = { ...process.env, RECALL_DATA_DIR: data, GROQ_API_KEY: '' }
delete env.ELECTRON_RUN_AS_NODE
const app = spawn(createRequire(import.meta.url)('electron'), ['.', `--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
app.stdout.on('data', (d) => (log += d))
app.stderr.on('data', (d) => (log += d))

async function page(match) {
  for (let i = 0; i < 60; i++) {
    const list = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => [])
    const t = list.find((x) => x.type === 'page' && match(x.url))
    if (t) return connect(t.webSocketDebuggerUrl)
    await wait(250)
  }
  throw new Error('App window did not open\n' + log)
}
async function connect(url) {
  const ws = new WebSocket(url)
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
  let n = 0
  const open = new Map()
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    open.get(m.id)?.(m)
  }
  const send = (method, params = {}) => new Promise((r) => (open.set(++n, r), ws.send(JSON.stringify({ id: n, method, params }))))
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'page error')
    return result.result.value
  }
  const shot = async (name) => writeFileSync(join(out, name + '.png'), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'))
  const click = async (text) => {
    const ok = await run(`(() => { const b = [...document.querySelectorAll('button, label')].find((x) => x.textContent.includes(${JSON.stringify(text)}) && !x.disabled); b?.click(); return !!b })()`)
    if (!ok) throw new Error(`No button "${text}"`)
    await wait(350)
  }
  return { run, shot, click, send }
}

const readLog = () => { try { return readFileSync(join(data, 'consent-log.jsonl'), 'utf8') } catch { return '' } }
const level = (pcm) => Math.sqrt(pcm.reduce((s, v) => s + v * v, 0) / (pcm.length || 1)) / 32768
const samples = (file) => {
  const b = readSound(file)
  return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
}

try {
  const main = await page((u) => !u.includes('#pill'))
  const pill = await page((u) => u.includes('#pill'))
  await wait(800)
  await main.shot('1-welcome')
  await main.click('Ask me each time')
  await main.click('I understand')
  await main.shot('2-empty')

  const refused = await main.run(`window.recall.start(undefined).then(() => 'started', () => 'refused')`)
  check('recording without consent is refused', refused === 'refused')

  await main.click('Record')
  await main.shot('3-consent')
  check('start stays locked until everyone agreed', await main.run(`[...document.querySelectorAll('dialog button')].at(-1).disabled`))
  await main.click('A video')
  const clicked = Date.now()
  await main.click('Start recording')
  for (let i = 0; i < 40 && !(await main.run('window.recall.getLive().then((l) => l.startedAt)')); i++) await wait(100)
  console.log('started after', Date.now() - clicked, 'ms')
  await pill.shot('4-pill')
  execFileSync('powershell', ['-NoProfile', '-Command', `(New-Object System.Media.SoundPlayer '${speech.replaceAll("'", "''")}').PlaySync()`])
  await wait(1000)
  await main.shot('5-recording')
  check('still recording after the sound ended', !!(await main.run('window.recall.getLive().then((l) => l.recordingId)')))
  await pill.click('Stop')
  await wait(1200)

  const id = readdirSync(join(data, 'meetings'))[0]
  const saved = readMeeting(join(data, 'meetings', id, 'meeting.json'))
  const pcm = samples(join(data, 'meetings', id, 'audio.wav'))
  check('recording is saved with consent', saved.status === 'done' && saved.consent.basis === 'solo', `${saved.duration.toFixed(1)} s`)
  check('laptop sound was recorded', level(pcm) > 0.003, `level ${level(pcm).toFixed(4)}`)
  check('speech was noticed', saved.pending.length > 0)

  await main.click('Video recording')
  await wait(500)
  const playback = await main.run(`(async () => { const a = document.querySelector('audio'); a.muted = true; await new Promise((r, j) => { a.oncanplay = r; a.onerror = () => j(new Error('cannot play')); a.load() }); a.currentTime = 3; await new Promise((r) => (a.onseeked = r)); return [a.duration, a.currentTime] })()`)
  check('it plays back and can seek', Math.abs(playback[0] - saved.duration) < 0.2 && playback[1] === 3, JSON.stringify(playback))
  await main.shot('6-meeting')
  await main.click('Dashboard')
  await main.shot('7-dashboard')
  await main.click('Settings')
  await main.shot('8-settings')

  await main.click('Dashboard')
  await main.click('Record')
  await main.click('A video')
  await main.click('Start recording')
  await wait(1000)
  await main.run(`window.recall.withdraw()`)
  await wait(500)
  check('an objection deletes the recording', readdirSync(join(data, 'meetings')).length === 1)
  const events = readFileSync(join(data, 'consent-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).event)
  check('consent log', events.join() === 'confirmed,started,stopped,confirmed,started,stopped,withdrawn', events.join())
} catch (e) {
  console.log('FAIL', e.message, '\n', log.slice(-1500), readLog())
  process.exitCode = 1
} finally {
  app.kill()
}
process.exit()
