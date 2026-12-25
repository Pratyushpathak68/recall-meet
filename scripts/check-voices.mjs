// Checks speakers, the meeting page and the home page in the real built app.
// node scripts/check-voices.mjs <empty folder>                     stand-in for ElevenLabs, no key
// node scripts/check-voices.mjs <empty folder> <16 kHz two-voice wav>   the real one, with the key from .env (free hours)
import { readMeeting } from './files.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const real = process.argv[3]
const PORT = real ? 9346 : 9349
const FAKE = 9359
const out = resolve(process.argv[2])
const data = join(out, 'data')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}
const LINES = real
  ? [['O', 0, 7.5, 'Hello everyone, this is Rahul speaking. Today we have to talk about the new website.'], ['O', 8.3, 15, 'Thank you. I have checked the design.'], ['O', 15.7, 23, 'Can you send me the new design?'], ['O', 23.8, 30.3, 'Yes, I will send the new design on Thursday evening.'], ['O', 31, 36, 'Great. Then we are done for today.']]
  : [['O', 1, 7, 'Hello sabko, this is Rahul speaking. Aaj website ke baare mein baat karni hai.'], ['Y', 8, 14, 'Haan, maine naya design dekha hai, first page achha lag raha hai.'], ['O', 15, 24, 'Mujhe lagta hai photo thodi badi honi chahiye aur text kam.'],
    ['O', 25, 31, 'Budget 40 hazaar hai, usse upar nahi ja sakte.'], ['Y', 32, 40, 'Theek hai, main hosting ka price Friday tak bhej dunga.'], ['O', 41, 50, 'Client ko Hindi version bhi chahiye, ye final hai.'], ['O', 51, 56, 'Main content likh dungi, do din lagenge.'],
    ['Y', 57, 66, 'Launch 25 June ko rakhte hain, sabko theek hai?'], ['O', 67, 72, 'Haan, 25 June confirmed.'], ['O', 73, 84, 'Payment page purane phone par nahi chal raha, usko pehle theek karna padega.']]
const seconds = real ? 37 : 90
function add(title, daysAgo, more = {}) {
  const id = String(Date.now() - Math.round(daysAgo * 86_400_000) - 3_600_000)
  const dir = join(data, 'meetings', id)
  mkdirSync(dir, { recursive: true })
  let wav = real && readFileSync(resolve(real))
  if (!wav) {
    wav = Buffer.alloc(44 + 32000 * seconds)
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  }
  writeFileSync(join(dir, 'audio.wav'), wav)
  writeFileSync(join(dir, 'meeting.json'), JSON.stringify({
    id, title, app: 'Google Meet', startedAt: Number(id), duration: seconds, status: 'done', pending: [], chat: [], languages: ['hindi'],
    consent: { basis: 'everyone', statement: 'Test data.', confirmedAt: Number(id), noticeCopiedAt: null },
    segments: LINES.map(([who, start, end, text]) => ({ source: who === 'Y' ? 'you' : 'them', start, end, text })), ...more
  }))
  return id
}
const quote = { source: 'you', start: 32, end: 40, quote: 'hosting ka price Friday tak' }
const task = (id, text, owner, due) => ({ id, text, owner, due, ai: { text, owner, due }, evidence: quote, done: false, touchedAt: null, createdAt: 1, updatedAt: 1 })
const main = add('Website planning', 0, { tasks: [task('a', 'Send the hosting price', 'You', 'Friday tak'), task('b', 'Fix the payment page on old phones', null, null)] })
add('Client call', 1)
add('Weekly sync', 4)
const saved = () => readMeeting(join(data, 'meetings', main, 'meeting.json'))
writeFileSync(join(data, 'settings.json'), JSON.stringify({ consentAccepted: true, autoMode: 'off' }))

let sent = 0
const VOICE = ['rahul', 'me', 'asha', 'rahul', 'me', 'rahul', 'asha', 'me', 'rahul', 'asha']
const server = createServer((req, res) => {
  const body = []
  req.on('data', (d) => body.push(d)).on('end', () => {
    if (Buffer.concat(body).includes('name="file"')) sent++
    setTimeout(() => res.end(JSON.stringify({ words: LINES.map(([, start, end], i) => ({ type: 'word', text: 'x', start, end, speaker_id: VOICE[i] })) })), 300)
  })
})
if (!real) server.listen(FAKE, '127.0.0.1')

