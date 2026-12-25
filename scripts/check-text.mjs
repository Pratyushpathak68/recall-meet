// Checks text making in the real built app with a stand-in for Groq on this computer, so no
// key and no internet are needed. It proves the app's own work, NOT how good the text is.
// Needs ffmpeg. Two parts that can run at the same time:
// node scripts/check-text.mjs files <empty folder>
// node scripts/check-text.mjs live <another empty folder>   (plays sound aloud)
// With the REAL Groq and the key from .env (uses the free quota, plays sound aloud):
// node scripts/check-text.mjs real <empty folder> <16 kHz wav file>
import { readMeeting } from './files.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const real = process.argv[2] === 'real'
const live = process.argv[2] === 'live'
const [PORT, GROQ] = real ? [9343, 9352] : live ? [9342, 9351] : [9341, 9350]
const out = resolve(process.argv[3])
const data = join(out, 'data')
mkdirSync(data, { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`)
  if (!ok) process.exitCode = 1
}
const q = (s) => s.replaceAll("'", "''")
const speech = join(out, 'speech.wav')
execFileSync('powershell', ['-NoProfile', '-Command',
  `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${q(speech)}'); $s.Speak('Guys, we have to deploy this feature by Friday, and Rahul will handle the backend work.'); $s.Dispose()`])
const video = join(out, 'Team class.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x240:r=10', '-i', speech, '-af', 'adelay=3000:all=1', '-c:v', 'libx264', '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-shortest', video])
const silent = join(out, 'silent.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x240:r=10', '-t', '1', silent])

const LINES = ['Guys, humein ye feature Friday tak deploy karna hai.', 'Aur backend ka kaam Rahul handle karega.']
const KEY = 'test-key-not-real'
let limited = false
const got = []
const server = createServer((req, res) => {
  const body = []
  req.on('data', (d) => body.push(d)).on('end', () => {
    const send = (code, json, headers = {}) => res.writeHead(code, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(json))
    if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, {})
    if (req.url.endsWith('/models')) return send(200, { data: [] })
    if (limited) return send(429, {}, { 'retry-after': '900' })
    const bytes = Buffer.concat(body)
    const at = bytes.indexOf('RIFF')
    const sec = bytes.readUInt32LE(at + 40) / 32000
    got.push({ sec: +sec.toFixed(1), model: /whisper[\w-]+/.exec(bytes.toString('latin1'))?.[0] })
    send(200, { language: 'Hindi', segments: LINES.map((text, i) => ({ text, start: i * 2 + 0.5, end: i * 2 + 2.4 })) }, { 'x-ratelimit-remaining-requests': '90' })
  })
}).listen(GROQ, '127.0.0.1')

const env = { ...process.env, RECALL_DATA_DIR: data, RECALL_GROQ_URL: `http://127.0.0.1:${GROQ}`, GROQ_API_KEY: live ? KEY : '' }
delete env.ELECTRON_RUN_AS_NODE
if (real) {
  delete env.RECALL_GROQ_URL
  delete env.GROQ_API_KEY
}
const app = spawn(createRequire(import.meta.url)('electron'), ['.', `--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
app.stdout.on('data', (d) => (log += d))
app.stderr.on('data', (d) => (log += d))

async function connect() {
  let target
  for (let i = 0; i < 60 && !target; i++, await wait(250)) {
    const list = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => [])
    target = list.find((x) => x.type === 'page' && x.url.endsWith('index.html'))
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let n = 0
  const open = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); open.get(m.id)?.(m) }
  const send = (method, params = {}) => new Promise((r) => (open.set(++n, r), ws.send(JSON.stringify({ id: n, method, params }))))
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'page error')
    return result.result.value
  }
  const click = async (text) => {
    if (!(await run(`(() => { const b = [...document.querySelectorAll('button, label')].find((x) => (x.textContent + (x.getAttribute('aria-label') ?? '')).includes(${JSON.stringify(text)}) && !x.disabled); b?.click(); return !!b })()`))) throw new Error(`No button "${text}"`)
    await wait(300)
  }
  const type = async (selector, text) => {
    await run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select() })()`)
    await send('Input.insertText', { text })
  }
  const pick = async (path) => {
    const { result } = await send('Runtime.evaluate', { expression: `document.querySelector('input[type=file]')` })
    await send('DOM.setFileInputFiles', { files: [path], objectId: result.result.objectId })
    await wait(200)
  }
  const shot = async (name) => writeFileSync(join(out, name + '.png'), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'))
  const see = async (text, sec = 10) => {
    for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(150)) if (await run(`!!document.body?.innerText.includes(${JSON.stringify(text)})`)) return true
    return false
  }
  return { run, click, type, pick, shot, see, send }
}
const saved = (i) => {
  const ids = readdirSync(join(data, 'meetings')).sort()
  return readMeeting(join(data, 'meetings', ids.at(i), 'meeting.json'))
}

