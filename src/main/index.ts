import { randomBytes } from 'node:crypto'
import { ONLINE } from '../shared/online'
import { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, Menu, nativeImage, Notification, protocol, screen, session, shell, Tray } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ConsentBasis, LiveState } from '../shared/types'
import icon from '../../resources/icon.png?asset'
import { ConsentLog, isBasis, makeConsent, notice, type StoppedBy } from './consent'
import { dataKey, setAside } from './datakey'
import { restoreBackup, saveBackup } from './backup'
import { Safe } from './safe'
import { actions } from './actions'
import { DecisionBook } from './decisions'
import { detectMeeting, MeetingWatcher, readMicUsers } from './detect'
import { googleCode } from './google'
import { Groq } from './groq'
import { Importer } from './importer'
import { KeyFile } from './key'
import { NoteBook } from './notes'
import { AnyAi, FreeAi, ProAi } from './pro'
import { Prompts } from './prompts'
import { Recorder } from './recorder'
import { SessionFile } from './session'
import { serveAudio } from './serve'
import { SettingsFile } from './settings'
import { KEEP_DAYS, Sound } from './sound'
import { ElevenLabs, Voices } from './voices'
import { Store } from './store'
import { Sync } from './sync'
import { Transcriber } from './transcriber'

const POLL_MS = 3000
const STALL_MS = 10_000

if (process.env.RECALL_DATA_DIR) app.setPath('userData', process.env.RECALL_DATA_DIR)
app.setAppUserModelId('app.recallmeet.desktop')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
protocol.registerSchemesAsPrivileged([{ scheme: 'recall', privileges: { standard: true, secure: true, stream: true } }])

let main: BrowserWindow
let pill: BrowserWindow
let tray: Tray
let settings: SettingsFile
let store: Store
let key: KeyFile
let importer: Importer
let transcriber: Transcriber
let decisions: DecisionBook
let notes: NoteBook
let voiceKey: KeyFile
let voices: Voices
let eleven: ElevenLabs
let prompts: Prompts
let consentLog: ConsentLog
let sync: Sync
let sound: Sound
let noticeCopiedAt: number | null = null
let recorder: Recorder | null = null
let autoRecording = false
let suggestion: string | null = null
let error: string | null = null
let lastAudio = 0
/** 0 until sound is really being captured, so the timer never runs early. */
let startedAt = 0
let restarting = false
let quitting = false
/** A backup or a restore is running: files must not move. */
let copying = false
let askEnd = false

const watcher = new MeetingWatcher()
// With the switch off or without a key nothing leaves the laptop, and every spoken
// part is only marked as waiting for text.
const groq = new Groq(() => (settings.value.makeText ? key.get() : null), () => settings.value.language, undefined, app.isPackaged ? undefined : process.env.RECALL_GROQ_URL)
const pro = new ProAi({ request: (...a) => sync.request(...a) }, () => settings.value.language, () => refresh(), () => goOn())
const free = new FreeAi({ request: (...a) => sync.request(...a) }, pro, () => settings.value.language)
const ai = new AnyAi(groq, pro, free, () => settings.value.makeText, () => settings.value.usePro, () => key.from() !== 'none')
/** With a paid plan in use, what waited for it goes on. */
function goOn(): void {
  if (ai.usesPro('speech') || ai.usesPro('chat')) for (const j of [transcriber, decisions, notes]) j.retry()
}
/** Asks the server about the plan. Without an answer it stays as it was. */
async function readPlan(): Promise<void> {
  if (!sync.account().user || sync.account().state === 'login') return pro.set(null)
  await pro.refresh().catch(() => {})
}
/** Who gets something from a meeting. Groq stays: it takes over when Pro is used up. */
const services = (): string[] => (ai.usesPro('speech') || ai.usesPro('chat') ? [...new Set([...pro.plan!.services, ...(key.from() === 'none' ? [] : ['Groq'])])] : ['Groq'])
/** Videos and lectures rarely hold decisions, so for them the user presses the button. */
function textComplete(id: string): void {
  const m = store.get(id)
  if (canMakeText() && m?.segments.length && !m.pending.length && m.consent.basis !== 'solo') decisions.add(id)
}
const canMakeText = (): boolean => ai.ready

