// Checks tasks, buttons, saved prompts and questions in the real built app, with a stand-in for Groq. No key, no sound.
// node scripts/check-ask.mjs <empty folder>
import { readMeeting } from './files.mjs'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const PORT = 9348
const GROQ = 9358
const out = resolve(process.argv[2])
const data = join(out, 'data')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}
const LINES = ['O: Budget 40 hazaar hai.', 'Y: Main report Friday tak bhej dunga.', 'O: Someone should call the vendor.', 'O: Launch March mein hoga.']
const ids = ['Kickoff', 'Review', 'Final call'].map((title, n) => {
  const id = String(new Date(2026, 5, 1 + n, 11).getTime())
  const dir = join(data, 'meetings', id)
  mkdirSync(dir, { recursive: true })
  const wav = Buffer.alloc(44 + 32000 * 30)
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  writeFileSync(join(dir, 'audio.wav'), wav)
  writeFileSync(join(dir, 'meeting.json'), JSON.stringify({
    id, title, app: 'Google Meet', startedAt: Number(id), duration: 30, status: 'done', pending: [], chat: [],
    consent: { basis: 'everyone', statement: 'Test data.', confirmedAt: Number(id), noticeCopiedAt: null },
    segments: LINES.map((l, i) => ({ source: l[0] === 'Y' ? 'you' : 'them', start: 2 + i * 6, end: 7 + i * 6, text: l.slice(3) }))
  }))
  return id
})
writeFileSync(join(data, 'settings.json'), JSON.stringify({ consentAccepted: true, autoMode: 'off' }))
const saved = (n) => readMeeting(join(data, 'meetings', ids[n], 'meeting.json'))

let calls = 0
let limited = false
const server = createServer((req, res) => {
  const body = []
  req.on('data', (d) => body.push(d)).on('end', () => {
    if (!req.url.endsWith('/chat/completions')) return res.end('{"data":[]}')
    calls++
    if (limited) return res.writeHead(429, { 'retry-after': '900' }).end('{}')
    const [system, user] = JSON.parse(Buffer.concat(body)).messages.map((m) => m.content)
    const reply = system.startsWith('You take notes')
      ? { points: [{ line: 1, text: 'Budget is 40 hazaar', main: true }], tasks: [
          { text: 'Send the report', line: 2, quote: 'report Friday tak bhej dunga', owner: 'You', ownerLine: 2, due: 'Friday tak', dueLine: 2 },
          { text: 'Call the vendor', line: 3, quote: 'call the vendor', owner: 'Priya' }] }
      : system.startsWith('You answer questions')
        ? /mausam/.test(user) ? { found: false, answer: '', quotes: [] }
          : { found: true, answer: 'Budget 40 hazaar hai [M1L1].', quotes: [{ line: 'M1L1', quote: 'Budget 40 hazaar' }] }
        : `Update: budget 40 hazaar hai [M1L1]\n- Launch March mein [M1L4]`
    setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }] })), 150)
  })
}).listen(GROQ, '127.0.0.1')

const env = { ...process.env, RECALL_DATA_DIR: data, RECALL_GROQ_URL: `http://127.0.0.1:${GROQ}`, GROQ_API_KEY: 'test-key-not-real', RECALL_SERVER_URL: 'http://127.0.0.1:1' }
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

