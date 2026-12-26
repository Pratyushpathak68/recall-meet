// Pro in the real built app, with our real server and the real MongoDB (new database, removed at the end).
// Razorpay, ElevenLabs and RecallMeet AI are STAND-INS here: no money, no keys. node scripts/check-pro.mjs <empty folder>
import { readMeeting } from './files.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { connect as database } from '../server/connect.ts'

const out = resolve(process.argv[2])
const data = join(out, 'data')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const began = Date.now()
const until = async (f, sec) => { for (let i = 0; i < sec * 5; i++, await wait(200)) if (await f()) return true; return false }
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra} [${((Date.now() - began) / 1000).toFixed(0)} s]\n`)
  if (!ok) process.exitCode = 1
}
const seen = { speech: 0, voices: 0, recallAi: 0, links: 0, bytes: 0 }
const paid = new Set()
const standIn = createServer((q, r) => {
  const parts = []
  q.on('data', (d) => parts.push(d)).on('end', () => {
    const body = Buffer.concat(parts)
    const send = (v) => r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(v))
    const link = (n) => ({ id: `plink_${n}`, short_url: `https://rzp.io/i/${n}`, currency: 'INR' })
    if (q.url === '/payment_links') { seen.links++; seen.link = JSON.parse(body); return send({ ...link(seen.link.amount), status: 'created', amount_paid: 0 }) }
    if (q.url.startsWith('/payment_links/')) { const n = Number(q.url.split('_').at(-1)); return send({ ...link(n), status: paid.has(n) ? 'paid' : 'created', amount_paid: paid.has(n) ? n : 0 }) }
    if (q.url === '/speech-to-text') {
      seen.bytes += body.length
      const both = body.includes('diarize')
      seen[both ? 'voices' : 'speech']++
      const w = (text, start, end, speaker_id) => ({ type: 'word', text, start, end, speaker_id })
      return send({ language_code: 'hin', words: both ? [w('a', 0, 4, 'speaker_0'), w('b', 5, 9, 'speaker_1')] : [w('Budget', 0.5, 1, 'x'), { type: 'spacing', text: ' ' }, w('final', 1, 2, 'x'), { type: 'spacing', text: ' ' }, w('hai.', 2, 3, 'x'), w('Theek', 5, 6, 'x'), { type: 'spacing', text: ' ' }, w('hai.', 6, 7, 'x')] })
    }
    if (q.url === '/v1/messages') {
      seen.recallAi++
      seen.model = JSON.parse(body).model
      return send({ id: 'm', type: 'message', role: 'assistant', model: seen.model, stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: '{"items":[],"links":[],"tasks":[],"points":[]}' }] })
    }
    r.writeHead(404).end()
  })
}).listen(8798, '127.0.0.1')