function live(): LiveState {
  return {
    recordingId: recorder?.meeting.id ?? null,
    app: recorder?.meeting.app ?? '',
    startedAt: recorder ? startedAt : 0,
    suggestion,
    askEnd,
    error
  }
}

function pushLive(): void {
  const s = live()
  for (const w of [main, pill]) if (!w.isDestroyed()) w.webContents.send('live', s)
  if (recorder || suggestion) {
    const a = screen.getPrimaryDisplay().workArea
    const [width, height] = recorder && !askEnd ? [260, 56] : [400, 148]
    pill.setBounds({ x: a.x + a.width - width - 16, y: a.y + a.height - height - 16, width, height })
    pill.showInactive()
  } else pill.hide()
  tray.setToolTip(recorder ? 'RecallMeet - recording' : 'RecallMeet')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open RecallMeet', click: showMain },
      recorder ? { label: 'Stop recording', click: () => stop('tray') } : { label: 'Record...', click: askToRecord },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  )
}

function refresh(): void {
  if (!main.isDestroyed()) main.webContents.send('meetings')
}

function pushMeetings(): void {
  refresh()
  sync.schedule()
  sound.schedule()
}

// Without https only this laptop may be reached.
const SERVER = app.isPackaged ? ONLINE : (process.env.RECALL_SERVER_URL ?? 'http://127.0.0.1:8787')

function showMain(): void {
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}

/** Every start goes through the consent question in the window. */
function askToRecord(): void {
  showMain()
  main.webContents.send('ask-consent')
}

function beginCapture(withMic: boolean): Promise<void> {
  // Chromium only allows screen audio after a user gesture; the second argument
  // supplies one, which is what makes automatic starts possible.
  return main.webContents.executeJavaScript(`window.recallCapture.start(${withMic})`, true)
}

async function start(appName: string, auto: boolean, basis: ConsentBasis): Promise<void> {
  if (recorder) return
  if (!settings.value.consentAccepted) return showMain()
  error = null
  suggestion = null
  autoRecording = auto
  startedAt = 0
  watcher.markHandled()
  const meeting = store.create(appName, makeConsent(basis, noticeCopiedAt))
  noticeCopiedAt = null
  consentLog.add('confirmed', meeting.id, { basis })
  recorder = new Recorder(meeting, store, ai, settings.value.recordMic && basis !== 'solo', (id, problem) => {
    if (problem && canMakeText()) transcriber.fail(id, problem)
    else if (transcriber.job(id)) transcriber.forget(id)
    else pushMeetings()
  })
  lastAudio = Date.now()
  pushLive()
  pushMeetings()
  try {
    await beginCapture(wantsMic())
    if (recorder?.meeting.id !== meeting.id) return
    startedAt = Date.now()
    if (basis !== 'solo') tellServer(true)
    consentLog.add('started', meeting.id, { basis })
    pushLive()
  } catch (e) {
    if (recorder?.meeting.id !== meeting.id) return
    stop('error')
    store.remove(meeting.id)
    error = `Could not start recording: ${(e as Error).message}`
    pushLive()
    pushMeetings()
    showMain()
    return
  }
  if (basis === 'standing') {
    new Notification({ title: `${appName}: recording started`, body: 'Please tell everyone that this meeting is being recorded.', icon }).show()
  }
}

/** So the phone's notetaker does not record the same meeting. Nothing about the meeting is sent. */
let toldAt = 0
function tellServer(recording: boolean): void {
  if (!sync.account().user) return
  toldAt = recording ? Date.now() : 0
  void sync.request('POST', '/api/laptop', { recording }).catch(() => {})
}

/** A video has no "You", so the mic stays off. */
function wantsMic(): boolean {
  return settings.value.recordMic && recorder?.meeting.consent.basis !== 'solo'
}

