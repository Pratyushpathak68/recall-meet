// Two copies of the real built app ("two laptops") with our real server and the real MongoDB, no sound, no Groq, and a stand-in for Google.
// Uses a new database with invented data, which is removed at the end. node scripts/check-account.mjs <empty folder>
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { connect as database } from '../server/connect.ts'

const out = resolve(process.argv[2])
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}
const id = String(new Date(2026, 5, 1, 11).getTime())
const one = join(out, 'one')
const two = join(out, 'two')
const dir = join(one, 'meetings', id)
mkdirSync(dir, { recursive: true })
mkdirSync(two, { recursive: true })
writeFileSync(join(dir, 'audio.wav'), Buffer.alloc(32044))
writeFileSync(join(dir, 'meeting.json'), JSON.stringify({
  id, title: 'Kickoff', app: 'Google Meet', startedAt: Number(id), duration: 30, status: 'done', pending: [], summary: null, chat: [],
  consent: { basis: 'everyone', statement: 'Test data.', confirmedAt: Number(id), noticeCopiedAt: null },
  segments: [{ source: 'them', start: 2, end: 7, text: 'Friday tak deploy karna hai.' }, { source: 'you', start: 8, end: 9, text: 'Theek hai.' }]
}))
const RECALL_DB = `recallmeet_test_${randomBytes(4).toString('hex')}`
const env = { ...process.env, GROQ_API_KEY: '', RECALL_SERVER_URL: 'http://127.0.0.1:8799', RECALL_NO_BROWSER: '1' }
let asked
createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/google/auth') {
    asked = url.searchParams
    return res.writeHead(302, { Location: `${asked.get('redirect_uri')}?state=${asked.get('state')}&code=c` }).end()
  }
  const claims = { iss: 'https://accounts.google.com', aud: 'test', nonce: asked.get('nonce'), exp: Date.now() / 1000 + 600, sub: '77', email: 'google@example.com', email_verified: true, name: 'Asha' }
  res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` }))
}).listen(8794, '127.0.0.1')
delete env.ELECTRON_RUN_AS_NODE
const server = spawn(process.execPath, ['server/main.ts'], { env: { ...process.env, PORT: '8799', RECALL_DB, GROQ_API_KEY: '', RECALL_STAND_IN: 'http://127.0.0.1:8794', RECALL_PUBLIC_URL: '', GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', RECALL_DATA_KEY: randomBytes(32).toString('hex') }, stdio: ['ignore', 'pipe', 'inherit'] })
const electron = createRequire(import.meta.url)('electron')
const apps = []
const launch = (port, data) => apps.push(spawn(electron, ['.', `--remote-debugging-port=${port}`], { env: { ...env, RECALL_DATA_DIR: data }, stdio: 'ignore' }))
async function end() {
  for (const p of [...apps, server]) p.kill()
  const c = await database(parseEnv(readFileSync('.env', 'utf8')).MONGODB_URI)
  await c.db(RECALL_DB).dropDatabase()
  await c.close()
  process.exit()
}
setTimeout(() => {
  check('finished in time', false)
  void end()
}, 75000)

async function connect(PORT) {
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
  // A window hidden behind the other one gives no picture, so a missing picture must not stop the check.
  const shot = async (file) => {
    await send('Page.bringToFront')
    const r = await Promise.race([send('Page.captureScreenshot'), wait(5000)])
    if (r) writeFileSync(join(out, file + '.png'), Buffer.from(r.result.data, 'base64'))
    else console.log(`NOTE no picture ${file}`)
  }
  const see = async (text, sec = 10) => {
    for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(150)) if (await run(`!!document.body?.innerText.includes(${JSON.stringify(text)})`)) return true
    return false
  }
  return { run, click, type, pick, shot, see, send }
}
const fill = async (w, fields) => { for (const [kind, text] of Object.entries(fields)) await w.type(`.login input${kind}`, text) }

try {
  await new Promise((ok, no) => {
    server.stdout.once('data', ok)
    server.once('exit', () => no(new Error('the server did not start')))
  })
  launch(9345, one)
  launch(9346, two)
  const [a, b] = await Promise.all([connect(9345), connect(9346)])
  for (const w of [a, b]) {
    await w.see('I understand')
    await w.click('Ask me each time')
    await w.click('I understand')
    await w.click('Settings')
    await w.see('New here')
  }
  await a.shot('1-login')
  await a.click('New here')
  await fill(a, { '[autocomplete=name]': 'Test User', '[type=email]': 'test@example.com', '[type=password]': 'a long password' })
  await a.click('Create account')
  check('an account is made and the transcript goes up', await a.see('Transcripts were saved online at', 20))
  await a.shot('2-account')

  await fill(b, { '[type=email]': 'test@example.com', '[type=password]': 'not the password' })
  await b.click('Log in')
  check('a wrong password is refused', await b.see('Email or password is wrong'))
  await fill(b, { '[type=password]': 'a long password' })
  await b.click('Log in')
  check('the second laptop logs in', await b.see('Transcripts were saved online at', 20))
  await b.click('Meetings')
  await b.click('Kickoff')
  check('it shows the same transcript', await b.see('Friday tak deploy karna hai.'))
  check('it says where the sound is', await b.see('The sound is only on the'))
  await b.shot('3-second-laptop')

  await a.click('Meetings')
  await a.click('Kickoff')
  await a.run(`document.getElementById('tab-Details').click()`)
  await a.see('Keep only on this laptop')
  await a.click('Keep only on this laptop')
  await wait(5000)
  await b.run('window.recall.syncNow()')
  await b.click('Meetings')
  check('"Keep only on this laptop" removes it from the other one', !(await b.see('Kickoff', 2)))
  check('and keeps it here', await a.see('Friday tak deploy karna hai.', 2))
  const file = readFileSync(join(one, 'login.bin'))
  check('the login is stored encrypted', !file.includes('test@example.com') && !file.includes('token'))
  await a.click('Settings')
  await a.click('Log out')
  check('logging out works', await a.see('New here'))
  await a.click('Continue with Google')
  check('Google sign-in from the laptop', await a.see('google@example.com', 15))
  await a.shot('4-google')
} catch (e) {
  check('the check ran to the end', false, e.message)
}
await end()
