// The website in two parts that can run at the same time.
// plans: when the free days end the plans open by themselves, and a payment leads to the download page.
// mail: after a meeting its tasks open by themselves, and become reminders, work for others and a daily plan.
// Our real server and MongoDB (new database, removed at the end). Razorpay, Groq and Gmail are STAND-INS: no money, no keys, no real email.
// node scripts/check-site.mjs <empty folder> plans|mail
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { createServer as website } from 'vite'
import { connect as database } from '../server/connect.ts'

const out = resolve(process.argv[2])
mkdirSync(out, { recursive: true })
const forMail = process.argv[3] === 'mail'
const [API, OUTSIDE, WEB, PORT] = forMail ? [8783, 8782, 5184, 9354] : [8793, 8792, 5194, 9364]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  console.log(ok ? 'PASS' : 'FAIL', name, extra)
  if (!ok) process.exitCode = 1
}
let paid = false
let links = 0
let look
const letters = []
const outside = createServer(async (q, r) => {
  const parts = []
  for await (const p of q) parts.push(p)
  const body = String(Buffer.concat(parts))
  const send = (v) => r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(v))
  if (q.url === '/mail') return letters.push(JSON.parse(body)), send({})
  if (q.url === '/audio/transcriptions') return send({ language: 'hindi', segments: [{ start: 0.5, end: 3, text: 'Budget final hai. Riya Friday tak report bhejegi.', no_speech_prob: 0, avg_logprob: -0.1, compression_ratio: 1 }, { start: 3, end: 6, text: 'Main website ka design kal tak kar dunga.', no_speech_prob: 0, avg_logprob: -0.1, compression_ratio: 1 }] })
  if (q.url === '/chat/completions') {
    const notes = JSON.parse(body).messages[0].content.startsWith('You take notes')
    const reply = notes ? { points: [], tasks: [{ text: 'Report bhejegi', line: 1, quote: 'Riya Friday tak report bhejegi', owner: 'Riya', ownerLine: 1, due: 'Friday tak', dueLine: 1 }, { text: 'Website ka design', line: 2, quote: 'website ka design kal tak kar dunga', owner: null, ownerLine: null, due: 'kal tak', dueLine: 2 }] } : { decisions: [], items: [], links: [] }
    return send({ choices: [{ message: { content: JSON.stringify(reply) } }] })
  }
  if (q.url === '/payment_links') return links++, send({ id: 'plink_1', short_url: 'https://rzp.io/i/1', status: 'created' })
  if (q.url === '/payment_links/plink_1') return send({ id: 'plink_1', currency: 'INR', status: paid ? 'paid' : 'created', amount_paid: paid ? 129900 : 0 })
  r.writeHead(404).end()
}).listen(OUTSIDE, '127.0.0.1')

