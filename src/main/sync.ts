import { createHash } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Account, ChatTurn, Decision, MeetingDetail, Prompt, Task, User } from '../shared/types'
import { mergePrompts, type Prompts } from './prompts'
import type { Store } from './store'

export interface SavedLogin {
  /** Empty when the server asked for a new login. */
  token: string
  user: User
}
interface LoginBox {
  get(): SavedLogin | null
  set(login: SavedLogin | null): void
}
/** What was last the same here and on the server. */
interface Known {
  meetings: Record<string, { rev: number; hash: string }>
  /** Deleted here, still to be deleted on the server. */
  gone: string[]
}

class ServerError extends Error {
  constructor(readonly code: number, message: string, readonly retryAfter?: number) {
    super(message)
  }
}

/** Everything except what is only about this laptop. */
function content(m: MeetingDetail): MeetingDetail {
  const { ownerId: _o, private: _p, soundRemovedAt: _s, ...rest } = m
  return rest
}
const hashOf = (m: MeetingDetail): string => createHash('sha256').update(JSON.stringify(content(m))).digest('hex')

/** Both laptops changed the same meeting: keep the server's, plus corrections made only here. */
export function merge(here: MeetingDetail, there: MeetingDetail): MeetingDetail {
  const segments = there.segments.map((s) => {
    const mine = here.segments.find((x) => x.source === s.source && x.start === s.start)
    const line = mine?.original !== undefined && s.original === undefined ? { ...s, text: mine.text, original: mine.original } : s
    return mine?.speaker && !s.speaker ? { ...line, speaker: mine.speaker } : line
  })
  const all = new Map<string, Decision>((there.decisions ?? []).map((d) => [d.id, d]))
  for (const d of here.decisions ?? []) {
    const other = all.get(d.id)
    if (other ? d.updatedAt > other.updatedAt : d.verifiedAt || !there.decisionsKey) all.set(d.id, d)
  }
  const decisions = [...all.values()].sort((a, b) => a.proposal.start - b.proposal.start)
  const decisionsKey = there.decisionsKey ?? here.decisionsKey
  const tasks = new Map<string, Task>((there.tasks ?? []).map((t) => [t.id, t]))
  for (const t of here.tasks ?? []) {
    const other = tasks.get(t.id)
    if (other ? t.updatedAt > other.updatedAt : t.touchedAt || !there.notesKey) tasks.set(t.id, t)
  }
  const names = { ...here.speakers, ...there.speakers }
  const notes = there.notesKey ? there : here
  const chat = [...new Map<string, ChatTurn>([...(here.chat ?? []), ...(there.chat ?? [])].map((t) => [t.id, t])).values()].sort((a, b) => a.at - b.at)
  const extra = {
    ...(Object.keys(names).length ? { speakers: names } : {}),
    ...(tasks.size || there.tasks ? { tasks: [...tasks.values()].sort((a, b) => a.evidence.start - b.evidence.start) } : {}),
    ...(notes.notesKey ? { notesKey: notes.notesKey, points: notes.points } : {})
  }
  return { ...there, segments, chat, ...extra, ...(decisions.length || there.decisions ? { decisions } : {}), ...(decisionsKey ? { decisionsKey } : {}) }
}

export class Sync {
  private login: SavedLogin | null
  private known: Record<string, Known> = {}
  private running = false
  private again = false
  private timer: NodeJS.Timeout | undefined
  private state: Account['state'] = 'idle'
  private error: string | null = null
  private savedAt: number | null = null

  constructor(
    private store: Store,
    private box: LoginBox,
    private path: string,
    /** null: this version has no server. */
    private base: string | null,
    /** Text or decisions are still being made. */
    private busy: (id: string) => boolean,
    private changed: () => void,
    /** Something from the server arrived or went away. */
    private meetingsChanged: () => void,
    private prompts?: Prompts
  ) {
    this.login = base ? box.get() : null
    store.owner = this.login?.user.id ?? null
    try {
      this.known = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Known>
    } catch {
      // First use. Without it, everything is only compared again.
    }
  }

  account(): Account {
    return { available: this.base !== null, user: this.login?.user ?? null, state: this.login && !this.login.token ? 'login' : this.state, error: this.error, savedAt: this.savedAt }
  }

