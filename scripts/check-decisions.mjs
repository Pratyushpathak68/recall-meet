// Checks decisions in the real built app with the REAL Groq and the key from .env (free quota, no sound).
// Three invented meetings: MongoDB is decided, a change is discussed, then PostgreSQL is confirmed.
// The free limit is 8,000 tokens a minute, so it has two parts. Run them one after the other, a minute apart:
// node scripts/check-decisions.mjs find <empty folder>
// node scripts/check-decisions.mjs ask <the same folder>
import { readMeeting } from './files.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, writeSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const PORT = 9344
const out = resolve(process.argv[3])
const find = process.argv[2] === 'find'
const data = join(out, 'data')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}
const MEETINGS = [
  ['Kickoff', ['O: Production database ke liye MongoDB use karein?', 'Y: Haan, MongoDB final hai, wahi use karenge.', 'O: We could launch the app in March.']],
  ['Tech review', ['O: The reports are slow. I think we should switch the production database to PostgreSQL.', 'Y: Let me check the cost first.', "O: Let's use Firebase for login.", 'Y: No, we are not using Firebase.']],
  ['Final call', ['O: So for the production database we are moving to PostgreSQL, is that final?', 'Y: Yes, confirmed. We are switching to PostgreSQL.', 'O: Pricing aaj final karein?', 'Y: Nahi, vendor ka quotation aane do, next meeting mein dekhenge.']]
]
const ids = MEETINGS.map(([title, lines], n) => {
  const id = String(new Date(2026, 5, 1 + n * 7, 11).getTime())
  if (!find) return id
  const dir = join(data, 'meetings', id)
  mkdirSync(dir, { recursive: true })
  const wav = Buffer.alloc(44 + 32000 * 30)
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  writeFileSync(join(dir, 'audio.wav'), wav)
  writeFileSync(join(dir, 'meeting.json'), JSON.stringify({
    id, title, app: 'Google Meet', startedAt: Number(id), duration: 30, status: 'done', pending: [], summary: null, chat: [],
    consent: { basis: 'everyone', statement: 'Test data.', confirmedAt: Number(id), noticeCopiedAt: null },
    segments: lines.map((l, i) => ({ source: l[0] === 'Y' ? 'you' : 'them', start: 2 + i * 6, end: 7 + i * 6, text: l.slice(3) }))
  }))
  return id
})
const env = { ...process.env, RECALL_DATA_DIR: data }
for (const k of ['ELECTRON_RUN_AS_NODE', 'RECALL_GROQ_URL', 'GROQ_API_KEY']) delete env[k]
const app = spawn(createRequire(import.meta.url)('electron'), ['.', `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' })
setTimeout(() => {
  check('finished in time', false, 'stopped after 85 s, probably the free limit')
  app.kill()
  process.exit(1)
}, 85000)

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
const saved = (n) => readMeeting(join(data, 'meetings', ids[n], 'meeting.json'))

try {
  const w = await connect()
  if (find) {
    await w.see('I understand')
    await w.click('Ask me each time')
    await w.click('I understand')
  } else await w.see('Dashboard')
  if (find) for (const [n, [title]] of MEETINGS.entries()) {
    await w.click('Meetings')
    await w.click(title)
    await w.see('Action items')
    await w.run(`document.getElementById('tab-Decisions').click()`)
    await w.see('Find decisions')
    await w.click('Find decisions')
    for (const end = Date.now() + 45000; Date.now() < end && !saved(n).decisionsKey; ) await wait(200)
    console.log(title + '\n' + (saved(n).decisions ?? []).map((d) => `  ${d.ai.status}${d.ai.lowered ? ` (AI said ${d.ai.lowered})` : ''} ${d.ai.confidence} ${d.text}${d.link ? ` [${d.link.relation}]` : ''}`).join('\n'))
  }
  await wait(500)
  if (find) await w.shot('1-meeting')
  const all = await w.run('window.recall.listDecisions()')
  if (find) {
  const one = (n, word, status) => all.some((d) => d.meetingId === ids[n] && new RegExp(word, 'i').test(`${d.topic} ${d.text}`) && d.status === status)
  check('MongoDB was final and is replaced by the last meeting', all.some((d) => d.meetingId === ids[0] && d.status === 'FINAL_DECISION' && d.replacedBy?.meetingId === ids[2]))
  check('PostgreSQL is the current final decision', one(2, 'postgres', 'FINAL_DECISION') && !one(1, 'postgres', 'FINAL_DECISION'))
  check('launch idea, Firebase and pricing have the right status', one(0, 'launch|march', 'IDEA_PROPOSED') && one(1, 'firebase', 'REJECTED') && one(2, 'pric', 'DEFERRED'))
  } else {
  await w.click('Decisions')
  await w.see('Replaced decisions')
  await w.shot('2-all')
  const ask = async (question, test) => {
    const a = await w.run(`window.recall.askDecisions(${JSON.stringify(question)})`)
    check(question, test(a), `\n  ${a.text}\n${a.items.map((d) => `    ${d.replacedBy ? 'REPLACED' : d.status} ${d.text}`).join('\n')}`)
  }
  await Promise.all([
  ask('What decisions have we finalized about the database?', (a) => /postgres/i.test(a.items[0]?.text) && !a.items[0].replacedBy && a.items.every((d) => d.status === 'FINAL_DECISION')),
  ask('Launch date final hua kya?', (a) => a.text.startsWith('No confirmed final decision')),
  ask('What decisions are still pending?', (a) => a.items.length > 0 && a.items.every((d) => ['DEFERRED', 'UNRESOLVED', 'UNDER_DISCUSSION'].includes(d.status)))])
  await w.type('.ask input', 'What database options did we discuss?')
  await w.run(`document.querySelector('.ask').requestSubmit()`)
  check('the ask box shows an answer', await w.see('Close answer', 40))
  await w.shot('3-answer')
  await w.click('Close answer')
  await w.run(`(() => { const s = [...document.querySelectorAll('.decision')].find((x) => /pric/i.test(x.querySelector('.decision-top').textContent)).querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'UNRESOLVED'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await wait(500)
  const fixed = saved(2).decisions.find((d) => d.corrections.length)
  check('a correction is saved and the AI result is kept', fixed?.ai.status === 'DEFERRED' && fixed.corrections[0].to === 'UNRESOLVED' && (await w.see('Checked by you', 2)))
  await w.run(`document.querySelector('.decision .time').click()`)
  await wait(600)
  check('a click on the source opens the meeting at that time', await w.run(`(() => { const a = document.querySelector('audio'); return !!a && a.currentTime >= 2 })()`))
  }
} catch (e) {
  check('the check ran to the end', false, e.message)
}
app.kill()
process.exit()
