import { Buffer } from 'buffer/'
import { actions } from '../main/actions'
import { readFile } from '../main/audio'
import { ConsentLog, isBasis, makeConsent, notice, type StoppedBy } from '../main/consent'
import { DecisionBook } from '../main/decisions'
import { Groq } from '../main/groq'
import { Importer } from '../main/importer'
import { NoteBook } from '../main/notes'
import { AnyAi, FreeAi, ProAi } from '../main/pro'
import { Prompts } from '../main/prompts'
import { Recorder } from '../main/recorder'
import { Safe } from '../main/safe'
import { SettingsFile } from '../main/settings'
import { KEEP_DAYS, Sound } from '../main/sound'
import { Store } from '../main/store'
import { Sync, type SavedLogin } from '../main/sync'
import { Transcriber } from '../main/transcriber'
import { ElevenLabs, Voices } from '../main/voices'
import type { BotView, CalendarEvent } from '../shared/links'
import type { Api, LiveState, PhoneApi } from '../shared/types'
import { startMic, stopMic } from './capture'
import { confirmBox } from './confirm'
import { disk } from './disk'
import { fileUrl, native } from './native'

const STALL_MS = 10_000
/** Seconds of sound and where they are in an encrypted file: a mark of 4, then blocks of one second. */
const place = (seconds: number): number => 4 + Math.floor(seconds) * 32_028

/** One small secret in an encrypted file. */
class Secret<T> {
  constructor(private safe: Safe, private path: string) {}
  get(): T | null {
    try {
      return this.safe.readText(this.path) as T
    } catch {
      return null
    }
  }
  set(value: T | null): void {
    if (value === null) disk.remove(this.path)
    else this.safe.saveText(this.path, value)
  }
}
const keyBox = (s: Secret<string>) => ({ get: () => s.get(), from: () => (s.get() ? ('saved' as const) : ('none' as const)), save: (k: string) => s.set(k), remove: () => s.set(null) })