  private async call(method: string, path: string, body?: unknown, token = this.login?.token): Promise<Record<string, unknown>> {
    if (!this.base) throw new Error('Login is not available in this version yet.')
    const res = await fetch(this.base + path, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' } : {}) },
      body: body instanceof Uint8Array ? new Uint8Array(body) : body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(path.startsWith('/api/pro/') ? 600_000 : 60_000)
    }).catch(() => {
      throw new ServerError(0, 'Could not reach the RecallMeet server. Check your internet connection.')
    })
    const reply = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) throw new ServerError(res.status, typeof reply.error === 'string' ? reply.error : 'The server had a problem. Please try again.', typeof reply.retryAfter === 'number' ? reply.retryAfter : undefined)
    return reply
  }

  /** For everything else that belongs to the account. */
  async request(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    if (!this.login?.token) throw new ServerError(401, 'Please log in first.')
    return this.call(method, path, body)
  }

  /** A recording made by the notetaker. */
  async file(path: string): Promise<Blob> {
    if (!this.base || !this.login?.token) throw new ServerError(401, 'Please log in first.')
    const failed = (): never => {
      throw new ServerError(0, 'The recording could not be fetched. Please try again.')
    }
    const res = await fetch(this.base + path, { headers: { Authorization: `Bearer ${this.login.token}` }, signal: AbortSignal.timeout(600_000) }).catch(failed)
    if (!res.ok) throw new ServerError(res.status, String(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'The recording could not be fetched.'))
    return res.blob().catch(failed)
  }

  private set(login: SavedLogin | null): void {
    this.box.set(login)
    this.login = login
    this.store.owner = login?.user.id ?? null
    this.error = null
    this.savedAt = null
    this.state = 'idle'
    this.meetingsChanged()
    this.changed()
  }

  /** The address of Google's page. `port`: where this app waits for the answer; a page needs none. */
  async googlePage(verifier: string, port?: number): Promise<string> {
    return String((await this.call('POST', '/api/google/start', { challenge: createHash('sha256').update(verifier).digest('hex'), port }, '')).url)
  }

  async enter(path: '/api/login' | '/api/register' | '/api/google/finish', fields: Record<string, string>): Promise<void> {
    this.set((await this.call('POST', path, fields, '')) as unknown as SavedLogin)
    this.prompts?.adopt()
    this.schedule(0)
  }

  async logout(): Promise<void> {
    // Works offline too: the login on this laptop is gone either way.
    if (this.login?.token) await this.call('POST', '/api/logout').catch(() => {})
    this.set(null)
  }

  /** Removes everything on the server. What is on this laptop stays, and belongs to nobody. */
  async deleteAccount(password: string): Promise<void> {
    const id = this.login?.user.id
    if (!id) return
    await this.call('POST', '/api/delete-account', { password })
    for (const m of this.store.list()) this.store.update(m.id, (x) => void delete x.ownerId)
    delete this.known[id]
    this.save()
    this.set(null)
  }

  /** The user deleted a meeting here. */
  removed(id: string): void {
    if (!this.login) return
    this.mine().gone.push(id)
    this.save()
    this.schedule()
  }

  private mine(): Known {
    return (this.known[this.login!.user.id] ??= { meetings: {}, gone: [] })
  }

  private save(): void {
    writeFileSync(this.path + '.tmp', JSON.stringify(this.known))
    renameSync(this.path + '.tmp', this.path)
  }

  /** Waits a little, so many small changes go out together. */
  schedule(ms = 3000): void {
    if (!this.login?.token) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.run(), ms)
  }

  stop(): void {
    clearTimeout(this.timer)
  }

  async run(): Promise<void> {
    if (!this.login?.token) return
    if (this.running) {
      this.again = true
      return
    }
    const user = this.login.user.id
    this.running = true
    this.again = false
    this.state = 'saving'
    this.changed()
    let next = 5 * 60_000
    try {
      await this.compare(user)
      this.state = 'idle'
      this.error = null
      this.savedAt = Date.now()
    } catch (e) {
      const code = e instanceof ServerError ? e.code : -1
      this.state = code === 0 ? 'offline' : 'error'
      this.error = (e as Error).message
      next = 60_000
      if (code === 409) {
        // Another laptop was faster. Look again.
        this.state = 'saving'
        this.error = null
        next = 1000
      }
      if (code === 401 && this.login?.user.id === user) {
        this.login = { ...this.login, token: '' }
        this.box.set(this.login)
      }
    }
    this.running = false
    this.changed()
    this.schedule(this.again ? 500 : next)
  }

  private async compare(user: string): Promise<void> {
    const same = (): boolean => this.login?.user.id === user
    const server = new Map(((await this.call('GET', '/api/meetings')).meetings as { id: string; rev: number; deleted: boolean }[]).map((r) => [r.id, r]))
    if (!same()) return
    const known = this.mine()
    for (const id of [...known.gone]) {
      const r = server.get(id)
      if (r && !r.deleted) await this.call('DELETE', `/api/meetings/${id}`)
      server.delete(id)
      delete known.meetings[id]
      known.gone = known.gone.filter((x) => x !== id)
      this.save()
      if (!same()) return
    }
    const ids = new Set([...this.store.list().map((m) => m.id), ...server.keys()])
    for (const id of ids) {
      await this.one(id, server.get(id), known)
      if (!same()) return
    }
    if (!this.prompts) return
    const p = (await this.call('GET', '/api/prompts')) as unknown as { rev: number; prompts: Prompt[] }
    if (!same()) return
    const here = JSON.stringify(this.prompts.all())
    const both = mergePrompts(p.prompts, this.prompts.all())
    if (JSON.stringify(both) !== here) {
      this.prompts.replace(both)
      this.meetingsChanged()
    }
    if (JSON.stringify(both) !== JSON.stringify(p.prompts)) await this.call('PUT', '/api/prompts', { base: p.rev, prompts: both })
  }

  private async one(id: string, r: { rev: number; deleted: boolean } | undefined, known: Known): Promise<void> {
    const url = `/api/meetings/${id}`
    const user = this.login!.user.id
    const m = this.store.get(id)
    if (known.gone.includes(id) || (!m && this.store.hidden(id))) return
    // Goes up once the text is complete.
    if (m && (m.status !== 'done' || m.pending.length || m.textUntil || this.busy(id))) return
    const remember = (rev: number, hash: string): void => {
      known.meetings[id] = { rev, hash }
      this.save()
    }
    const hash = m && hashOf(m)
    const old = known.meetings[id]
    if (m?.private) {
      if (r && !r.deleted) await this.call('DELETE', url)
      if (old) {
        delete known.meetings[id]
        this.save()
      }
      return
    }
    const put = async (meeting: MeetingDetail, base: number): Promise<void> => {
      const { rev } = await this.call('PUT', url, { meeting: content(meeting), base })
      remember(rev as number, hashOf(meeting))
      if (!meeting.ownerId) this.store.update(id, (x) => void (x.ownerId = user))
    }
    /** Nothing was changed here while we were waiting for the server. */
    const still = (): boolean => {
      const now = this.store.get(id)
      if (this.login?.user.id === user && (now ? hashOf(now) : null) === (hash ?? null)) return true
      this.again = true
      return false
    }
    if (!r) {
      if (m) await put(m, 0)
      return
    }
    if (r.deleted) {
      if (m && !old) await put(m, r.rev)
      else if (m) {
        this.store.remove(id)
        this.meetingsChanged()
      }
      if (old && !m) return
      if (old) {
        delete known.meetings[id]
        this.save()
      }
      return
    }
    if (m && old?.rev === r.rev) {
      if (old.hash !== hash) await put(m, r.rev)
      return
    }
    const got = await this.call('GET', url)
    const there = got.meeting as MeetingDetail
    if (there.id !== id || !still()) return
    const local = m?.soundRemovedAt ? { soundRemovedAt: m.soundRemovedAt } : {}
    if (!m || old?.hash === hash || hashOf(there) === hash) {
      this.store.save({ ...there, ...local, ownerId: user })
      remember(got.rev as number, hashOf(there))
    } else {
      const both = { ...merge(m, there), ...local, ownerId: user }
      this.store.save(both)
      // Not the same as the server yet, so it goes up in the next step.
      remember(got.rev as number, hashOf(there))
      if (hashOf(both) !== hashOf(there)) await put(both, got.rev as number)
    }
    this.meetingsChanged()
  }
}