try {
  const w = await connect()
  await w.send('DOM.enable')
  await w.see('I understand')
  await w.click('Ask me each time')
  await w.click('I understand')

  if (real) {
    const wav = resolve(process.argv[4])
    const lines = (i) => saved(i).segments.map((s) => `  ${s.start.toFixed(1)}-${s.end.toFixed(1)} ${s.text}`).join('\n')
    const until = async (f, sec) => { for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(200)) if (f()) return true }
    await w.click('Add a file')
    await w.pick(wav)
    await w.click('Only me')
    let t = Date.now()
    await w.click('Add file')
    check('real text for a file', await until(() => existsSync(join(data, 'meetings')) && readdirSync(join(data, 'meetings')).length && saved(-1).segments.length, 40), `${((Date.now() - t) / 1000).toFixed(1)} s\n${lines(-1)}`)
    await w.see('Heard:')
    await w.shot('6-real')
    await w.click('Record')
    await w.click('A video')
    await w.click('Start recording')
    await wait(800)
    t = Date.now()
    execFileSync('powershell', ['-NoProfile', '-Command', `(New-Object System.Media.SoundPlayer '${q(wav)}').PlaySync()`])
    await w.click('Stop')
    check('real text for a recording', await until(() => !saved(-1).textUntil && saved(-1).segments.length && !saved(-1).pending.length, 30), `${((Date.now() - t) / 1000).toFixed(1)} s after the start\n${lines(-1)}`)
  } else if (!live) {
    // A file held over the page, then dropped: no Windows file window at all.
    const drop = async (path, x = 600, y = 400) => {
      const data = { items: [], files: [path], dragOperationsMask: 1 }
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await w.send('Input.dispatchDragEvent', { type, x, y, data })
        await wait(150)
        if (type === 'dragOver') await w.shot('0-drop')
      }
    }
    await drop(silent)
    check('a dropped file opens the window with its name', await w.see(silent.split(/[\\/]/).pop()))
    await drop(video)
    check('dropping another one takes its place', (await w.see('Team class')) && !(await w.run(`document.querySelector('dialog').innerText.includes(${JSON.stringify(silent.split(/[\\/]/).pop())})`)))
    await w.shot('0-dialog')
    await w.pick(silent)
    await w.click('Only me')
    await w.click('Add file')
    check('a file without sound is refused with a reason', await w.see('This file has no sound'))
    await w.shot('1-upload')
    await w.pick(video)
    await w.click('Add file')
    check('a video is added without a key, and nothing is sent', (await w.see('Log in under Settings')) && got.length === 0)
    const m = saved(-1)
    const info = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration', '-select_streams', 'a', '-of', 'csv=p=0', video], { encoding: 'utf8' }))
    check('its length and name are right', Math.abs(m.duration - info) < 0.2 && m.title === 'Team class', `${m.duration.toFixed(2)} s, file ${info.toFixed(2)} s`)

    await w.click('Open settings')
    check('nobody is asked for a key', !(await w.run(`/key/i.test(document.querySelector('main').innerText)`)))
    // The page has no field for a key. Old copies can still have one, so it must keep working.
    const save = (key) => w.run(`window.recall.saveKey('${key}').then(() => 'saved', (e) => e.message)`)
    check('a wrong key is refused', (await save('wrong')).includes('did not accept this key'))
    await w.shot('2-settings')
    check('a good key is accepted', (await save(KEY)) === 'saved')
    await w.run(`window.recall.list().then(([m]) => window.recall.rename(m.id, m.title))`) // the page looks again
    const file = join(data, 'groq-key.bin')
    check('the key is stored encrypted', existsSync(file) && !readFileSync(file).includes(KEY))

    await w.click('Meetings')
    await w.click('Team class')
    limited = true
    await w.click('Make transcript')
    check('it waits when the limit is reached', await w.see('Text continues by itself at'))
    await w.shot('3-waiting')
    limited = false
    await w.run(`window.recall.saveSettings({ makeText: false }).then(() => window.recall.saveSettings({ makeText: true }))`)
    await wait(300)
    await w.click('Make transcript')
    check('the text appears', await w.see('Rahul handle karega'))
    const t = saved(-1).segments[0].start
    check('times skip the quiet start of the video', t > 2.5 && t < 4, `${t.toFixed(2)} s`)
    check('silence was not sent', got.length === 1 && got[0].sec < info - 2 && got[0].model === 'whisper-large-v3', JSON.stringify(got))

    await w.click('Correct the line at')
    await w.type('.lines textarea', 'Guys, humein ye feature Monday tak deploy karna hai.')
    await w.click('Save')
    check('a line can be corrected', (await w.see('Monday tak')) && saved(-1).segments[0].original === LINES[0])
    await w.run(`document.querySelector('audio').muted = true; document.querySelector('.time').click()`)
    await wait(400)
    check('a click on a time plays from there', await w.run(`(() => { const a = document.querySelector('audio'); return !a.paused && a.currentTime >= ${t} })()`))
    await w.run(`document.querySelector('audio').pause()`)
    await w.shot('4-transcript')
  } else {
    await w.click('Record')
    await w.click('A video')
    await w.click('Start recording')
    for (let i = 0; i < 40 && !(await w.run('window.recall.getLive().then((l) => l.startedAt)')); i++) await wait(100)
    await w.click('Meetings')
    await w.click('Video recording')
    const play = () => new Promise((r) => spawn('powershell', ['-NoProfile', '-Command', `(New-Object System.Media.SoundPlayer '${q(speech)}').PlaySync()`]).on('exit', r))
    for (let i = 0; i < 5 && !got.length; i++) await play()
    check('text appears while recording', (await w.see('Rahul handle karega', 8)) && !!(await w.run('window.recall.getLive().then((l) => l.recordingId)')), JSON.stringify(got))
    await w.shot('5-live')
    limited = true
    await play()
    await w.click('Stop')
    check('a failed last part is kept', (await w.see('Text continues by itself at')) && saved(-1).pending.length > 0)
  }
  check('the log and settings hold no key', !log.includes(KEY) && !readFileSync(join(data, 'settings.json'), 'utf8').includes(KEY))
} catch (e) {
  const events = existsSync(join(data, 'consent-log.jsonl')) ? readFileSync(join(data, 'consent-log.jsonl'), 'utf8') : ''
  if (events.includes('small box')) console.log('NOTE Someone pressed Stop in the small box during this check. Run it again.')
  console.log('FAIL', e.message, '\n', log.slice(-1500))
  process.exitCode = 1
} finally {
  app.kill()
  server.close()
}
process.exit()