const env = { ...process.env, RECALL_DATA_DIR: data, GROQ_API_KEY: 'test-key-not-real', RECALL_GROQ_URL: 'http://127.0.0.1:1', RECALL_SERVER_URL: 'http://127.0.0.1:1' }
if (!real) Object.assign(env, { RECALL_ELEVENLABS_URL: `http://127.0.0.1:${FAKE}`, ELEVENLABS_API_KEY: 'test-key-not-real' })
delete env.ELECTRON_RUN_AS_NODE
const app = spawn(createRequire(import.meta.url)('electron'), ['.', `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' })
setTimeout(() => {
  check('finished in time', false)
  app.kill()
  process.exit(1)
}, 60000)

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

const names = (w) => w.run(`[...document.querySelectorAll('.who select')].map((s) => s.selectedOptions[0].textContent)`)
try {
  const w = await connect()
  await w.see('Recent meetings')
  await wait(400)
  if (!real) {
    check('home shows the first steps and the open tasks', (await w.see('First steps', 2)) && (await w.see('Send the hosting price', 2)))
    await w.shot('1-home')
  }
  await w.click('Website planning')
  await w.see('Separate the')
  await w.click('Separate the')
  await w.see('goes to ElevenLabs')
  if (!real) {
    await w.shot('2-ask-first')
    check('nothing is sent before everyone agreed', (await w.run(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Send and separate').disabled`)) && sent === 0)
  }
  await w.click('Everyone in this meeting agreed')
  await w.click('Send and separate')
  for (const end = Date.now() + 40000; Date.now() < end && !saved().voicesAt; ) await wait(200)
  await wait(500)
  const got = saved().segments.map((s) => s.speaker ?? s.source).join(' ')
  if (real) check('real voices: five turns of two people', got === 'S1 S2 S1 S2 S1', got)
  else check('each line gets its speaker, the user stays You', got === 'S1 you S2 S1 you S1 S2 you S1 S2', got)
  check('it suggests the name that was said', await w.see('Is this Rahul?', 3))
  await w.click('Yes, use it')
  await wait(400)
  check('one click names all lines of that speaker', (await names(w)).filter((n) => n === 'Rahul').length === (real ? 3 : 4))
  if (!real) {
    await w.click('Name Speaker 2')
    await w.type('.voices form input', 'Asha')
    await w.run(`document.querySelector('.voices form').requestSubmit()`)
    await wait(400)
    await w.run(`(() => { const s = document.querySelectorAll('.who select')[3]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'S2'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await wait(400)
    check('one line can be given to someone else', (await names(w)).join(' ') === 'Rahul You Asha Asha You Rahul Asha You Rahul Asha', (await names(w)).join(' '))
    await w.run(`document.querySelector('audio').muted = true; [...document.querySelectorAll('.lines .time')][5].click()`)
    await wait(900)
    check('the line being played is marked', await w.run(`document.querySelector('.lines .now')?.textContent.includes('Hindi version')`))
    const at = await w.run(`(() => { const l = document.querySelector('.lane'), b = l.getBoundingClientRect(); l.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: b.left + b.width / 2 })); return document.querySelector('audio').currentTime })()`)
    check('a click on a lane plays from there', Math.abs(at - 45) < 2, String(at))
    await w.shot('3-meeting')
    await w.run(`document.querySelector('audio').pause()`)
    await w.type('.transcript .search input', 'budget')
    check('find in transcript', await w.run(`new Promise((r) => setTimeout(() => r(document.querySelectorAll('.lines li').length === 1), 200))`))
    await w.type('.transcript .search input', ' ')
    await w.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false })
    await wait(400)
    check('a small window has no sideways scrolling', await w.run(`document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth`))
    await w.shot('4-small')
    await w.send('Emulation.clearDeviceMetricsOverride')
    await w.click('Dashboard')
    await w.type('.hero input', 'Budget?')
    await w.run(`document.querySelector('.hero form').requestSubmit()`)
    check('a question on the home page is asked at once', await w.see('Looking through your meetings', 3))
    await w.click('Settings')
    check('the second key has its own place', await w.see('ElevenLabs key', 3))
  }
} catch (e) {
  check('the check ran to the end', false, e.message)
}
app.kill()
server.close()
process.exit()
