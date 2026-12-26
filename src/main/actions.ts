import { namer } from '../shared/speakers'
import type { MailBox, MailDraft } from '../shared/mail'
import type { Api, MeetingView, Source } from '../shared/types'
import { ask, NeedsNotes, run, turn, whatToRun } from './ask'
import { isBasis, makeConsent, type ConsentLog } from './consent'
import { namesKey, type DecisionBook } from './decisions'
import type { Groq } from './groq'
import type { Importer } from './importer'
import type { KeyFile } from './key'
import type { NoteBook } from './notes'
import type { AnyAi, ProAi } from './pro'
import type { Prompts } from './prompts'
import type { Store } from './store'
import type { Sync } from './sync'
import { line } from './text'
import type { Transcriber } from './transcriber'
import { nameSpeaker, setSpeaker, type ElevenLabs, type Voices } from './voices'

type KeyBox = Pick<KeyFile, 'get' | 'from' | 'save' | 'remove'>

/** What the laptop and the phone each set up in their own way. */
export interface Parts {
  store: Store
  key: KeyBox
  voiceKey: KeyBox
  groq: Groq
  eleven: ElevenLabs
  pro: ProAi
  ai: AnyAi
  importer: Importer
  transcriber: Transcriber
  decisions: DecisionBook
  notes: NoteBook
  voices: Voices
  prompts: Prompts
  consentLog: ConsentLog
  sync: Sync
  recordingId(): string | null
  canMakeText(): boolean
  copy(text: string): void
  /** The account must not change under a running recording. */
  notWhileBusy(): void
  stopJobs(): void
  readPlan(): Promise<void>
  pushMeetings(): void
}

const NO_TEXT = 'Log in under Settings first.'

const NAMES = ['list', 'getMeeting', 'listDecisions', 'findDecisions', 'correctDecision', 'unlinkDecision', 'askDecisions',
  'correct', 'finishText', 'copyText', 'listTasks', 'findTasks', 'changeTask', 'mailBox', 'addMail', 'removeMail', 'mailCode', 'proveMail', 'askMeeting', 'runPrompt',
  'removeTurn', 'askAll', 'listPrompts', 'savePrompt', 'removePrompt', 'movePrompt', 'copy', 'separateVoices',
  'nameSpeaker', 'setSpeaker', 'getAccount', 'login', 'register', 'logout', 'deleteAccount', 'syncNow',
  'getPlan', 'textReady', 'setPrivate', 'keyFrom', 'saveKey', 'removeKey', 'importBegin', 'importAudio',
  'importEnd', 'importCancel', 'rename'] as const
type Shared = { [K in (typeof NAMES)[number]]: Api[K] extends (...a: infer A) => Promise<infer R> ? (...a: A) => R | Promise<R> : never }