/** Runs the same code as the laptop's main process, inside the phone app. Gives what the screens call. */
export function phoneApi(secret: Uint8Array, urls: { server: string | null; groq?: string; elevenlabs?: string }, site?: PhoneApi['site']): Api {
  const safe = new Safe(Buffer.from(secret) as unknown as globalThis.Buffer)
  const settings = new SettingsFile('settings.json')
  const store = new Store('meetings', safe)
  store.bring = (path, from = 0, to = Infinity) => disk.bring(path, place(from), to === Infinity ? to : place(to + 1))
  store.recover()

  let recorder: Recorder | null = null
  let startedAt = 0
  let lastSound = 0
  let restarting = false
  let error: string | null = null
  let noticeCopiedAt: number | null = null
  const onLive = new Set<(s: LiveState) => void>()
  const onMeetings = new Set<() => void>()
  const live = (): LiveState => ({ recordingId: recorder?.meeting.id ?? null, app: recorder?.meeting.app ?? '', startedAt: recorder ? startedAt : 0, suggestion: null, askEnd: false, error })
  const pushLive = (): void => onLive.forEach((f) => f(live()))
  // Many changes at once are shown once.
  let drawing = false
  const refresh = (): void => {
    if (drawing) return
    drawing = true
    setTimeout(() => {
      drawing = false
      onMeetings.forEach((f) => f())
    }, 30)
  }
  const pushMeetings = (): void => {
    refresh()
    sync.schedule()
    sound.schedule()
  }

  const key = keyBox(new Secret<string>(safe, 'groq-key.bin'))
  const voiceKey = keyBox(new Secret<string>(safe, 'elevenlabs-key.bin'))
  const calendarAt = new Secret<string>(safe, 'calendar.bin')
  const groq = new Groq(() => (settings.value.makeText ? key.get() : null), () => settings.value.language, undefined, urls.groq)
  const pro = new ProAi({ request: (...a) => sync.request(...a) }, () => settings.value.language, refresh, () => goOn())
  const free = new FreeAi({ request: (...a) => sync.request(...a) }, pro, () => settings.value.language)
  const ai = new AnyAi(groq, pro, free, () => settings.value.makeText, () => settings.value.usePro, () => key.from() !== 'none')
  const canMakeText = (): boolean => ai.ready
  const services = (): string[] => (ai.usesPro('speech') || ai.usesPro('chat') ? [...new Set([...pro.plan!.services, ...(key.from() === 'none' ? [] : ['Groq'])])] : ['Groq'])
  const busy = (): boolean => recorder !== null
  const textComplete = (id: string): void => {
    const m = store.get(id)
    if (canMakeText() && m?.segments.length && !m.pending.length && m.consent.basis !== 'solo') decisions.add(id)
  }
  const importer = new Importer(store)
  const transcriber: Transcriber = new Transcriber(store, ai, busy, pushMeetings, textComplete)
  const decisions: DecisionBook = new DecisionBook(store, ai, busy, pushMeetings, (id) => notes.add(id))
  const notes: NoteBook = new NoteBook(store, ai, busy, pushMeetings)
  const eleven = new ElevenLabs(() => voiceKey.get(), urls.elevenlabs)
  const voices: Voices = new Voices(store, { words: (s) => (ai.usesPro('speech') ? pro : eleven).words(s) }, busy, pushMeetings)
  const prompts = new Prompts('prompts.json', () => store.owner, pushMeetings, safe)
  const consentLog = new ConsentLog('consent-log.jsonl')
  const sync: Sync = new Sync(store, new Secret<SavedLogin>(safe, 'login.bin'), 'sync.json', urls.server, (id) => !!transcriber.job(id) || !!decisions.job(id) || !!notes.job(id) || !!voices.job(id), refresh, refresh, prompts)
  const sound: Sound = new Sound(store, () => busy() || importer.id !== null, (id) => !!transcriber.job(id) || !!voices.job(id), (id) => window.recallCompress(id), refresh, (id) => consentLog.add('old sound removed', id))
  /** With a paid plan in use, what waited for it goes on. */
  const goOn = (): void => {
    if (ai.usesPro('speech') || ai.usesPro('chat')) for (const j of [transcriber, decisions, notes]) j.retry()
  }
  const readPlan = async (): Promise<void> => {
    if (!sync.account().user || sync.account().state === 'login') return pro.set(null)
    await pro.refresh().catch(() => {})
  }
  const stopJobs = (): void => [transcriber, decisions, notes, voices].forEach((j) => j.stopAll())
  const copy = (text: string): void => void navigator.clipboard.writeText(text).catch(() => {})

  disk.failed = () => {
    error = 'The phone could not save. Free some storage. RecallMeet keeps trying.'
    if (recorder) stop('error')
    pushLive()
  }

  const heard = (pcm: Float32Array): void => {
    if (!recorder) return
    lastSound = Date.now()
    try {
      recorder.feed(pcm, new Float32Array(pcm.length))
    } catch (e) {
      stop('error')
      error = `Recording stopped: ${(e as Error).message}`
      pushLive()
    }
  }
  const restart = async (): Promise<void> => {
    if (!recorder || restarting) return
    restarting = true
    lastSound = Date.now()
    try {
      await startMic(heard, () => void restart())
      error = 'The phone stopped the microphone for a moment, so some sound is missing. Keep RecallMeet open while recording.'
    } catch {
      error = 'Sound was lost. Trying again...'
    }
    restarting = false
    if (recorder) pushLive()
    else stopMic()
  }

  async function start(basis: 'everyone' | 'solo'): Promise<void> {
    if (recorder) return
    if (!isBasis(basis) || !settings.value.consentAccepted) throw new Error('Consent is required before recording')
    error = null
    startedAt = 0
    const meeting = store.create('Phone', makeConsent(basis, noticeCopiedAt))
    noticeCopiedAt = null
    meeting.title = basis === 'solo' ? 'Voice note' : 'Class or meeting'
    store.save(meeting)
    consentLog.add('confirmed', meeting.id, { basis })
    // One microphone hears everyone, so nobody is marked as "You".
    recorder = new Recorder(meeting, store, ai, false, (id, problem) => {
      if (problem && canMakeText()) transcriber.fail(id, problem)
      else if (transcriber.job(id)) transcriber.forget(id)
      else pushMeetings()
    })
    lastSound = Date.now()
    pushLive()
    pushMeetings()
    try {
      await startMic(heard, () => void restart())
      await native?.startRecording()
      if (recorder?.meeting.id !== meeting.id) return stopMic()
      startedAt = Date.now()
      consentLog.add('started', meeting.id, { basis })
    } catch (e) {
      if (recorder?.meeting.id !== meeting.id) return
      stop('error')
      store.remove(meeting.id)
      error = `Could not start recording: ${(e as Error).message}`
      pushMeetings()
    }
    pushLive()
  }

  function stop(by: StoppedBy): void {
    const r = recorder
    if (!r) return
    consentLog.add('stopped', r.meeting.id, { by })
    recorder = null
    stopMic()
    void native?.stopRecording().catch(() => {})
    if (by === 'objection') r.discard()
    void r.stop().then(() => {
      if (store.get(r.meeting.id)?.pending.length && canMakeText()) transcriber.add(r.meeting.id)
      else {
        transcriber.forget(r.meeting.id)
        textComplete(r.meeting.id)
      }
      for (const j of [transcriber, decisions, notes, voices]) void j.next()
    })
    void disk.flush()
    pushLive()
    pushMeetings()
  }

  const shared = actions({
    store, key, voiceKey, groq, eleven, pro, ai, importer, transcriber, decisions, notes, voices, prompts, consentLog, sync,
    recordingId: () => recorder?.meeting.id ?? null, canMakeText, copy, stopJobs, readPlan, pushMeetings,
    notWhileBusy: () => {
      if (recorder || importer.id) throw new Error('Wait until the recording or file is finished.')
    }
  })
  /** The page leaves for Google and comes back with a code. The secret for it waits here. */
  const googleDone = async (q: URLSearchParams): Promise<void> => {
    const [code, problem, verifier] = [q.get('google'), q.get('google_error'), localStorage.getItem('recall-google')]
    if (!code && !problem) return
    localStorage.removeItem('recall-google')
    try {
      if (!code || !verifier) throw new Error(problem === 'cancelled' ? 'You stopped the Google sign-in.' : 'Google did not confirm the sign-in. Please try again.')
      await sync.enter('/api/google/finish', { code, verifier })
      await readPlan()
    } catch (e) {
      error = (e as Error).message
      pushLive()
    }
    refresh()
  }
  const notHere = async (): Promise<never> => {
    throw new Error('This works only in the laptop app.')
  }

  const own = {
    getSettings: () => settings.value,
    saveSettings: (patch: object) => {
      const { keepSoundDays: _k, autoMode: _a, openAtLogin: _o, ...rest } = patch as Record<string, unknown>
      const { usePro } = settings.value
      const s = settings.save(rest)
      if (!s.makeText) stopJobs()
      if (s.usePro && !usePro) goOn()
      refresh()
      return s
    },
    getLive: live,
    start,
    stop: () => stop('window'),
    withdraw: () => {
      const id = recorder?.meeting.id
      if (!id) return
      stop('objection')
      store.remove(id)
      consentLog.add('withdrawn', id)
      pushMeetings()
    },
    copyNotice: () => {
      copy(notice(services()))
      noticeCopiedAt = Date.now()
    },
    keepGoing: () => {},
    dismissSuggestion: () => {},
    openMain: () => {},
    signInGoogle: async () => {
      if (recorder || importer.id) throw new Error('Wait until the recording or file is finished.')
      const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
      const url = new URL(await sync.googlePage(verifier))
      if (url.origin !== 'https://accounts.google.com' && !urls.groq) throw new Error('The Google page looks wrong, so it was not opened.')
      localStorage.setItem('recall-google', verifier)
      await disk.flush()
      // Android opens this in the browser, because it is not our own address.
      location.href = url.href
    },
    buyPlan: !site ? notHere : async (plan: string) => {
      // Opened before the server answers, or the browser would block it as a pop-up.
      const tab = window.open('', '_blank')
      if (!tab) throw new Error('Your browser blocked the payment page. Allow pop-ups for this site and try again.')
      try {
        const url = new URL(String((await sync.request('POST', '/api/buy', { plan })).url))
        // Only Razorpay's own pages, whatever the server says.
        if (url.protocol !== 'https:' || !/^(rzp\.io|([\w-]+\.)?razorpay\.com)$/.test(url.hostname)) throw new Error('The payment page looks wrong, so it was not opened.')
        tab.opener = null
        tab.location.href = url.href
      } catch (e) {
        tab.close()
        throw e
      }
    },
    saveBackup: notHere,
    restoreBackup: notHere,
    setKeepSound: async (days: number) => {
      if (!KEEP_DAYS.includes(days)) return settings.value
      const n = sound.old(days).length
      if (n && !(await confirmBox(`Remove the sound of ${n} old ${n === 1 ? 'meeting' : 'meetings'} now?`, `They are older than ${days} days. Their transcripts and decisions stay. The sound cannot be brought back.`, 'Remove sound'))) return settings.value
      settings.save({ keepSoundDays: days })
      sound.sweep(days)
      return settings.value
    },
    readSound: async (id: string, at: number) => {
      if (store.soundFile(id) === 'wav') await store.bring(store.audioPath(id), at, at + 10)
      return sound.read(id, at)
    },
    saveSound: (id: string, data: ArrayBuffer) => sound.save(id, data),
    remove: async (id: string) => {
      const m = store.get(id)
      if (!m || recorder?.meeting.id === id || importer.id === id) return false
      if (!(await confirmBox(`Delete "${m.title}"?`, sync.account().user && !m.private ? 'It is removed for good, here and from your account and your other devices.' : 'The recording is removed from this phone for good.', 'Delete'))) return false
      for (const j of [transcriber, decisions, notes, voices]) j.forget(id)
      store.remove(id)
      sync.removed(id)
      consentLog.add('deleted', id)
      pushMeetings()
      return true
    }
  }

  const later = Object.fromEntries(Object.entries({ ...shared, ...own }).map(([name, fn]) => [name, async (...a: unknown[]) => (fn as (...a: unknown[]) => unknown)(...a)])) as unknown as Api
  const onShared = new Set<(what: { file?: File; text?: string }) => void>()
  const takeShared = async (): Promise<void> => {
    const s = await native!.takeShared()
    if (s.text?.startsWith('app.recallmeet.phone://signin?')) return googleDone(new URLSearchParams(s.text.split('?')[1]))
    // The page reads the copy at once; the next share replaces it.
    const what = s.path ? { file: new File([await (await fetch(fileUrl(s.path))).blob()], s.name ?? 'Shared file', { type: s.type }) } : s.text ? { text: s.text } : null
    if (what) onShared.forEach((f) => f(what))
  }

  setInterval(() => {
    if (recorder && startedAt && Date.now() - lastSound > STALL_MS) void restart()
  }, 3000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void disk.flush()
    else {
      sync.schedule(0)
      void readPlan()
    }
  })
  sync.schedule()
  sound.schedule()
  sound.sweep(settings.value.keepSoundDays)
  const came = new URLSearchParams(location.search)
  if (came.has('google') || came.has('google_error')) {
    history.replaceState(null, '', location.pathname)
    void googleDone(came)
  } else void readPlan()
  setInterval(() => void readPlan(), 600_000)

  return {
    ...later,
    sendAudio: () => {},
    captureFailed: () => {},
    onLive: (cb) => (onLive.add(cb), () => void onLive.delete(cb)),
    onMeetings: (cb) => (onMeetings.add(cb), () => void onMeetings.delete(cb)),
    onAskConsent: () => () => {},
    phone: {
      site,
      soundUrl: async (id, kind) => {
        const path = kind === 'webm' ? store.smallPath(id) : store.audioPath(id)
        await store.bring(path)
        return URL.createObjectURL(new Blob([new Uint8Array(readFile(path, safe))], { type: `audio/${kind}` })) + `#${id}`
      },
      onShared: (cb) => {
        onShared.add(cb)
        if (native) {
          void takeShared().catch(() => {})
          void native.addListener('shared', () => void takeShared().catch(() => {}))
        }
        return () => void onShared.delete(cb)
      },
      bots: async () => (await sync.request('GET', '/api/bots')) as unknown as { ready: boolean; secondsLeft: number; bots: BotView[] },
      sendBot: async (ask) => (await sync.request('POST', '/api/bots', ask)) as unknown as BotView,
      removeBot: async (id) => void (await sync.request('DELETE', `/api/bots/${id}`)),
      botSound: async (id, title) => new File([await sync.file(`/api/bots/${id}/sound`)], `${title}.mp3`, { type: 'audio/mpeg' }),
      calendar: async () => {
        const address = calendarAt.get()
        return { set: !!address, events: address ? ((await sync.request('POST', '/api/calendar', { address })).events as CalendarEvent[]) : [] }
      },
      setCalendar: async (address) => {
        // Checked first, so a wrong address is noticed now.
        if (address) await sync.request('POST', '/api/calendar', { address })
        calendarAt.set(address)
      }
    }
  }
}