function stop(by: StoppedBy): void {
  const r = recorder
  if (!r) return
  consentLog.add('stopped', r.meeting.id, { by })
  if (toldAt) tellServer(false)
  recorder = null
  autoRecording = false
  askEnd = false
  watcher.markHandled()
  void main.webContents.executeJavaScript('window.recallCapture.stop()').catch(() => {})
  if (by === 'objection') r.discard()
  void r.stop().then(() => {
    // Parts that failed during the call get another try now.
    if (store.get(r.meeting.id)?.pending.length && canMakeText()) transcriber.add(r.meeting.id)
    else {
      transcriber.forget(r.meeting.id)
      textComplete(r.meeting.id)
    }
    void transcriber.next()
    void decisions.next()
    void notes.next()
    void voices.next()
  })
  pushLive()
  pushMeetings()
}

/** Sound can drop when headphones change or the laptop sleeps. Picks it up again. */
async function restartCapture(): Promise<void> {
  if (!recorder || restarting) return
  restarting = true
  lastAudio = Date.now()
  try {
    await beginCapture(wantsMic())
    error = null
  } catch {
    error = 'Sound was lost. Trying again...'
  }
  restarting = false
  pushLive()
}

/** Titles are compared in memory only. They are never saved or logged. */
async function windowTitles(): Promise<string[]> {
  return (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })).map((s) => s.name)
}

async function poll(): Promise<void> {
  if (recorder && Date.now() - lastAudio > STALL_MS) void restartCapture()
  if (recorder && toldAt && Date.now() - toldAt > 60_000) tellServer(true)
  const { autoMode, consentAccepted } = settings.value
  if (!consentAccepted || (autoMode === 'off' && !autoRecording)) {
    if (suggestion) {
      suggestion = null
      pushLive()
    }
    return
  }
  const mics = await readMicUsers()
  const found = detectMeeting(mics, await windowTitles())
  const action = watcher.step(found, {
    now: Date.now(),
    autoRecording,
    recording: !!recorder,
    quietMs: recorder?.quietMs ?? 0,
    auto: autoMode === 'auto' && settings.value.standingConsentAt !== null
  })
  if (askEnd !== (action === 'ask-end')) {
    askEnd = action === 'ask-end'
    pushLive()
  }
  if (action === 'start' && found) await start(found.app, true, 'standing')
  else if (action === 'stop') stop('call ended')
  else if (action === 'suggest' && found) {
    suggestion = found.app
    pushLive()
  } else if (action === 'clear') {
    suggestion = null
    pushLive()
  }
}

async function pollForever(): Promise<void> {
  try {
    await poll()
  } catch (e) {
    console.error('Meeting check failed', e)
  }
  if (!quitting) setTimeout(pollForever, POLL_MS)
}

const PAGE = join(import.meta.dirname, '../renderer/index.html')
const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL

function isOurs(url: string): boolean {
  return DEV_URL ? new URL(url).origin === new URL(DEV_URL).origin : url.split(/[?#]/)[0] === pathToFileURL(PAGE).href
}

function makeWindow(hash: string, options: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const w = new BrowserWindow({
    icon,
    show: false,
    ...options,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Recording must go on while the window is hidden.
      backgroundThrottling: false
    }
  })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  if (DEV_URL) void w.loadURL(`${DEV_URL}#${hash}`)
  else void w.loadFile(PAGE, { hash })
  return w
}

function handle<A extends unknown[]>(channel: string, fn: (...args: A) => unknown): void {
  ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!e.senderFrame || !isOurs(e.senderFrame.url)) throw new Error('Blocked')
    return fn(...(args as A))
  })
}

function listen(channel: string, fn: (...args: unknown[]) => void): void {
  ipcMain.on(channel, (e: IpcMainEvent, ...args: unknown[]) => {
    if (e.senderFrame && isOurs(e.senderFrame.url)) fn(...args)
  })
}

/** The account must not change under a running recording. */
function notWhileBusy(): void {
  if (recorder || importer.id || copying) throw new Error('Wait until the recording, file or backup is finished.')
}

function stopJobs(): void {
  transcriber.stopAll()
  decisions.stopAll()
  notes.stopAll()
  voices.stopAll()
}

