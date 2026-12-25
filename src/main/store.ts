import { existsSync, mkdirSync, readdirSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Consent, Meeting, MeetingDetail, MeetingRow, Source } from '../shared/types'
import { HEADER, mergeRanges, wavSeconds } from './audio'
import type { Heard } from './groq'
import type { Safe } from './safe'
import { dropEcho } from './text'

const ID = /^\d{13}$/

function meta(m: MeetingDetail): Meeting {
  const { segments: _s, chat: _c, decisions: _d, decisionsBefore: _b, points: _p, tasks: _t, ...rest } = m
  return rest
}

export class Store {
  /** The logged-in account. Meetings of other accounts on this laptop are not shown. */
  owner: string | null = null
  /** Called before saved sound is read. A phone keeps sound out of memory, so there it is fetched first. Seconds; none: all of it. */
  bring: (path: string, from?: number, to?: number) => Promise<void> = async () => {}

  constructor(private root: string, readonly safe: Safe) {
    mkdirSync(root, { recursive: true })
  }

  private dir(id: string): string {
    if (!ID.test(id)) throw new Error('Bad meeting id')
    return join(this.root, id)
  }

  /** Where a meeting is, or would be. */
  folder(id: string): string {
    return this.dir(id)
  }

  /** Here, also when it belongs to another account. */
  exists(id: string): boolean {
    return existsSync(this.dir(id))
  }

  audioPath(id: string): string {
    return join(this.dir(id), 'audio.wav')
  }

  /** The Opus copy that replaces audio.wav once the text is complete. */
  smallPath(id: string): string {
    return join(this.dir(id), 'audio.webm')
  }

  soundFile(id: string): 'wav' | 'webm' | null {
    return existsSync(this.smallPath(id)) ? 'webm' : existsSync(this.audioPath(id)) ? 'wav' : null
  }

  micPath(id: string): string {
    return join(this.dir(id), 'you.wav')
  }

  create(app: string, consent: Consent, now = Date.now(), file?: string): MeetingDetail {
    const m: MeetingDetail = {
      id: String(now), title: file ?? (consent.basis === 'solo' ? 'Video recording' : `${app} meeting`), app, startedAt: now, duration: 0,
      status: file === undefined ? 'recording' : 'importing', pending: [], consent, segments: [], chat: [],
      ...(this.owner ? { ownerId: this.owner } : {})
    }
    mkdirSync(this.dir(m.id), { recursive: true })
    this.save(m)
    return m
  }

  save(m: MeetingDetail): void {
    mkdirSync(this.dir(m.id), { recursive: true })
    this.safe.saveText(join(this.dir(m.id), 'meeting.json'), m)
  }

  get(id: string): MeetingDetail | null {
    const m = this.read(id)
    return m && (m.ownerId === undefined || m.ownerId === this.owner) ? m : null
  }

  /** It is here, but belongs to another account. */
  hidden(id: string): boolean {
    return this.read(id) !== null && this.get(id) === null
  }

  private read(id: string): MeetingDetail | null {
    try {
      return this.safe.readText(join(this.dir(id), 'meeting.json')) as MeetingDetail
    } catch {
      return null
    }
  }

  update(id: string, change: (m: MeetingDetail) => void): MeetingDetail | null {
    const m = this.get(id)
    if (!m) return null
    change(m)
    this.save(m)
    return m
  }

  /** Adds new lines (if any) and applies the change, in one save. */
  addText(id: string, heard: Heard | null, change: (m: MeetingDetail) => void): void {
    this.update(id, (m) => {
      if (heard?.segments.length) {
        m.segments = dropEcho([...m.segments, ...heard.segments].sort((a, b) => a.start - b.start))
        if (heard.language) m.languages = [...new Set([...(m.languages ?? []), heard.language])]
      }
      change(m)
    })
  }

  /** The separate mic file is only needed while text is missing. */
  tidy(id: string): void {
    const m = this.get(id)
    if (m?.status === 'done' && !m.pending.length && !m.textUntil) rmSync(this.micPath(id), { force: true })
  }

  rows(): MeetingRow[] {
    return this.all().map((m) => ({ ...meta(m), answers: m.chat.length, audioBytes: this.audioBytes(m.id), soundFile: this.soundFile(m.id) }))
  }

  private audioBytes(id: string): number {
    return [this.audioPath(id), this.smallPath(id), this.micPath(id)].reduce((t, p) => t + (statSync(p, { throwIfNoEntry: false })?.size ?? 0), 0)
  }

  /** Newest first. */
  private all(): MeetingDetail[] {
    return readdirSync(this.root).filter((n) => ID.test(n)).sort().reverse().flatMap((id) => this.get(id) ?? [])
  }

  list(): Meeting[] {
    return this.all().map(meta)
  }

  /** Encrypts sound saved by an older version. */
  lockSound(id: string): void {
    for (const [path, skip] of [[this.audioPath(id), HEADER], [this.smallPath(id), 0], [this.micPath(id), HEADER]] as const) if (existsSync(path)) this.safe.lock(path, skip)
  }

  remove(id: string): void {
    rmSync(this.dir(id), { recursive: true, force: true })
  }

  /** Closes recordings that were cut off by a crash or a shutdown. */
  recover(): void {
    for (const id of readdirSync(this.root).filter((n) => ID.test(n))) {
      const meta = this.read(id)
      if (!meta) continue
      this.safe.lockText(join(this.dir(id), 'meeting.json'))
      this.owner = meta.ownerId ?? null
      if (meta.status === 'importing') {
        // Half a copy. The user's own file is untouched, so they can add it again.
        this.remove(meta.id)
        continue
      }
      if (meta.status !== 'recording' && !meta.textUntil) continue
      this.update(meta.id, (m) => {
        m.status = 'done'
        m.duration = existsSync(this.audioPath(m.id)) ? wavSeconds(this.audioPath(m.id), this.safe) : 0
        const until = Object.entries(m.textUntil ?? { them: 0 }) as [Source, number][]
        const rest = until.filter(([, t]) => m.duration - t > 0.5).map(([source, start]) => ({ source, start, end: m.duration }))
        m.pending = mergeRanges([...m.pending, ...rest])
        delete m.textUntil
      })
    }
    this.owner = null
  }
}
