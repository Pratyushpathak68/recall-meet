// The real encryption key, locked by Windows, in the real built app: files from before get encrypted, still open after the
// app is stopped hard, and nothing is touched when the key cannot be opened. node scripts/check-safe.mjs <empty folder>
// It starts the app five times, so it needs about 75 seconds on a busy laptop.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const data = join(resolve(process.argv[2]), 'data')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, sec) => { for (let i = 0; i < sec * 10; i++, await wait(100)) if (await f()) return true; return false }
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}
const id = String(new Date(2026, 5, 1, 11).getTime())
const dir = join(data, 'meetings', id)
const key = join(data, 'data-key.bin')
const env = { ...process.env, RECALL_DATA_DIR: data, GROQ_API_KEY: '', ELEVENLABS_API_KEY: '', RECALL_SERVER_URL: 'http://127.0.0.1:1' }
delete env.ELECTRON_RUN_AS_NODE
delete env.RECALL_TEST_KEY
let app
const start = () => (app = spawn(createRequire(import.meta.url)('electron'), ['.', '--remote-debugging-port=9376'], { env, stdio: 'ignore' }))
const stop = async () => { const p = new Promise((r) => app.once('exit', r)); app.kill('SIGKILL'); await p; await wait(500) }
const page = async () => (await fetch('http://127.0.0.1:9376/json').then((r) => r.json(), () => [])).find((x) => x.type === 'page' && x.url.endsWith('index.html'))
async function evaluate(expression) {
  const target = await page()
  if (!target) return undefined
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('no page')) })
  const { result } = await new Promise((r) => { ws.onmessage = (e) => r(JSON.parse(e.data)); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } })) })
  ws.close()
  return result.exceptionDetails ? `error: ${result.exceptionDetails.exception?.description}` : result.result.value
}
async function ask(expression) {
  // The page is there before its content: wait until the app has drawn itself.
  await until(() => evaluate(`!!window.recall && document.readyState === 'complete' && !!document.querySelector('#root')?.children.length`).then((v) => v === true, () => false), 15)
  return evaluate(expression)
}
const began = Date.now()
setTimeout(() => { check('finished in time', false, `${Date.now() - began} ms`); app?.kill(); process.exit() }, 100000)

// First start on an empty laptop, stopped hard at once.
mkdirSync(data, { recursive: true })
start()
check('a key is made at the first start', await until(() => existsSync(key), 15), existsSync(key) ? `${readFileSync(key).length} bytes` : '')
await stop()
const pcm = Buffer.alloc(32000 * 20)
for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round(6000 * Math.sin(i / 9)), i)
const h = Buffer.alloc(44)
h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'audio.wav'), Buffer.concat([h, pcm]))
writeFileSync(join(dir, 'meeting.json'), JSON.stringify({ id, title: 'Old secret plan', app: 'File', startedAt: Number(id), duration: 20, status: 'done', pending: [], chat: [], segments: [{ source: 'them', start: 1, end: 2, text: 'hidden words' }], consent: { basis: 'everyone', statement: 'Test data.', confirmedAt: Number(id), noticeCopiedAt: null } }))
const title = `window.recall.getMeeting('${id}').then((m) => m && m.title + ', ' + m.segments[0].text)`
const play = `(async () => { const a = new Audio('recall://audio/${id}'); a.muted = true; await new Promise((r, j) => { a.oncanplay = r; a.onerror = () => j(new Error('cannot play')) }); a.currentTime = 12; await new Promise((r) => (a.onseeked = r)); return a.duration + ' ' + a.currentTime })()`
start()
let got = await ask(title)
check('a meeting from before still opens', got === 'Old secret plan, hidden words', got)
check('its text is encrypted now', !readFileSync(join(dir, 'meeting.json')).includes('secret'))
check('its sound is encrypted now', await until(() => readdirSync(dir).filter((n) => n.startsWith('audio')).every((n) => readFileSync(join(dir, n)).subarray(0, 4).toString() === 'RMS1'), 20), readdirSync(dir).join(', '))
await wait(1500)
await stop()
start()
got = await ask(title)
check('it opens again after a hard stop', got === 'Old secret plan, hidden words', got)
const played = String(await ask(play))
check('the encrypted sound plays and jumps', Math.abs(parseFloat(played) - 20) < 0.3 && played.endsWith(' 12'), played)
await stop()
const good = readFileSync(key)
writeFileSync(key, Buffer.concat([good.subarray(0, 20), Buffer.alloc(good.length - 20)]))
const bad = readFileSync(key)
const text = readFileSync(join(dir, 'meeting.json'))
start()
await wait(4000)
check('with a key that cannot be opened it stops and asks, and changes nothing', !(await page()) && readFileSync(key).equals(bad) && readFileSync(join(dir, 'meeting.json')).equals(text))
await stop()
writeFileSync(key, good)
start()
check('with the right key everything is back', (await ask(title)) === 'Old secret plan, hidden words')
await stop()
process.exit()
