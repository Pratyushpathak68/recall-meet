// Checks smaller sound files and automatic removal in the real built app. No key, no sound played aloud. Needs ffmpeg.
// node scripts/check-sound.mjs <empty folder> <16 kHz mono wav with speech>
import { readMeeting, readSound } from './files.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const PORT = 9347
const out = resolve(process.argv[2])
const data = join(out, 'data')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}
const pcm = readFileSync(resolve(process.argv[3])).subarray(44)
const DAY = 86_400_000
function add(title, daysOld, minutes, more = {}) {
  const id = String(Date.now() - Math.round(daysOld * DAY))
  const dir = join(data, 'meetings', id)
  mkdirSync(dir, { recursive: true })
  const body = Buffer.concat(Array(Math.max(1, Math.round((minutes * 60 * 32000) / pcm.length))).fill(pcm))
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + body.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(body.length, 40)
  writeFileSync(join(dir, 'audio.wav'), Buffer.concat([h, body]))
  writeFileSync(join(dir, 'meeting.json'), JSON.stringify({
    id, title, app: 'Google Meet', startedAt: Number(id), duration: body.length / 32000, status: 'done', pending: [], summary: null, chat: [],
    consent: { basis: 'everyone', statement: 'Test data.', confirmedAt: Number(id), noticeCopiedAt: null },
    segments: [{ source: 'them', start: 2, end: 5, text: 'Test line' }], ...more
  }))
  return { id, wav: join(dir, 'audio.wav'), webm: join(dir, 'audio.webm'), sec: body.length / 32000, bytes: body.length }
}
const long = add('One hour', 1, 60)
const open = add('Being played', 2, 0)
const noText = add('Text missing', 3, 0, { pending: [{ start: 0, end: 20 }] })
const old = add('Old one', 45, 0)
const oldNoText = add('Old without text', 46, 0, { segments: [] })
writeFileSync(join(data, 'settings.json'), JSON.stringify({ consentAccepted: true, keepSoundDays: 30, autoMode: 'off' }))
const env = { ...process.env, RECALL_DATA_DIR: data, GROQ_API_KEY: '', RECALL_SERVER_URL: 'http://127.0.0.1:1' }
delete env.ELECTRON_RUN_AS_NODE
const app = spawn(createRequire(import.meta.url)('electron'), ['.', `--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', 'ignore', 'inherit'] })
setTimeout(() => {
  check('finished in time', false)
  app.kill()
  process.exit(1)
}, 80000)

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
  // A window hidden behind another one gives no picture, so a missing picture must not stop the check.
  const shot = async (name) => {
    await send('Page.bringToFront')
    const r = await Promise.race([send('Page.captureScreenshot'), wait(5000)])
    if (r) writeFileSync(join(out, name + '.png'), Buffer.from(r.result.data, 'base64'))
    else console.log(`NOTE no picture ${name}`)
  }
  const see = async (text, sec = 10) => {
    for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(150)) if (await run(`!!document.body?.innerText.includes(${JSON.stringify(text)})`)) return true
    return false
  }
  return { run, click, type, pick, shot, see, send }
}
const until = async (f, sec) => { for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(100)) if (f()) return true; return false }

try {
  const w = await connect()
  await w.see('Dashboard')
  await w.click('Meetings')
  await w.click('Being played')
  let t = Date.now()
  check('one hour becomes small', await until(() => existsSync(long.webm) && !existsSync(long.wav), 55), `${((Date.now() - t) / 1000).toFixed(1)} s, ${(long.bytes / 1e6).toFixed(0)} MB to ${(existsSync(long.webm) ? statSync(long.webm).size / 1e6 : 0).toFixed(1)} MB`)
  await wait(2500)
  check('an open recording is left alone', existsSync(open.wav) && !existsSync(open.webm))
  check('sound without text is kept as it is', existsSync(noText.wav))
  check('old sound is removed, its transcript stays', !existsSync(old.wav) && !existsSync(old.webm) && readMeeting(join(data, 'meetings', old.id, 'meeting.json')).segments.length === 1)
  check('old sound without text is not removed', existsSync(oldNoText.wav) || existsSync(oldNoText.webm))

  const plainCopy = join(out, 'long.webm')
  writeFileSync(plainCopy, readSound(long.webm))
  const dec = execFileSync('ffmpeg', ['-v', 'error', '-i', plainCopy, '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], { maxBuffer: 2 ** 28 })
  // Compares the last 30 seconds: a shift there would make every time in the transcript wrong.
  const big = Buffer.concat(Array(Math.round(long.bytes / pcm.length)).fill(pcm))
  const env10 = (b) => { const e = []; for (let i = b.length - 960000; i + 320 <= b.length; i += 320) { let s = 0; for (let j = 0; j < 320; j += 2) s += Math.abs(b.readInt16LE(i + j)); e.push(s) } return e }
  const a = env10(big)
  const c = env10(Buffer.concat([dec, Buffer.alloc(Math.max(0, big.length - dec.length))]).subarray(0, big.length))
  const score = (shift) => a.reduce((s, v, i) => s + v * (c[i + shift] ?? 0), 0)
  let best = 0
  for (let s = -100; s <= 100; s++) if (score(s) > score(best)) best = s
  check('times still match at the end of the hour', Math.abs(best) <= 3 && Math.abs(dec.length / 32000 - long.sec) < 0.3, `shift ${best * 10} ms, length ${(dec.length / 32000).toFixed(2)} of ${long.sec.toFixed(2)} s`)

  await w.click('Meetings')
  await w.click('One hour')
  await w.see('Test line')
  await wait(500)
  await w.run(`(() => { const a = document.querySelector('audio'); a.muted = true; a.currentTime = 3000; return a.play() })()`)
  await wait(1200)
  const p = await w.run(`(() => { const a = document.querySelector('audio'); return { at: a.currentTime, d: a.duration, e: a.error?.message ?? null, src: a.src } })()`)
  check('the small file plays from the middle', p.at > 3000 && p.at < 3003 && Math.abs(p.d - long.sec) < 1 && p.src.endsWith('webm'), JSON.stringify(p))
  await w.run(`document.querySelector('audio').pause()`)
  await w.run(`window.recall.rename(${JSON.stringify(long.id)}, 'One hour')`)
  check('the other one follows after its page is closed', await until(() => existsSync(open.webm) && !existsSync(open.wav), 10))
  await w.click('Meetings')
  await w.click('Old one')
  check('the page says why there is no sound', await w.see('The old sound was removed on'))
  await w.shot('1-removed')
  await w.click('Settings')
  await w.run(`document.querySelectorAll('fieldset')[1].scrollIntoView()`)
  await w.shot('2-settings')
} catch (e) {
  check('the check ran to the end', false, e.message)
}
app.kill()
process.exit()