const RECALL_DB = `recallmeet_test_${randomBytes(4).toString('hex')}`
const uri = parseEnv(readFileSync('.env', 'utf8')).MONGODB_URI
const server = spawn(process.execPath, ['server/main.ts'], {
  env: { ...process.env, PORT: API, RECALL_DB, RECALL_DATA_KEY: randomBytes(32).toString('hex'), RECALL_STAND_IN: `http://127.0.0.1:${OUTSIDE}`, RECALL_ORIGINS: `http://localhost:${WEB}`, GROQ_API_KEY: 'x', ELEVENLABS_API_KEY: 'x', ANTHROPIC_API_KEY: '', RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'x', OWNER_EMAILS: 'nobody@example.com' },
  stdio: ['ignore', 'pipe', 'inherit']
})
process.env.VITE_RECALL_SERVER = `http://127.0.0.1:${API}`
const web = await website({ configFile: 'phone.vite.config.ts', mode: 'site', server: { port: WEB, strictPort: true }, logLevel: 'error' })
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(out, 'edge')}`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' })
let db
async function end() {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/t', '/f'], { stdio: 'ignore' })
  server.kill()
  outside.close()
  db ??= await database(uri)
  await db.db(RECALL_DB).dropDatabase()
  await db.close()
  process.exit()
}
setTimeout(() => { check('finished in time', false); void end() }, 90_000)
try {
  await Promise.all([web.listen(), new Promise((r) => server.stdout.once('data', r)), database(uri).then((c) => (db = c))])
  let target
  for (let i = 0; i < 60 && !target; i++, await wait(200)) target = (await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => [])).find((x) => x.type === 'page')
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
  const see = async (t, sec = 12) => { for (let i = 0; i < sec * 5; i++, await wait(200)) if (await run(`!!document.body?.innerText.includes(${JSON.stringify(t)})`)) return true; return false }
  const click = async (t) => { if (!(await run(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(t)} && !x.disabled); b?.click(); return !!b })()`))) throw new Error(`No button "${t}"`); await wait(300) }
  const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'))
  look = async () => { console.log(await run('window.recall.list().then((l) => l.length ? window.recall.getMeeting(l[0].id) : null).then((m) => m && JSON.stringify([m.status, m.pending, m.job, m.decisionJob, m.notesJob, m.notesState, m.consent.basis, m.tasks]))')); await shot('0-failed'); console.log(await run('innerWidth + document.body.innerText.slice(0, 500)')) }
  const page = () => run(`document.querySelector('h1')?.textContent`)
  const load = async () => { await send('Page.navigate', { url: `http://localhost:${WEB}/` }); await wait(1000) }
  const users = () => db.db(RECALL_DB).collection('users')

  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
  const set = async (label, value) => {
    await run(`(() => { const e = [...document.querySelectorAll('dialog label')].find((l) => l.textContent.startsWith(${JSON.stringify(label)})).querySelector('input, textarea'); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await wait(120)
  }
  const press = async (t, inside = 'dialog') => { if (!(await run(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(inside)} + ' button')].find((x) => x.textContent.trim() === ${JSON.stringify(t)} && !x.disabled); b?.click(); return !!b })()`))) throw new Error(`No button "${t}"`); await wait(300) }
  const letter = async (n) => { for (let i = 0; i < 60 && letters.length < n; i++) await wait(200); return letters[n - 1] }
  async function mails() {
    await click('Dashboard')
    await shot('1-dashboard-empty')
    await click('Add a file')
    const { result } = await send('Runtime.evaluate', { expression: `document.querySelector('input[type=file]')` })
    await send('DOM.setFileInputFiles', { files: [resolve('demo/website-launch-meeting.mp3')], objectId: result.result.objectId })
    await run(`document.querySelector('dialog input[type=radio]').click()`)
    await wait(200)
    await press('Add file')
    check('after a meeting its tasks open by themselves', await see('2 tasks from', 40))
    await shot('2-after')
    await run(`[...document.querySelectorAll('dialog .decision')].find((x) => x.textContent.includes('Riya')).querySelectorAll('button')[1].click()`)
    check('first the own address is proved', await see('we send a code to'))
    await press('Send the code')
    const code = /\d{6}/.exec((await letter(1)).text)[0]
    await set('Code', code)
    await press('Confirm')
    check('who and when are filled in from the meeting', await see('Understood from the meeting') && await run(`[...document.querySelectorAll('dialog input')].some((e) => e.value === 'Riya') && new Date(document.querySelector('dialog input[type=datetime-local]').value).getDay() === 5`))
    await shot('3-form')
    await press('Check the email')
    check('a missing address is noticed', await see('This email address does not look right'))
    await set('Email', 'riya@example.org')
    await press('Check the email')
    check('the email is shown before anything is sent', await see('Test gave you work') && await see('Now, as soon as you confirm') && letters.length === 1)
    await shot('4-check')
    await press('Confirm and send')
    const work = await letter(2)
    check('the work arrives', await see('It is set') && work?.to.email === 'riya@example.org' && /report/i.test(work.text) && work.replyTo.email === 'test@example.com')
    await press('Done')
    check('back to the other tasks', await see('2 tasks from'))
    await press('Make a daily plan')
    await see('First email')
    await set('Name', 'Riya')
    await set('Email', 'riya@example.org')
    await press('Check the email')
    check('a plan says every day', await see('Every day at') && await see('Your plan for today'))
    await press('Confirm')
    await see('The plan is on')
    await press('Done')
    await press('Close')
    await click('Reminders')
    check('both are in the list', await see('Daily plan for Riya') && await see('Given to Riya'))
    await shot('5-reminders')
    await click('Tasks')
    await run(`document.querySelector('.task input[type=checkbox]').click()`)
    await wait(1500)
    await click('Remind me')
    await see('Remind at')
    await press('Check the email')
    check('a reminder for me goes to my own address', await see('test@example.com'))
    await press('Confirm')
    await see('You get an email')
    await press('Done')
    await click('Dashboard')
    check('the dashboard shows the next one', await see('9:00 am'))
    await wait(700)
    await shot('6-dashboard')
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true })
    await wait(500)
    await shot('7-phone')
    check('nothing is wider than a phone', await run('document.documentElement.scrollWidth <= innerWidth'))
    check('nothing else was sent', letters.length === 2)
  }

  await load()
  await see('Before you record', 25)
  await run(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('I understand')).click()`)
  await see('First steps')
  await run(`window.recall.register('Test', 'test@example.com', 'long password 1').then(() => 1)`)
  await wait(1500)
  if (forMail) {
    await mails()
    await end()
  }
  check('in the free days nothing opens by itself', (await page()) !== 'Plans')
  await click('Plans')
  check('the end of the free days is shown', await see('Free until'))
  await shot('1-free')

  await click('Dashboard')
  const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  const user = await users().findOne()
  await db.db(RECALL_DB).collection('freedays').insertOne({ _id: `${user._id}/${day}`, userId: user._id, seconds: 3590, requests: 1, expiresAt: new Date(Date.now() + 9e7) })
  await run('window.recall.getPlan(true).then(() => 1)')
  check('today is used up: the plans open by themselves', await see('Your free limit for today is used up') && (await page()) === 'Plans')
  await click('Dashboard')
  await wait(800)
  await run('window.recall.getPlan(true).then(() => 1)')
  await wait(800)
  check('but not again and again', (await page()) !== 'Plans')

  await users().updateMany({}, { $set: { createdAt: new Date(Date.now() - 3 * 86_400_000) } })
  await load()
  check('after 3 days the plans open by themselves', await see('Your 3 free days are over') && (await page()) === 'Plans')
  await shot('2-over')

  await run(`window.open = () => ({ location: {}, close() {} })`)
  await click('Get Pro')
  check('one payment page', (await see('Waiting for the payment')) && links === 1)
  await click('Dashboard')
  paid = true
  await run(`dispatchEvent(new Event('focus'))`)
  check('after the payment the download page opens', await see('Your payment arrived. You have Pro now.') && (await page()) === 'Get the app')
  check('with the download button', await run(`document.querySelector('a.btn.yellow')?.href.endsWith('RecallMeet-Setup.exe')`))
  check('and the plan is used', await run('Promise.resolve(window.recall.getSettings()).then((s) => s.usePro)'))
  await shot('3-paid')
  // Saved to the browser a moment later.
  await wait(2000)
  await load()
  await see('First steps')
  await wait(1500)
  check('later nothing opens by itself', (await page()) !== 'Plans' && (await page()) !== 'Get the app', `${await page()} ${await run(`document.querySelector('main .notice')?.innerText ?? ''`)}`)
} catch (e) {
  check('the check ran to the end', false, e.message)
  await look?.().catch(() => {})
}
await end()
