// The real phone app in a phone-size Edge window, with our real server and MongoDB (own test database), and stand-ins for
// Groq and the notetaker service. No key, no real microphone, silent. Google is a stand-in too. Three parts that can run at the same time:
// node scripts/check-phone.mjs files|calls|look <empty folder>
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { build, preview } from 'vite'
import { connect as database } from '../server/connect.ts'

const part = process.argv[2]
const files = part === 'files'
const out = resolve(process.argv[3])
mkdirSync(out, { recursive: true })
const [PORT, WEB, API, OUTSIDE] = files ? [9371, 5198, 8798, 9372] : part === 'look' ? [9391, 5196, 8795, 9392] : [9381, 5197, 8796, 9382]
const MP3 = readFileSync('demo/website-launch-meeting.mp3')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}

// Stand-ins: Groq, and the notetaker service with one bot at a time.
const bots = new Map()
let sent = 0
const asked = []
const viaServer = []
let heardLoud = 0
const outside = createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type' }
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
  const parts = []
  req.on('data', (d) => parts.push(d)).on('end', () => {
    const body = Buffer.concat(parts)
    if (req.headers.authorization?.includes(SERVER_KEY)) viaServer.push(req.url)
    const send = (v, code = 200) => res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(v))
    if (req.url.startsWith('/google/auth')) {
      const q = new URL(req.url, 'http://x').searchParams
      asked.push(q)
      return res.writeHead(302, { Location: `${q.get('redirect_uri')}?${new URLSearchParams({ state: q.get('state'), code: `code-${asked.length}` })}` }).end()
    }
    if (req.url === '/google/token') {
      const q = asked[Number(new URLSearchParams(String(body)).get('code').slice(5)) - 1]
      const claims = { iss: 'https://accounts.google.com', aud: q.get('client_id'), nonce: q.get('nonce'), exp: Date.now() / 1000 + 600, sub: '1234567', email: 'google@example.com', email_verified: true, name: 'Asha Test' }
      return send({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` })
    }
    if (req.url === '/file.mp3') return res.writeHead(200, { 'Content-Type': 'audio/mpeg' }).end(MP3)
    if (req.url === '/bots' && req.method === 'POST') {
      const b = JSON.parse(body)
      const id = `bot_${++sent}xyz`
      bots.set(id, { ...b, id, state: b.join_at ? 'scheduled' : 'joining', recording_state: 'not_started', events: [] })
      return send({ id, state: 'joining' }, 201)
    }
    const [, id, act] = /^\/bots\/(\w+)(?:\/(\w+))?$/.exec(req.url) ?? []
    const bot = bots.get(id)
    if (bot && !act && req.method === 'GET') return send(bot)
    if (bot && !act && req.method === 'DELETE') return bots.delete(id), send({})
    if (bot && act === 'recording') return send({ url: `http://127.0.0.1:${OUTSIDE}/file.mp3` })
    if (bot && act) return (bot[act] = true), send({})
    if (req.url.endsWith('/models')) return send({ data: [] })
    if (req.url.endsWith('/audio/transcriptions')) {
      const at = body.indexOf('data', body.indexOf('WAVEfmt'))
      let sum = 0
      for (let i = at + 8; i + 1 < Math.min(body.length, at + 300_000); i += 2) sum += Math.abs(body.readInt16LE(i))
      if (sum > 1e6) heardLoud++
      return send({ language: 'hindi', duration: 9, segments: [{ start: 0.5, end: 3, text: 'Website 14 March ko launch karenge, final.', no_speech_prob: 0, avg_logprob: -0.1, compression_ratio: 1 }] })
    }
    const system = JSON.parse(body).messages[0].content
    const reply = system.startsWith('You take notes') ? { points: [{ line: 1, text: 'Website launch on 14 March', main: true }], tasks: [] }
      : system.startsWith('You answer questions') ? { found: true, answer: 'Website 14 March ko launch hogi [M1L1].', quotes: [{ line: 'M1L1', quote: '14 March ko launch' }] } : { decisions: [], items: [] }
    send({ choices: [{ message: { content: JSON.stringify(reply) } }] })
  })
}).listen(OUTSIDE, '127.0.0.1')

