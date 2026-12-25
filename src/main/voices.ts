import type { MeetingDetail, Segment } from '../shared/types'
import { nameOf } from '../shared/speakers'
import { readFile } from './audio'
import { namesKey } from './decisions'
import { claimTasks } from './notes'
import { AiError } from './groq'
import { Jobs } from './jobs'
import type { Store } from './store'

const BASE = 'https://api.elevenlabs.io/v1'

export interface Sound {
  data: Buffer
  kind: 'wav' | 'webm'
  seconds: number
}

export interface Word {
  start: number
  end: number
  speaker: string
}

/** ElevenLabs: only used to hear which lines belong to the same person. Its text is not kept. */
export class ElevenLabs {
  constructor(private key: () => string | null, private base = BASE) {}

  private async call(form: FormData, key: string | null): Promise<Response> {
    if (!key) throw new AiError('Telling voices apart comes with a paid plan. See Plans.')
    form.append('model_id', 'scribe_v3')
    try {
      return await fetch(`${this.base}/speech-to-text`, { method: 'POST', headers: { 'xi-api-key': key }, body: form, signal: AbortSignal.timeout(900_000) })
    } catch {
      throw new AiError('Could not reach ElevenLabs. Check your internet connection.', 60)
    }
  }

  private async problem(res: Response): Promise<AiError> {
    const why = await res.text().catch(() => '')
    if (/quota|credit/i.test(why)) return new AiError('Your free ElevenLabs hours are used up. You can still name the speakers by hand.')
    if (/permission/i.test(why)) return new AiError('This ElevenLabs key may not use Speech to Text. Allow that for the key on elevenlabs.io.')
    if (res.status === 401) return new AiError('ElevenLabs did not accept this key. Check it in Settings.')
    if (res.status === 429 || res.status >= 500) return new AiError('ElevenLabs is busy.', 120)
    return new AiError(`ElevenLabs returned an error (${res.status}).`)
  }

  /** Asks without a sound: a good key gets "no file", so this costs nothing. */
  async checkKey(key: string): Promise<void> {
    const res = await this.call(new FormData(), key)
    if (res.status !== 400 && res.status !== 422) throw await this.problem(res)
  }

  async words(sound: Sound): Promise<Word[]> {
    const form = new FormData()
    form.append('diarize', 'true')
    form.append('tag_audio_events', 'false')
    form.append('timestamps_granularity', 'word')
    form.append('file', new Blob([new Uint8Array(sound.data)], { type: `audio/${sound.kind}` }), `sound.${sound.kind}`)
    const res = await this.call(form, this.key())
    if (!res.ok) throw await this.problem(res)
    const data = (await res.json()) as { words?: { type?: string; start?: number; end?: number; speaker_id?: string }[] }
    return (data.words ?? []).flatMap((w) => (w.type === 'word' && typeof w.start === 'number' && typeof w.end === 'number' && w.speaker_id ? [{ start: w.start, end: w.end, speaker: w.speaker_id }] : []))
  }
}

/** Gives each line of the others the voice that spoke most of it. Lines the user set by hand stay. */
export function assignVoices(segments: Segment[], words: Word[]): Segment[] {
  const heard = (s: Segment): Map<string, number> => {
    const t = new Map<string, number>()
    for (const w of words) {
      const sec = Math.min(s.end, w.end) - Math.max(s.start, w.start)
      if (sec > 0) t.set(w.speaker, (t.get(w.speaker) ?? 0) + sec)
    }
    return t
  }
  const top = (t: Map<string, number>): string | undefined => [...t].sort((a, b) => b[1] - a[1])[0]?.[0]
  // The saved sound has the user's voice too. Their lines come from the mic, so that voice is left out.
  const mine = new Map<string, number>()
  for (const s of segments) if (s.source === 'you') for (const [k, v] of heard(s)) mine.set(k, (mine.get(k) ?? 0) + v)
  const me = top(mine)
  const used = segments.flatMap((s) => (s.speaker?.startsWith('S') ? [Number(s.speaker.slice(1))] : []))
  let next = Math.max(0, ...used)
  const ids = new Map<string, string>()
  return segments.map((s) => {
    if (s.source === 'you' || s.speaker) return s
    const t = heard(s)
    if (me) t.delete(me)
    const voice = top(t)
    if (!voice) return s
    if (!ids.has(voice)) ids.set(voice, `S${++next}`)
    return { ...s, speaker: ids.get(voice) }
  })
}

export class Voices extends Jobs {
  constructor(private store: Store, private eleven: Pick<ElevenLabs, 'words'>, busy: () => boolean, changed: () => void) {
    super(busy, changed)
  }

  protected async work(id: string): Promise<boolean> {
    const file = this.store.soundFile(id)
    const meeting = this.store.get(id)
    if (!meeting || !file) throw new AiError('The sound of this meeting is not on this laptop.')
    const path = file === 'webm' ? this.store.smallPath(id) : this.store.audioPath(id)
    await this.store.bring(path)
    const words = await this.eleven.words({ data: readFile(path, this.store.safe), kind: file, seconds: meeting.duration })
    if (!this.active(id)) return true
    if (!words.length) throw new AiError('No voices were found in this sound.')
    this.store.update(id, (m) => {
      const ready = m.notesKey === namesKey(m)
      m.segments = assignVoices(m.segments, words)
      m.voicesAt = Date.now()
      if (ready) claimTasks(m)
    })
    return true
  }
}

/** Gives a speaker a name; an empty name takes it away. */
export function nameSpeaker(m: MeetingDetail, key: string, name: string): void {
  if (!/^(them|S\d{1,3})$/.test(key)) return
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40)
  const all = { ...m.speakers }
  const was = nameOf(m, key)
  const fresh = m.notesKey === namesKey(m)
  if (clean) all[key] = clean
  else delete all[key]
  m.speakers = all
  // The same person with another name: their tasks move along, and nothing has to be read again.
  if (!key.startsWith('S') || !fresh) return
  for (const t of m.tasks ?? []) if (t.owner === was) t.owner = nameOf(m, key)
  m.notesKey = namesKey(m)
}

/** Says who spoke one line. 'new' adds a speaker. */
export function setSpeaker(m: MeetingDetail, source: string, start: number, to: string): void {
  const s = m.segments.find((x) => x.source === source && x.start === start)
  if (!s || !/^(you|them|new|S\d{1,3})$/.test(to)) return
  if (to === 'new') s.speaker = `S${Math.max(0, ...m.segments.map((x) => (x.speaker?.startsWith('S') ? Number(x.speaker.slice(1)) : 0))) + 1}`
  else if (to === s.source) delete s.speaker
  else s.speaker = to
}