/** Everything a window can ask for that is the same on a laptop and on a phone. */
export function actions(parts: Parts): Shared {
  const { store, key, voiceKey, groq, eleven, pro, ai, importer, transcriber, decisions, notes, voices, prompts, consentLog, sync, recordingId, canMakeText, copy, notWhileBusy, stopJobs, readPlan, pushMeetings } = parts
  const handle = {} as Shared
  handle.list = () => store.rows()
  handle.getMeeting = (id: string): MeetingView | null => {
    const m = store.get(id)
    return m && { ...m, job: transcriber.job(id), decisionJob: decisions.job(id), decisionState: decisions.state(m), notesJob: notes.job(id), notesState: notes.state(m), transcriptKey: namesKey(m), voicesJob: voices.job(id) }
  }
  handle.listDecisions = (id?: string) => decisions.list(id)
  handle.findDecisions = (id: string) => {
    if (canMakeText() && store.get(id)?.segments.length && recordingId() !== id) decisions.add(id)
  }
  handle.correctDecision = (id: string, decisionId: string, status: unknown) => decisions.correct(id, decisionId, status)
  handle.unlinkDecision = (id: string, decisionId: string) => decisions.unlink(id, decisionId)
  handle.askDecisions = (question: unknown) => {
    const q = String(question).trim()
    if (!q) throw new Error('Type a question first.')
    if (!canMakeText()) throw new Error(NO_TEXT)
    return decisions.ask(q)
  }
  handle.correct = (id: string, source: Source, start: number, text: string) => {
    const clean = String(text).trim().slice(0, 5000)
    store.update(id, (m) => {
      const s = m.segments.find((x) => x.source === source && x.start === start)
      if (!s || !clean || clean === s.text) return
      s.original ??= s.text
      s.text = clean
    })
    pushMeetings()
  }
  handle.finishText = (id: string) => {
    if (canMakeText() && store.get(id)?.status === 'done') transcriber.add(id)
  }
  handle.copyText = (id: string) => {
    const m = store.get(id)
    if (m) copy(m.segments.map((s) => line(s, namer(m)(s))).join('\n'))
  }
  const needKey = (): void => {
    if (!canMakeText()) throw new Error(NO_TEXT)
  }
  const needQuestion = (v: unknown): string => {
    const q = String(v).trim().slice(0, 1000)
    if (!q) throw new Error('Type a question first.')
    needKey()
    return q
  }
  const keep = (id: string, t: ReturnType<typeof turn>) => {
    store.update(id, (m) => void (m.chat = [...m.chat, t].slice(-100)))
    pushMeetings()
    return t
  }
  handle.listTasks = (id?: string) => notes.list(id)
  handle.findTasks = (id: string) => {
    if (canMakeText() && store.get(id)?.segments.length && recordingId() !== id) notes.add(id)
  }
  handle.changeTask = (id: string, taskId: string, change: unknown) => {
    notes.change(id, taskId, change)
    // A finished task needs no more reminders. Offline they stay, and can be removed under Reminders.
    if ((change as { done?: unknown } | null)?.done === true && sync.account().user) void sync.request('POST', '/api/mail/finished', { task: `${id}/${taskId}` }).catch(() => {})
  }
  handle.mailBox = async () => (await sync.request('GET', '/api/mail')) as unknown as MailBox
  handle.addMail = async (draft: MailDraft) => void (await sync.request('POST', '/api/mail', draft))
  handle.removeMail = async (id: string) => void (await sync.request('DELETE', `/api/mail/${encodeURIComponent(String(id))}`))
  handle.mailCode = async () => void (await sync.request('POST', '/api/mail/code', {}))
  handle.proveMail = async (code: string) => void (await sync.request('POST', '/api/mail/prove', { code: String(code).trim() }))
  handle.askMeeting = async (id: string, question: unknown) => {
    const q = needQuestion(question)
    const m = store.get(id)
    if (!m) throw new Error('This meeting is not here any more.')
    const last = m.chat.filter((t) => !t.label).at(-1)
    return keep(id, turn(m, null, q, await ask(ai, [m], decisions.list(id), q, last ? { question: last.question, answer: last.text } : null)))
  }
  handle.runPrompt = async (id: string, name: string, options: { again?: boolean; before?: number } = {}) => {
    const m = store.get(id)
    if (!m?.segments.length) throw new Error('This meeting has no text yet.')
    const what = whatToRun(name, prompts.list())
    const before = typeof options.before === 'number' && options.before > 0 ? options.before : null
    if (name === 'missed' && before === null) throw new Error('Type when you joined.')
    const question = before === null ? (what.ask ?? what.label) : `Before ${Math.round(before / 60)} min`
    const old = m.chat.findLast((t) => t.label === what.label && t.question === question && t.key === namesKey(m))
    if (what.ask) {
      if (old && !options.again) return old
      needKey()
    } else if (what.key === 'decisions' ? decisions.state(m) === 'none' : notes.state(m) === 'none') throw new Error(what.key === 'decisions' ? 'Press "Find decisions" in the Decisions tab first.' : 'Press "Find tasks" in the Tasks tab first.')
    try {
      const t = turn(m, what.label, question, await run(ai, m, decisions.list(), what, before))
      // Lists from checked data are always new, so only the last one is kept.
      if (!what.ask) store.update(id, (x) => void (x.chat = x.chat.filter((y) => y.label !== what.label)))
      return keep(id, t)
    } catch (e) {
      if (!(e instanceof NeedsNotes)) throw e
      if (recordingId() === id) throw new Error('This is too long to read during the recording. Try again after it ends.')
      notes.add(id)
      throw new Error('This meeting is long, so RecallMeet reads it in parts first. Press the button again when the tasks are ready.')
    }
  }
  handle.removeTurn = (id: string, turnId: string) => {
    store.update(id, (m) => void (m.chat = m.chat.filter((t) => t.id !== turnId)))
    pushMeetings()
  }
  handle.askAll = (question: unknown, since: unknown, last: { question?: unknown; answer?: unknown } | null) => {
    const q = needQuestion(question)
    const list = store.list().filter((m) => m.startedAt >= Number(since)).flatMap((m) => store.get(m.id) ?? [])
    return ask(ai, list, decisions.list(), q, last ? { question: String(last.question), answer: String(last.answer) } : null)
  }
  handle.listPrompts = () => prompts.list()
  handle.savePrompt = (p: unknown) => prompts.save(p)
  handle.removePrompt = (id: string) => prompts.remove(id)
  handle.movePrompt = (id: string, by: unknown) => prompts.move(id, by === 1 ? 1 : -1)
  handle.copy = (text: unknown) => copy(String(text))
  handle.separateVoices = (id: string, agreed: unknown) => {
    const m = store.get(id)
    if (agreed !== true || !m || m.status !== 'done' || m.pending.length || m.voicesAt) return
    if (voiceKey.from() === 'none' && !ai.usesPro('speech')) throw new Error('Telling voices apart comes with a paid plan. See Plans.')
    consentLog.add('sent to ElevenLabs', id)
    voices.add(id)
  }
  handle.nameSpeaker = (id: string, speaker: unknown, name: unknown) => {
    store.update(id, (m) => nameSpeaker(m, String(speaker), String(name)))
    pushMeetings()
  }
  handle.setSpeaker = (id: string, source: unknown, start: unknown, to: unknown) => {
    store.update(id, (m) => setSpeaker(m, String(source), Number(start), String(to)))
    pushMeetings()
  }
  handle.getAccount = () => sync.account()
  handle.login = (email: unknown, password: unknown) => {
    notWhileBusy()
    return sync.enter('/api/login', { email: String(email), password: String(password) }).then(readPlan)
  }
  handle.register = (name: unknown, email: unknown, password: unknown) => {
    notWhileBusy()
    return sync.enter('/api/register', { name: String(name), email: String(email), password: String(password) }).then(readPlan)
  }
  handle.logout = () => {
    notWhileBusy()
    stopJobs()
    return sync.logout().then(readPlan)
  }
  handle.deleteAccount = (password: unknown) => {
    notWhileBusy()
    return sync.deleteAccount(String(password)).then(readPlan)
  }
  handle.syncNow = () => sync.run()
  handle.getPlan = async (look: unknown) => {
    if (look === true) await readPlan()
    return pro.plan
  }
  handle.textReady = () => ({ text: canMakeText(), voices: voiceKey.from() !== 'none' || ai.usesPro('speech') })
  handle.setPrivate = (id: string, on: unknown) => {
    store.update(id, (m) => void (m.private = on === true))
    pushMeetings()
  }
  handle.keyFrom = (service: unknown) => (service === 'elevenlabs' ? voiceKey : key).from()
  handle.saveKey = async (value: unknown, service: unknown) => {
    const clean = String(value).trim()
    if (!clean) throw new Error('Paste the key first.')
    if (service === 'elevenlabs') {
      await eleven.checkKey(clean)
      return voiceKey.save(clean)
    }
    await groq.checkKey(clean)
    key.save(clean)
  }
  handle.removeKey = (service: unknown) => {
    if (service === 'elevenlabs') {
      voices.stopAll()
      return voiceKey.remove()
    }
    key.remove()
    stopJobs()
  }
  handle.importBegin = (basis: unknown, name: unknown, from?: { app: string; startedAt: number }) => {
    if (!isBasis(basis)) throw new Error('Consent is required before adding a recording')
    if (importer.id) throw new Error('Another file is still being added.')
    const title = String(name).replace(/\.[^.]{1,5}$/, '').trim().slice(0, 120) || 'Uploaded file'
    const m = store.create(from?.app ?? 'File', makeConsent(basis, null), from && !store.exists(String(from.startedAt)) ? from.startedAt : Date.now(), title)
    importer.begin(m)
    consentLog.add('confirmed', m.id, { basis })
    pushMeetings()
    return m.id
  }
  handle.importAudio = (id: string, samples: unknown) => {
    if (samples instanceof ArrayBuffer) importer.write(id, samples)
  }
  handle.importEnd = (id: string) => {
    importer.finish(id)
    consentLog.add('file added', id)
    if (canMakeText()) transcriber.add(id)
    pushMeetings()
  }
  handle.importCancel = () => {
    importer.cancel()
    pushMeetings()
  }
  handle.rename = (id: string, title: string) => {
    const clean = String(title).trim().slice(0, 120)
    if (clean) store.update(id, (m) => void (m.title = clean))
    pushMeetings()
  }
  return handle
}