const SERVER_KEY = 'gsk_server_only_not_real'
const RECALL_DB = `recallmeet_test_${randomBytes(4).toString('hex')}`
const server = spawn(process.execPath, ['server/main.ts'], {
  env: { ...process.env, PORT: String(API), RECALL_DB, RECALL_DATA_KEY: randomBytes(32).toString('hex'), RECALL_STAND_IN: `http://127.0.0.1:${OUTSIDE}`, ATTENDEE_API_KEY: 'test', BOT_FREE_HOURS: '1', GROQ_API_KEY: SERVER_KEY, RECALL_ORIGINS: `http://localhost:${WEB}`, RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', RECALL_PUBLIC_URL: '' },
  stdio: ['ignore', 'pipe', 'inherit']
})
process.env.VITE_RECALL_SERVER = `http://127.0.0.1:${API}`
process.env.VITE_RECALL_GROQ_URL = `http://127.0.0.1:${OUTSIDE}`
const config = { configFile: 'phone.vite.config.ts', logLevel: 'error', build: { outDir: join(out, 'web'), emptyOutDir: true } }
await build(config)
for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${API}/api/health`).catch(() => null))?.ok; i++) await wait(200)
const web = await preview({ ...config, preview: { port: WEB, strictPort: true, host: 'localhost' } })

// The microphone hears the demo meeting from a file.
const wav = join(out, 'mic.wav')
writeFileSync(wav, await tone())
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const profile = join(out, 'edge')
const edge = () => spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' })
let browser = edge()

/** 6 seconds of sound and 5 of silence, again and again. */
async function tone() {
  const b = Buffer.alloc(44 + 16000 * 2 * 11)
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(b.length - 44, 40)
  for (let i = 0; i < 16000 * 6; i++) b.writeInt16LE(Math.round(Math.sin(i / 9) * 9000 * (0.6 + 0.4 * Math.sin(i / 2000))), 44 + i * 2)
  return b
}

async function connect() {
  let target
  for (let i = 0; i < 60 && !target; i++, await wait(200)) target = (await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => [])).find((x) => x.type === 'page')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let n = 0
  const open = new Map()
  const errors = []
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    open.get(m.id)?.(m)
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200))
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text.slice(0, 200))
  }
  const send = (method, params = {}) => new Promise((r) => (open.set(++n, r), ws.send(JSON.stringify({ id: n, method, params }))))
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true })
  await send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'page error')
    return result.result.value
  }
  const see = async (text, sec = 12) => {
    for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(100)) if (await run(`!!document.body?.innerText.includes(${JSON.stringify(text)})`)) return true
    return false
  }
  const click = async (text, inside = 'body') => {
    for (let i = 0; i < 30; i++, await wait(100)) if (await run(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(inside)} + ' :is(button, label, summary)')]; const t = (x) => (x.textContent + ' ' + (x.getAttribute('aria-label') ?? '')).trim(); const b = all.find((x) => !x.disabled && t(x) === ${JSON.stringify(text)}) ?? all.find((x) => !x.disabled && t(x).includes(${JSON.stringify(text)})); b?.click(); return !!b })()`)) return wait(200)
    throw new Error(`No button "${text}"`)
  }
  const type = async (selector, text) => {
    await run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select() })()`)
    await send('Input.insertText', { text })
    await wait(80)
  }
  const shot = async (name) => writeFileSync(join(out, name + '.png'), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'))
  /** Wider than the screen, or a button too small for a finger. */
  const wide = () => run(`(() => { const w = innerWidth; const bad = [...document.querySelectorAll('main *, header *, dialog[open] *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > w + 1 && !e.closest('.tabs, thead') }).map((e) => e.tagName + '.' + e.className); return [document.documentElement.scrollWidth > w && 'page', ...bad].filter(Boolean).slice(0, 4).join(' ') })()`)
  const small = () => run(`[...document.querySelectorAll('header .btn, nav button, .btn, dialog[open] .btn')].filter((e) => innerWidth < 600 && e.offsetParent && e.getBoundingClientRect().height < 39.5).map((e) => e.textContent).slice(0, 4).join(' ')`)
  const pick = async (path) => {
    const { result } = await send('Runtime.evaluate', { expression: `document.querySelector('input[type=file]')` })
    await send('DOM.setFileInputFiles', { files: [path], objectId: result.result.objectId })
    await wait(200)
  }
  const go = async (url) => { await send('Page.navigate', { url }); await wait(400) }
  return { run, see, click, type, shot, wide, small, pick, go, errors, send }
}

const stopTree = (p) => spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f'], { stdio: 'ignore' })
async function end() {
  stopTree(browser)
  server.kill()
  outside.close()
  web.httpServer.close()
  const c = await database(parseEnv(readFileSync('.env', 'utf8')).MONGODB_URI)
  await c.db(RECALL_DB).dropDatabase()
  await c.close()
  process.exit()
}
setTimeout(() => {
  check('finished in time', false)
  void end()
}, 100_000)

const home = `http://localhost:${WEB}/`
const layout = {}
let w
try {
  w = await connect()
  const looks = async (name) => {
    layout[name] = [await w.wide(), await w.small()].filter(Boolean).join(' | small: ')
    await w.shot(name)
  }
  await w.go(home)
  check('first start on a phone', await w.see('Remember every meeting'))
  await (files ? partFiles : part === 'look' ? partLook : partCalls)(looks)
  const bad = Object.entries(layout).filter(([, v]) => v)
  check('everything fits, buttons are big enough', !bad.length, JSON.stringify(bad))
  const real = w.errors.filter((e) => !/409|402|403/.test(e))
  check('no errors in the app', !real.length, real.slice(0, 4).join(' / '))
} catch (e) {
  await w?.shot('problem').catch(() => {})
  check('ran to the end', false, e.message)
}
await end()

async function partFiles(looks) {
  await looks('1-welcome')
  await w.click('I understand')
  await w.see('First steps')
  await looks('2-home')

  // The user's own key, only encrypted on the phone.
  await w.click('More')
  await looks('3-more')
  await w.click('Settings', '.more')
  await w.see('Turn speech into text')
  await looks('4-settings')
  check('nobody is asked for a key', !(await w.run(`/key/i.test(document.querySelector('main').innerText)`)))
  check('key is saved', (await w.run(`window.recall.saveKey('gsk_test_not_real').then(() => 'saved', (e) => e.message)`)) === 'saved')
  check('laptop-only settings are hidden', !(await w.run(`/Start with the laptop|Record by itself|backup|Windows/i.test(document.body.innerText)`)))

  // A file from the phone, played and turned into text.
  await w.click('File', 'header')
  await w.pick(resolve('demo/website-launch-meeting.mp3'))
  await w.click('People from a meeting')
  await looks('5-file')
  await w.click('Add file')
  check('a file becomes text', await w.see('Website 14 March ko launch karenge', 25))
  await looks('6-meeting')
  await wait(500)
  const played = await w.run(`(async () => { const a = document.querySelector('audio'); for (let i = 0; i < 40 && !a.src; i++) await new Promise((r) => setTimeout(r, 100)); a.muted = true; await a.play(); await new Promise((r) => setTimeout(r, 900)); a.pause(); return [a.currentTime, a.duration] })()`)
  check('the sound plays on the phone', played[0] > 0.3 && played[1] > 50, played.join(' '))
  await w.type('[role=tabpanel] input', 'Launch kab hai?')
  await w.click('Ask', '[role=tabpanel]')
  check('a question gets an answer with its line', await w.see('Website 14 March ko launch hogi'))
  await looks('7-ask')

  // A class through the microphone.
  await w.click('Record', 'header')
  await looks('8-consent')
  check('recording needs agreement', await w.run(`[...document.querySelectorAll('dialog .btn')].at(-1).disabled`))
  await w.click('I told everyone', 'dialog')
  heardLoud = 0
  await w.click('Start recording', 'dialog')
  check('it shows that it records', await w.see('Recording', 8))
  await wait(12500)
  await looks('9-recording')
  await w.click('Stop', 'header')
  await w.click('Meetings', 'nav')
  check('the class is saved', await w.see('Class or meeting'))
  await looks('10-meetings')
  const rows = await w.run(`window.recall.list()`)
  const cls = rows.find((r) => r.app === 'Phone')
  check('the microphone was heard', cls.duration > 11 && cls.duration < 17 && heardLoud > 0, `${cls.duration.toFixed(1)} s`)

  // Stopped hard, as Android does.
  await wait(1500)
  await w.run(`(window.recall.start('solo'), new Promise((r) => setTimeout(r, 6500)))`)
  stopTree(browser)
  await wait(600)
  browser = edge()
  w = await connect()
  await w.go(home)
  check('meetings are there after a restart', await w.see('Good') && await w.see('website-launch-meeting'))
  const after = await w.run(`window.recall.list()`)
  const cut = after.find((r) => r.title === 'Voice note')
  check('a recording that was cut off is kept', cut?.status === 'done' && cut.duration > 3, `${cut?.duration.toFixed(1)} s`)
  const raw = await w.run(`(async () => { const db = await new Promise((r) => { const q = indexedDB.open('recall'); q.onsuccess = () => r(q.result) }); const all = await new Promise((r) => { const q = db.transaction('parts').objectStore('parts').getAll(); q.onsuccess = () => r(q.result) }); const text = all.map((p) => new TextDecoder('latin1').decode(p)).join(''); return [text.includes('gsk_test'), text.includes('14 March'), text.includes('consentAccepted'), all.length] })()`)
  check('key and text are encrypted on the phone', !raw[0] && !raw[1] && raw[2], `${raw[3]} parts`)
  let small = []
  for (let i = 0; i < 80 && !small.length; i++, await wait(250)) small = (await w.run(`window.recall.list()`)).filter((r) => r.soundFile === 'webm')
  check('finished sound is made smaller', small.length > 0, small.map((r) => `${Math.round(r.audioBytes / 1000)} KB for ${Math.round(r.duration)} s`).join(', '))

}

async function partCalls(looks) {
  await w.click('I understand')
  await w.see('First steps')
  check('the first step is only a login', await w.see('Log in'))
  // Account.
  await w.click('More')
  await w.click('Settings', '.more')
  await w.click('New here')
  await w.type('[autocomplete=name]', 'Asha')
  await w.type('[type=email]', 'phone@example.com')
  await w.type('[autocomplete=new-password]', 'long password 1')
  await w.click('Create account')
  check('login from the phone', await w.see('phone@example.com', 15) && await w.see('Transcripts were saved online', 20))
  await w.click('More')
  await w.click('Plans', '.more')
  check('no prices and no payment in the phone app', await w.see('free version') && !(await w.run(`/₹|Razorpay|Get Pro/.test(document.body.innerText)`)))
  check('text is ready without a key', (await w.run(`window.recall.textReady()`)).text && (await w.run(`window.recall.keyFrom('groq')`)) === 'none' && await w.see('60 of 60 minutes'))
  await looks('11-plans')

  // The notetaker.
  await w.click('Link', 'header')
  await w.see('Send a notetaker')
  await w.type('dialog textarea', 'Join us: https://meet.google.com/abc-defg-hij')
  await w.type('dialog input:not([type=checkbox])', 'Riya')
  await looks('12-link')
  check('the notetaker needs agreement', await w.run(`[...document.querySelectorAll('dialog .btn')].at(-1).disabled`))
  await w.click('I told everyone', 'dialog')
  await w.click('Send now', 'dialog')
  await w.click('Home', 'nav')
  check('it waits to be let in', await w.see('Waiting to be let in'))
  const one = [...bots.values()].at(-1)
  check('its name says Notetaker, and it brings only sound', one.bot_name === 'Riya Notetaker' && one.recording_settings.format === 'mp3' && one.transcription_settings.enabled === false && /record/.test(one.bot_chat_message.message))
  await looks('13-waiting')
  const again = await w.run(`window.recall.phone.sendBot({ link: 'https://meet.google.com/abc-defg-hij', name: 'x', title: '', agreed: true, at: null }).then(() => 'sent', (e) => e.message)`)
  check('never two for one meeting', /already/.test(again), again)
  const t = (m) => new Date(Date.now() - m * 60000).toISOString()
  Object.assign(one, { state: 'ended', recording_state: 'complete', events: [{ type: 'recording_permission_granted', created_at: t(31) }, { type: 'meeting_ended', created_at: t(1) }] })
  await w.run(`window.dispatchEvent(new Event('recall-bot-sent'))`)
  check('a shared link gives a transcript on the phone', await w.see('Google Meet meeting', 25) && await (async () => {
    for (let i = 0; i < 60; i++, await wait(250)) {
      const m = (await w.run(`window.recall.list()`)).find((r) => r.app === 'Google Meet')
      if (m && m.status === 'done' && !m.pending.length && (await w.run(`window.recall.getMeeting('${m.id}')`)).segments.length) return true
    }
  })())
  for (let i = 0; i < 40 && !one.delete_data; i++) await wait(100)
  check('its recording is deleted at the service after that', one.delete_data === true)
  check('text and AI came through our server, and were counted', await (async () => {
    let f
    for (let i = 0; i < 60; i++, await wait(250)) {
      f = (await w.run(`window.recall.getPlan(true)`)).free
      if (f.secondsLeft < 3600 && f.requestsLeft < 30) break
    }
    return f.secondsLeft < 3600 && f.requestsLeft < 30 && viaServer.some((u) => u.endsWith('/transcriptions')) && viaServer.some((u) => u.endsWith('/completions'))
  })())
  check('half an hour was counted', Math.round((await w.run('window.recall.phone.bots()')).secondsLeft / 60) === 30)

  await w.run(`window.recall.phone.sendBot({ link: 'https://us02web.zoom.us/j/81234567890', name: 'Riya', title: 'Client call', agreed: true, at: null }).then(() => window.dispatchEvent(new Event('recall-bot-sent')))`)
  Object.assign([...bots.values()].at(-1), { state: 'fatal_error', events: [{ type: 'could_not_join_meeting', sub_type: 'request_to_join_denied', created_at: t(0) }] })
  await w.run(`window.dispatchEvent(new Event('recall-bot-sent'))`)
  check('a refusal is told and costs nothing', await w.see('The host did not let the notetaker in.') && Math.round((await w.run('window.recall.phone.bots()')).secondsLeft / 60) === 30)
  await looks('14-refused')
}

/** Google sign-in, and the look on small and wide screens. */
async function partLook(looks) {
  const size = (width, height, mobile = false) => w.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
  const both = async (name) => {
    await looks(`${name}-375`)
    await size(1920, 940)
    await wait(300)
    await w.shot(`${name}-1920`)
    layout[`${name}-1920`] = await w.wide()
    await size(375, 812, true)
    await wait(300)
  }
  await both('1-welcome')
  await w.click('I understand')
  await w.see('First steps')
  await both('2-home')
  await w.click('More')
  await w.click('Settings', '.more')
  await both('3-login')
  await w.click('Continue with Google')
  const back = await w.see('First steps', 20) || await w.see('Good', 5)
  let me
  for (let i = 0; i < 60 && !me; i++, await wait(200)) me = (await w.run('window.recall.getAccount()')).user
  check('Google sign-in from the page', back && me?.email === 'google@example.com' && me.google === true && !(await w.run('location.search')), JSON.stringify(me))
  check('it asks Google for little', asked[0].get('scope') === 'openid email profile' && asked[0].get('redirect_uri') === `http://localhost:${API}/api/google/done`)
  await w.click('File', 'header')
  await w.pick(resolve('demo/website-launch-meeting.mp3'))
  await w.click('People from a meeting')
  await both('4-file')
  await w.click('Add file')
  check('a file becomes text without a key', await w.see('Website 14 March ko launch karenge', 25))
  await wait(1500)
  await both('5-meeting')
  await w.click('Home', 'nav')
  await wait(500)
  await both('6-dashboard')
  await size(1280, 720)
  await wait(300)
  await looks('6-dashboard-1280')
  await size(375, 812, true)
  await wait(300)
  await w.click('Meetings', 'nav')
  await both('7-meetings')
  await w.click('More')
  await w.click('Plans', '.more')
  await w.see('minutes')
  await both('8-plans')
  await w.click('More')
  await w.click('Settings', '.more')
  await both('9-settings')
  const gone = (email) => w.run(`window.recall.deleteAccount(${JSON.stringify(email)}).then(() => 'gone', (e) => e.message)`)
  const no = await gone('someone@example.com')
  check('an account with Google is deleted with its email', /not the email/.test(no) && (await gone('google@example.com')) === 'gone', no)
}