try {
  const w = await connect()
  await w.see('Dashboard')
  await w.click('Meetings')
  await w.click('Kickoff')
  await w.see('Action items')
  const tab = (name) => w.run(`document.getElementById('tab-${name}').click()`)
  await w.click('Action items')
  check('a list button says what is missing', await w.see('Press "Find tasks" in the Tasks tab first.', 3))
  await tab('Tasks')
  await w.see('Find tasks')
  await w.click('Find tasks')
  check('tasks are found, an owner that was never said is not shown', (await w.see('Who: You. By when: Friday tak.')) && (await w.see('Who: not mentioned.', 3)) && !(await w.run(`document.body.innerText.includes('Priya')`)))
  await tab('Ask')
  await w.see('My tasks')
  let before = calls
  await w.click('My tasks')
  check('a list button answers without the AI', (await w.see('Nobody was named for these:', 5)) && calls === before)
  await w.click('Brief')
  await w.see('Update: budget', 5)
  before = calls
  await w.click('Brief')
  await wait(500)
  check('the same button again uses the saved answer', calls === before && saved(0).chat.filter((t) => t.label === 'Brief').length === 1)
  await w.shot('1-meeting')
  await w.run(`document.querySelector('.answer button.time').click()`)
  await wait(500)
  check('a time in an answer plays that moment', await w.run(`document.querySelector('audio').currentTime >= 2`))
  await w.click('What did I miss?')
  await w.see('I came at minute')
  await w.click('Tell me what I missed')
  check('what did I miss works', await w.see('Before 1 min', 5))
  await w.type('.ask input[aria-label="Ask about this meeting"]', 'Budget kitna hai?')
  await w.run(`document.querySelector('.ask input[aria-label="Ask about this meeting"]').form.requestSubmit()`)
  check('a question is answered with its words and saved', (await w.see('"Budget 40 hazaar"', 5)) && saved(0).chat.some((t) => t.question === 'Budget kitna hai?'))

  await w.click('Save Budget kitna hai? as my prompt')
  await w.click('My prompts')
  check('a question can be saved as a prompt', await w.see('Budget kitna hai?', 3))
  await w.click('New prompt')
  await w.type('.login input', 'Client update')
  await w.type('.login textarea', 'Client ke liye chhota update likho')
  await w.shot('2-prompt')
  await w.click('Save')
  await w.see('Client ke liye chhota update likho')
  for (const [n, title] of ['Kickoff', 'Review', 'Final call'].entries()) {
    await w.click('Meetings')
    await w.click(title)
    await w.see('Client update')
    await w.click('Client update')
    for (let i = 0; i < 30 && !saved(n).chat.some((t) => t.label === 'Client update'); i++) await wait(100)
  }
  check('one saved prompt runs on three meetings', [0, 1, 2].every((n) => saved(n).chat.some((t) => t.label === 'Client update')))

  await w.click('Tasks')
  await w.see('Send the report')
  await w.run(`document.querySelector('.task input[type=checkbox]').click()`)
  await wait(500)
  check('a finished task is saved and leaves the open list', saved(0).tasks.filter((t) => t.done).length === 1 && (await w.run(`document.querySelectorAll('.task').length`)) === 1)
  await w.run(`document.querySelector('.task .link:last-of-type').scrollIntoView()`)
  await w.shot('3-tasks')

  await w.run(`document.querySelector('button.nav[aria-label="Ask"]').click()`)
  await w.see('Ask your meetings')
  await w.type('.ask input', 'Budget kitna hai?')
  await w.run(`document.querySelector('.ask').requestSubmit()`)
  check('a question to all meetings shows its meeting', (await w.see('Budget 40 hazaar hai', 5)) && (await w.run(`!!document.querySelector('.quote .link')`)))
  await w.type('.ask input', 'mausam kaisa tha?')
  await w.run(`document.querySelector('.ask').requestSubmit()`)
  check('no answer is said clearly', await w.see("I couldn't find sufficient information", 5))
  limited = true
  await w.type('.ask input', 'ek aur sawaal')
  await w.run(`document.querySelector('.ask').requestSubmit()`)
  check('the free limit is said clearly', await w.see('Free limit reached for now.', 5))
  await w.shot('4-ask')
  await w.run(`document.querySelector('.quote .time').click()`)
  await wait(800)
  check('a click on the source opens the meeting there', await w.run(`(() => { const a = document.querySelector('audio'); return !!a && a.currentTime >= 2 })()`))
} catch (e) {
  check('the check ran to the end', false, e.message)
}
app.kill()
server.close()
process.exit()