const make = (n, title) => {
  const id = String(new Date(2026, 5, n, 11).getTime())
  const dir = join(data, 'meetings', id)
  mkdirSync(dir, { recursive: true })
  const pcm = Buffer.alloc(32000 * 12)
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round(6000 * Math.sin(i / 9) * Math.sin(i / 9000)), i)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  writeFileSync(join(dir, 'audio.wav'), Buffer.concat([h, pcm]))
  writeFileSync(join(dir, 'meeting.json'), JSON.stringify({ id, title, app: 'File', startedAt: Number(id), duration: 12, status: 'done', pending: [{ start: 0, end: 12 }], chat: [], segments: [], consent: { basis: 'everyone', statement: 'Test data.', confirmedAt: Number(id), noticeCopiedAt: null } }))
  return { id, saved: () => readMeeting(join(dir, 'meeting.json')) }
}
const one = make(1, 'Paid talk')
const two = make(2, 'Too much')
writeFileSync(join(data, 'settings.json'), JSON.stringify({ consentAccepted: true, autoMode: 'off' }))
const RECALL_DB = `recallmeet_test_${randomBytes(4).toString('hex')}`
const uri = parseEnv(readFileSync('.env', 'utf8')).MONGODB_URI
const serverEnv = { ...process.env, PORT: '8797', RECALL_DB, RECALL_DATA_KEY: randomBytes(32).toString('hex'), RECALL_STAND_IN: 'http://127.0.0.1:8798', ELEVENLABS_API_KEY: 'x', ANTHROPIC_API_KEY: 'x', GROQ_API_KEY: '', RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'x' }
const server = spawn(process.execPath, ['server/main.ts'], { env: serverEnv, stdio: ['ignore', 'pipe', 'inherit'] })
const env = { ...process.env, RECALL_DATA_DIR: data, GROQ_API_KEY: '', ELEVENLABS_API_KEY: '', RECALL_SERVER_URL: 'http://127.0.0.1:8797', RECALL_NO_BROWSER: '1' }
delete env.ELECTRON_RUN_AS_NODE
let app, db
async function end() {
  app?.kill()
  server.kill()
  db ??= await database(uri)
  await db.db(RECALL_DB).dropDatabase()
  await db.close()
  process.exit()
}
setTimeout(() => { check('finished in time', false); void end() }, 80000)
try {
  const live = spawnSync(process.execPath, ['server/main.ts'], { env: { ...serverEnv, PORT: '8796', RAZORPAY_KEY_ID: 'rzp_live_x' }, encoding: 'utf8', timeout: 20000 })
  check('the server refuses real-money keys', live.status === 1 && /live key/.test(live.stderr))
  await new Promise((r) => server.stdout.once('data', r))
  app = spawn(createRequire(import.meta.url)('electron'), ['.', '--remote-debugging-port=9374'], { env, stdio: 'ignore' })
  let target
  for (let i = 0; i < 60 && !target; i++, await wait(250)) target = (await fetch('http://127.0.0.1:9374/json').then((r) => r.json(), () => [])).find((x) => x.type === 'page' && x.url.endsWith('index.html'))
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
  const see = (t, sec = 10) => until(() => run(`document.body.innerText.includes(${JSON.stringify(t)})`), sec)
  const click = async (t) => {
    if (!(await until(() => run(`(() => { const b = [...document.querySelectorAll('button, label')].find((x) => x.textContent.includes(${JSON.stringify(t)}) && !x.disabled); b?.click(); return !!b })()`), 5))) throw new Error(`No button "${t}"`)
    await wait(300)
  }
  // A window hidden behind another one gives no picture, so a missing picture must not stop the check.
  const shot = async (name) => {
    await send('Page.bringToFront')
    const r = await Promise.race([send('Page.captureScreenshot'), wait(3000)])
    if (r) writeFileSync(join(out, `${name}.png`), Buffer.from(r.result.data, 'base64'))
    else console.log(`NOTE no picture ${name}`)
  }
  await see('Dashboard')
  await run(`window.recall.register('Test', 'test@example.com', 'long password 1')`)
  await click('Plans')
  check('three plans with both prices are shown', (await see('You use this now')) && (await see('₹1,299')) && (await see('₹2,499')) && (await see('Test mode: no real money')))
    await shot('1-free')
  await run(`window.recall.saveSettings({ usePro: true })`)
  check('without a payment there is no Pro', !(await run('window.recall.textReady()')).text && seen.speech === 0)
  await click('Get Pro')
  await see('Waiting for the payment')
  await run('window.recall.buyPlan("pro")')
  check('pressing twice opens the same payment page', seen.links === 1 && seen.link.amount === 129900 && !JSON.stringify(seen.link).includes('test@'))
  await run('window.recall.getPlan(true)')
  check('an unpaid page does not unlock Pro', !(await run('window.recall.getPlan()')).pro)
  await run(`window.recall.saveSettings({ usePro: false })`)
  check('what buying switches on is said before', await see('Buying switches this on'))
  paid.add(129900)
  check('the payment unlocks Pro by itself', await see('You have Pro until', 12))
  const p = await run('window.recall.getPlan()')
  check('30 days, 20 hours, 1500 requests', Math.abs(p.pro.until - Date.now() - 30 * 86400000) < 60000 && p.pro.secondsLeft === 72000 && p.pro.requestsLeft === 1500)
  check('the paid plan is switched on', await until(() => run('window.recall.textReady().then((r) => r.text)'), 5))
  await shot('2-pro')
  await run('window.recall.copyNotice()')
  const note = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8' }).stdout
  check('the consent message names the Pro services', note.includes('ElevenLabs, Claude'))
  await run(`window.recall.finishText('${one.id}')`)
  check('Pro speech makes the text', await until(() => one.saved().segments.length === 2 && !one.saved().pending.length, 20), JSON.stringify(one.saved().segments.map((s) => s.text)))
  check('Pro AI looks for decisions', await until(() => seen.recallAi >= 1, 15), `${seen.model}`)
  await until(() => run(`window.recall.getMeeting('${one.id}').then((m) => !m.decisionJob && !m.notesJob)`), 15)
  await run(`window.recall.separateVoices('${one.id}', true)`)
  check('Pro tells voices apart without a key', await until(() => !!one.saved().voicesAt, 15) && seen.voices === 1)
  const used = await run('window.recall.getPlan(true)')
  check('what was used is counted', used.pro.secondsLeft >= 71970 && used.pro.secondsLeft <= 71980 && used.pro.requestsLeft === 1500 - seen.recallAi, JSON.stringify(used.pro))
  db = await database(uri)
  await db.db(RECALL_DB).collection('payments').updateOne({ status: 'paid' }, { $set: { seconds: 72000 - 5 } })
  const before = seen.speech
  await run(`window.recall.finishText('${two.id}')`)
  await wait(3000)
  const job = await run(`window.recall.getMeeting('${two.id}').then((m) => m.job)`)
  check('the limit holds: nothing more is sent', seen.speech === before && !two.saved().segments.length && !!job, JSON.stringify(job))
  await run('window.recall.buyPlan("plus")')
  paid.add(249900)
  const plus = await run('window.recall.getPlan(true)')
  check('the bigger plan starts at once, with 50 hours and 4000 requests more', plus.pro.name === 'Pro Plus' && plus.pro.seconds === 70 * 3600 && plus.pro.secondsLeft === 50 * 3600 + 5 && plus.pro.requests === 5500, JSON.stringify(plus.pro))
  await see('You have Pro Plus')
  await shot('3-plus')
  check('a plan that does not exist is refused', await run(`window.recall.buyPlan('gold').then(() => false, (e) => e.message.includes('does not exist'))`))
  await db.db(RECALL_DB).collection('payments').updateMany({ status: 'paid' }, { $set: { until: new Date(Date.now() - 1000) } })
  await run('window.recall.getPlan(true)')
  check('after 30 days it is Free again', await see('You use this now'))
} catch (e) {
  check('the check ran to the end', false, e.message)
}
await end()