function registerIpc(): void {
  const shared = actions({ store, key, voiceKey, groq, eleven, pro, ai, importer, transcriber, decisions, notes, voices, prompts, consentLog, sync, recordingId: () => recorder?.meeting.id ?? null, canMakeText, copy: (t) => clipboard.writeText(t), notWhileBusy, stopJobs, readPlan, pushMeetings })
  for (const [name, fn] of Object.entries(shared)) handle(name, fn as (...a: unknown[]) => unknown)
  handle('getSettings', () => settings.value)
  handle('saveSettings', (patch: unknown) => {
    const { openAtLogin: before, usePro } = settings.value
    // How long sound is kept has its own question first.
    const { keepSoundDays: _k, ...rest } = (patch ?? {}) as Record<string, unknown>
    const s = settings.save(rest)
    if (!s.makeText) stopJobs()
    if (s.usePro && !usePro) goOn()
    // In development this would register the bare Electron program.
    if (app.isPackaged && s.openAtLogin !== before) app.setLoginItemSettings({ openAtLogin: s.openAtLogin, args: ['--hidden'] })
    refresh()
    return s
  })
  handle('getLive', live)
  // Accepting a suggestion counts as automatic, so it also ends with the call.
  handle('start', (basis: unknown) => {
    if (!isBasis(basis)) throw new Error('Consent is required before recording')
    return start(basis === 'solo' ? 'Video' : (suggestion ?? 'Laptop'), basis === 'everyone' && suggestion !== null, basis)
  })
  handle('withdraw', () => {
    const id = recorder?.meeting.id
    if (!id) return
    stop('objection')
    store.remove(id)
    consentLog.add('withdrawn', id)
    pushMeetings()
  })
  handle('copyNotice', () => {
    clipboard.writeText(notice(services()))
    noticeCopiedAt = Date.now()
  })
  handle('keepGoing', () => {
    watcher.keepGoing(Date.now())
    askEnd = false
    pushLive()
  })
  handle('stop', (from: unknown) => stop(from === 'pill' ? 'small box' : 'window'))
  handle('dismissSuggestion', () => {
    if (suggestion) consentLog.add('declined', null)
    suggestion = null
    watcher.markHandled()
    pushLive()
  })
  handle('signInGoogle', async () => {
    notWhileBusy()
    const verifier = randomBytes(32).toString('base64url')
    const code = await googleCode((port) => sync.googlePage(verifier, port), async (href) => {
      const url = new URL(href)
      if (!app.isPackaged && process.env.RECALL_NO_BROWSER) return void fetch(url).catch(() => {})
      if (url.origin !== 'https://accounts.google.com') throw new Error('The Google page looks wrong, so it was not opened.')
      await shell.openExternal(url.href)
    })
    notWhileBusy()
    await sync.enter('/api/google/finish', { code, verifier })
    await readPlan()
    showMain()
  })
  handle('buyPlan', async (plan: unknown) => {
    const url = new URL(String((await sync.request('POST', '/api/buy', { plan: String(plan) })).url))
    // Only Razorpay's own pages, whatever the server says.
    if (url.protocol !== 'https:' || !/^(rzp\.io|([\w-]+\.)?razorpay\.com)$/.test(url.hostname)) throw new Error('The payment page looks wrong, so it was not opened.')
    if (app.isPackaged || !process.env.RECALL_NO_BROWSER) await shell.openExternal(url.href)
  })
  handle('setKeepSound', async (days: unknown) => {
    if (typeof days !== 'number' || !KEEP_DAYS.includes(days)) return settings.value
    const n = sound.old(days).length
    if (n) {
      const { response } = await dialog.showMessageBox(main, {
        type: 'warning',
        message: `Remove the sound of ${n} old ${n === 1 ? 'meeting' : 'meetings'} now?`,
        detail: `They are older than ${days} days. Their transcripts and decisions stay. The sound cannot be brought back.`,
        buttons: ['Remove sound', 'Cancel'],
        defaultId: 1,
        cancelId: 1
      })
      if (response !== 0) return settings.value
    }
    settings.save({ keepSoundDays: days })
    sound.sweep(days)
    return settings.value
  })
  handle('saveBackup', async (password: unknown, withSound: unknown) => {
    notWhileBusy()
    const day = new Date().toLocaleDateString('en-CA')
    const { filePath } = await dialog.showSaveDialog(main, { title: 'Save a backup', defaultPath: `RecallMeet ${day}.recallmeet`, filters: [{ name: 'RecallMeet backup', extensions: ['recallmeet'] }] })
    if (!filePath) return null
    notWhileBusy()
    copying = true
    try {
      return await saveBackup(filePath, String(password), store, prompts, withSound === true)
    } finally {
      copying = false
    }
  })
  handle('restoreBackup', async (password: unknown) => {
    notWhileBusy()
    const { filePaths } = await dialog.showOpenDialog(main, { title: 'Restore a backup', properties: ['openFile'], filters: [{ name: 'RecallMeet backup', extensions: ['recallmeet'] }] })
    if (!filePaths[0]) return null
    notWhileBusy()
    copying = true
    try {
      return await restoreBackup(filePaths[0], String(password), store, prompts, join(app.getPath('userData'), 'restoring'))
    } finally {
      copying = false
      pushMeetings()
    }
  })
  handle('readSound', (id: string, at: number) => sound.read(id, at))
  handle('saveSound', (id: string, data: unknown) => {
    if (data instanceof ArrayBuffer) sound.save(id, data)
  })
  handle('remove', async (id: string) => {
    const m = store.get(id)
    if (!m || recorder?.meeting.id === id || importer.id === id) return false
    const { response } = await dialog.showMessageBox(main, {
      type: 'warning',
      message: `Delete "${m.title}"?`,
      detail: sync.account().user && !m.private ? 'It is removed for good, here and from your account and your other laptops.' : 'The recording is removed from this laptop for good.',
      buttons: ['Delete', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })
    if (response !== 0) return false
    transcriber.forget(id)
    decisions.forget(id)
    notes.forget(id)
    voices.forget(id)
    store.remove(id)
    sync.removed(id)
    consentLog.add('deleted', id)
    pushMeetings()
    return true
  })
  handle('openMain', showMain)
  listen('audio', (them, you) => {
    if (!recorder || !(them instanceof ArrayBuffer) || !(you instanceof ArrayBuffer)) return
    lastAudio = Date.now()
    try {
      recorder.feed(new Float32Array(them), new Float32Array(you))
    } catch (e) {
      stop('error')
      error = `Recording stopped: ${(e as Error).message}`
      pushLive()
      showMain()
    }
  })
  listen('captureFailed', () => void restartCapture())
}

function setupSession(): void {
  const s = session.defaultSession
  const allowed = new Set(['media', 'display-capture'])
  s.setPermissionRequestHandler((wc, permission, done) => done(allowed.has(permission) && isOurs(wc.getURL())))
  s.setPermissionCheckHandler((wc, permission) => allowed.has(permission) && !!wc && isOurs(wc.getURL()))
  // Chromium insists on a picture along with the sound. Giving it our own window
  // means the user's screen is never captured, and it starts much faster.
  s.setDisplayMediaRequestHandler((_req, done) => done({ video: main.webContents.mainFrame, audio: 'loopback' }))
  protocol.handle('recall', (req) => {
    const id = new URL(req.url).pathname.slice(1)
    if (!/^\d{13}$/.test(id)) return new Response(null, { status: 404 })
    return serveAudio(store.soundFile(id) === 'webm' ? store.smallPath(id) : store.audioPath(id), req.headers.get('range'), store.safe)
  })
}

if (!app.requestSingleInstanceLock()) {
  if (!app.isPackaged) console.error('\nRecallMeet is already open, so this start stopped. Close the old one first (Ctrl+C in its terminal, or Quit at the icon near the clock).\n')
  app.quit()
}
else {
  // The window is not there yet during the very first start.
  app.on('second-instance', () => main && showMain())
  /** Shown once, while Windows saves the encryption key. Otherwise the user would see nothing for ten seconds. */
  const firstStart = (): BrowserWindow => {
    const w = new BrowserWindow({ width: 440, height: 170, frame: false, resizable: false, center: true, backgroundColor: '#0A2540', title: 'RecallMeet', webPreferences: { sandbox: true, javascript: false } })
    void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent('<title>RecallMeet</title><body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;font:16px Segoe UI,sans-serif;color:#fff;background:#0A2540"><b style="font-size:24px;color:#F9C642">RecallMeet</b><p style="margin:10px 0 0">Setting up encryption for this laptop. Only the first time.</p>')}`)
    return w
  }
  void app.whenReady().then(async () => {
    const folder = app.getPath('userData')
    const first: BrowserWindow[] = []
    let secret = await dataKey(folder, () => void first.push(firstStart()))
    if (!secret) {
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        message: 'Your saved meetings cannot be opened',
        detail: 'They are encrypted for another Windows user, or Windows was installed again. You can start empty and restore a backup in Settings. The old files are kept, not deleted.',
        buttons: ['Start empty', 'Quit'],
        defaultId: 1,
        cancelId: 1
      })
      if (response === 0) {
        setAside(folder)
        secret = await dataKey(folder)
      }
      if (!secret) return app.exit()
    }
    const safe = new Safe(secret)
    settings = new SettingsFile(join(app.getPath('userData'), 'settings.json'))
    store = new Store(join(folder, 'meetings'), safe)
    store.recover()
    key = new KeyFile(join(app.getPath('userData'), 'groq-key.bin'), app.isPackaged ? null : join(app.getAppPath(), '.env'))
    importer = new Importer(store)
    transcriber = new Transcriber(store, ai, () => recorder !== null, pushMeetings, textComplete)
    decisions = new DecisionBook(store, ai, () => recorder !== null, pushMeetings, (id) => notes.add(id))
    notes = new NoteBook(store, ai, () => recorder !== null, pushMeetings)
    voiceKey = new KeyFile(join(app.getPath('userData'), 'elevenlabs-key.bin'), app.isPackaged ? null : join(app.getAppPath(), '.env'), 'ELEVENLABS_API_KEY')
    eleven = new ElevenLabs(() => voiceKey.get(), app.isPackaged ? undefined : process.env.RECALL_ELEVENLABS_URL)
    voices = new Voices(store, { words: (s) => (ai.usesPro('speech') ? pro : eleven).words(s) }, () => recorder !== null, pushMeetings)
    prompts = new Prompts(join(app.getPath('userData'), 'prompts.json'), () => store.owner, pushMeetings, safe)
    consentLog = new ConsentLog(join(app.getPath('userData'), 'consent-log.jsonl'))
    sync = new Sync(
      store, new SessionFile(join(app.getPath('userData'), 'login.bin')), join(app.getPath('userData'), 'sync.json'), SERVER,
      (id) => !!transcriber.job(id) || !!decisions.job(id) || !!notes.job(id) || !!voices.job(id), refresh, refresh, prompts
    )
    sound = new Sound(
      store, () => recorder !== null || importer.id !== null || copying, (id) => !!transcriber.job(id) || !!voices.job(id),
      (id) => main.webContents.executeJavaScript(`window.recallCompress('${id}')`) as Promise<'done' | 'later'>,
      refresh, (id) => consentLog.add('old sound removed', id)
    )
    const sweep = (): void => sound.sweep(settings.value.keepSoundDays)
    setupSession()
    registerIpc()
    Menu.setApplicationMenu(null)
    main = makeWindow('', { width: 1240, height: 800, minWidth: 720, minHeight: 520, backgroundColor: '#FFFFFF' })
    pill = makeWindow('pill', {
      width: 250, height: 56, frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: false
    })
    pill.setAlwaysOnTop(true, 'screen-saver')
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }))
    tray.on('click', showMain)
    main.on('close', (e) => {
      if (quitting) return
      // Keep watching for meetings from the tray.
      e.preventDefault()
      main.hide()
    })
    if (!process.argv.includes('--hidden') || !settings.value.consentAccepted) main.once('ready-to-show', () => main.show())
    first[0]?.destroy()
    pushLive()
    main.webContents.once('did-finish-load', () => {
      void pollForever()
      sync.schedule()
      sound.schedule()
      sweep()
      void readPlan()
      setInterval(() => void readPlan(), 600_000)
      setInterval(sweep, 3_600_000)
    })
  })
  app.on('before-quit', () => {
    quitting = true
    // Not set when a second copy of the app closes itself at once.
    importer?.cancel()
    sync?.stop()
    sound?.stop()
    stop('quit')
  })
}
