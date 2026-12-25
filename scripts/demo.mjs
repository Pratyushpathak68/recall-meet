// Runs the whole hackathon demo in the real app, with the real services, and films it (1920x1080, no sound).
// node scripts/demo.mjs <empty folder>      Uses the keys in .env: about 5 Groq questions and 1 minute of ElevenLabs.
// The meeting is invented and both voices are computer voices: demo/website-launch-meeting.mp3
import { readMeeting } from './files.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const PORT = 9366
const out = resolve(process.argv[2])
const data = join(out, 'data')
const frames = join(out, 'frames')
mkdirSync(frames, { recursive: true })
mkdirSync(data, { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  writeSync(1, `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}\n`)
  if (!ok) process.exitCode = 1
}
writeFileSync(join(data, 'settings.json'), JSON.stringify({ consentAccepted: true, autoMode: 'off' }))
const env = { ...process.env, RECALL_DATA_DIR: data, RECALL_SERVER_URL: 'http://127.0.0.1:1' }
delete env.ELECTRON_RUN_AS_NODE
const app = spawn(createRequire(import.meta.url)('electron'), ['.', `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' })
const saved = () => readMeeting(join(data, 'meetings', readdirSync(join(data, 'meetings')).at(-1), 'meeting.json'))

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
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Page.screencastFrame') {
      film.push(m.params.metadata.timestamp)
      writeFileSync(join(frames, `${String(film.length).padStart(5, '0')}.jpg`), Buffer.from(m.params.data, 'base64'))
      void send('Page.screencastFrameAck', { sessionId: m.params.sessionId })
    } else open.get(m.id)?.(m)
  }
  const send = (method, params = {}) => new Promise((r) => (open.set(++n, r), ws.send(JSON.stringify({ id: n, method, params }))))
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'page error')
    return result.result.value
  }
  // Moves a drawn pointer to the element first, so the film shows what is pressed.
  const point = async (find) => {
    const ok = await run(`(async () => {
      const e = ${find}
      if (!e) return false
      e.scrollIntoView({ block: 'nearest' })
      let p = document.getElementById('demo-pointer')
      if (!p) {
        p = document.createElement('div'); p.id = 'demo-pointer'
        p.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;pointer-events:none;transform:translate(640px,500px);transition:transform .55s cubic-bezier(.3,0,.1,1)'
        p.innerHTML = '<svg width="30" height="34" viewBox="0 0 30 34"><path d="M3 2l22 16-10 1.6 6 11-4.5 2.4-5.7-11L3 28z" fill="#0a2540" stroke="#fff" stroke-width="2"/></svg>'
      }
      (document.querySelector('dialog[open]') ?? document.body).append(p)
      p.getBoundingClientRect()
      const b = e.getBoundingClientRect()
      p.style.transform = 'translate(' + (b.left + Math.min(b.width / 2, 60)) + 'px,' + (b.top + b.height / 2) + 'px)'
      await new Promise((r) => setTimeout(r, 650))
      e.animate([{ boxShadow: '0 0 0 0 #f9c642' }, { boxShadow: '0 0 0 7px #f9c64200' }], 350)
      e.click()
      return true
    })()`)
    if (!ok) throw new Error('Not found: ' + find)
    await wait(350)
  }
  const click = (text) => point(`[...document.querySelectorAll('button, label')].find((x) => (x.textContent + (x.getAttribute('aria-label') ?? '')).includes(${JSON.stringify(text)}) && !x.disabled)`)
  const type = async (selector, text) => {
    await run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select() })()`)
    for (const c of text) { await send('Input.insertText', { text: c }); await wait(28) }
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
  return { run, click, point, type, pick, shot, see, send }
}


const film = []
const until = async (f, sec) => { for (const end = Date.now() + sec * 1000; Date.now() < end; await wait(200)) if (f()) return true; return false }
const marks = {}
const begin = Date.now()
const mark = (name) => { marks[name] = Date.now() / 1000 }
setTimeout(() => {
  check('finished in time', false)
  app.kill()
  process.exit(1)
}, 170000)
try {
  const w = await connect()
  await w.send('DOM.enable')
  await w.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false })
  await w.see('First steps')
  await wait(500)
  await w.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080 })
  mark('home')
  await wait(1500)
  await w.click('Add a file')
  await w.pick(resolve('demo/website-launch-meeting.mp3'))
  await w.click('People from a meeting')
  await wait(500)
  await w.click('Add file')
  mark('added')
  check('the talk becomes text', await w.see('21 ', 40) && await w.see('Heard:', 10), `${((Date.now() / 1000) - marks.added).toFixed(1)} s`)
  mark('text')
  await wait(2500)
  await w.click('Separate the')
  await w.see('goes to ElevenLabs')
  await wait(900)
  await w.click('Everyone in this meeting agreed')
  await wait(500)
  await w.click('Send and separate')
  check('two speakers are told apart', await w.see('Speaker 2', 40))
  mark('voices')
  await wait(1200)
  const suggested = await w.see('Is this Rohan?', 3)
  check('the name that was said is suggested', suggested)
  if (suggested) await w.click('Yes, use it')
  await wait(500)
  if (await w.see('Is this Priya?', 2)) await w.click('Yes, use it')
  else {
    await w.click('Name Speaker 2')
    await w.type('.voices form input', 'Priya')
    await w.click('Save')
  }
  mark('named')
  await wait(1500)
  await w.point(`document.getElementById('tab-Decisions')`)
  check('decisions are found', await until(() => saved().decisions?.length, 45), `${saved().decisions?.length}`)
  mark('decisions')
  await wait(3000)
  await w.point(`document.getElementById('tab-Tasks')`)
  check('tasks are found, with their people', await until(() => saved().tasks?.filter((t) => ['Rohan', 'Priya'].includes(t.owner)).length >= 2, 45), JSON.stringify(saved().tasks?.map((t) => t.owner)))
  mark('tasks')
  await wait(3000)
  await w.point(`document.getElementById('tab-Ask')`)
  await w.click('Brief')
  mark('brief')
  for (const end = Date.now() + 70000; Date.now() < end && !(saved().chat ?? []).some((t) => t.label === 'Brief' || t.key === 'brief'); ) await wait(250)
  check('decisions are right', saved().decisions?.filter((d) => d.ai.status === 'FINAL_DECISION' && /21|75/.test(d.text)).length === 2)
  check('Brief answers', (saved().chat ?? []).length > 0, `${((Date.now() / 1000) - marks.brief).toFixed(1)} s`)
  mark('briefDone')
  await wait(3500)
  await w.type('.ask input', 'Budget kitna final hua?')
  await wait(300)
  await w.point(`[...document.querySelectorAll('.ask button')].at(-1)`)
  mark('asked')
  for (const end = Date.now() + 70000; Date.now() < end && (saved().chat ?? []).length < 2; ) await wait(250)
  await wait(400)
  const answer = saved().chat?.at(-1)
  check('the budget answer is right and has its proof', /75/.test(JSON.stringify(answer?.answer ?? answer)), `${((Date.now() / 1000) - marks.asked).toFixed(1)} s`)
  mark('answered')
  await wait(2500)
  await w.run(`document.querySelector('audio').muted = true`)
  await w.point(`document.querySelector('.tab-panel button.time')`)
  mark('played')
  await wait(3000)
  await w.run(`document.querySelector('audio').pause()`)
  await w.click('My prompts')
  await w.click('New prompt')
  await w.type('.login input', 'Client update')
  await w.type('.login textarea', 'Client ke liye chhota Hinglish update likho.')
  await w.click('Save')
  check('a prompt is saved', await w.see('Client ke liye', 5))
  mark('saved')
  await wait(800)
  await w.click('Dashboard')
  await wait(1500)
  mark('end')
  await w.send('Page.stopScreencast')
  await wait(300)
  // For the video: how it asks for everyone's agreement.
  await w.run(`document.getElementById('demo-pointer')?.remove(); [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Record').click()`)
  await w.see('What are you recording')
  await wait(300)
  await w.shot('consent')
} catch (e) {
  check('the demo ran to the end', false, e.message)
}
app.kill()
// The browser sends a picture only when something changes, so each picture is shown until the next one.
writeFileSync(join(out, 'list.txt'), film.map((t, i) => `file 'frames/${String(i + 1).padStart(5, '0')}.jpg'\nduration ${Math.max(0.001, (film[i + 1] ?? t + 0.5) - t).toFixed(4)}`).join('\n'))
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(out, 'list.txt'), '-vf', 'fps=30,scale=1920:1080,format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', join(out, 'demo.mp4')])
writeFileSync(join(out, 'marks.json'), JSON.stringify(Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, +(v - film[0]).toFixed(2)])), null, 1))
writeSync(1, `film ${((film.at(-1) ?? 0) - film[0]).toFixed(0)} s, ${film.length} pictures, all in ${((Date.now() - begin) / 1000).toFixed(0)} s\n`)
process.exit()
