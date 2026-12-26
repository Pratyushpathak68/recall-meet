import type { Plan, Source } from '../shared/types'
import { AiError, toSegments, type Groq, type Heard } from './groq'
import type { Sound, Word } from './voices'

export type Speech = Pick<Groq, 'transcribe' | 'requestsLeft'>
export type Mind = Pick<Groq, 'chat'>
export type Ai = Speech & Mind

/** What Pro needs from the login. */
export interface ServerLine {
  request(method: string, path: string, body?: unknown): Promise<Record<string, unknown>>
}

/** Speech and AI through our server. The services' keys are only there. */
export class ProAi implements Ai {
  /** No daily limit, so text comes quickly. */
  requestsLeft = null
  plan: Plan | null = null
  /** The server said that nothing is left. Not enough for one more piece counts too. */
  private over = new Set<'speech' | 'chat'>()

  constructor(private server: ServerLine, private language: () => string, private changed: () => void, /** A new paid period began. */ private began: () => void = () => {}) {}

  async refresh(): Promise<Plan | null> {
    this.set((await this.server.request('GET', '/api/plan')) as unknown as Plan | null)
    return this.plan
  }

  set(plan: Plan | null): void {
    const before = JSON.stringify(this.plan)
    const fresh = plan?.pro?.until !== this.plan?.pro?.until
    if (fresh) this.over.clear()
    this.plan = plan
    if (JSON.stringify(plan) !== before) this.changed()
    if (fresh && plan?.pro) this.began()
  }

  can(what: 'speech' | 'chat'): boolean {
    const p = this.plan?.pro
    return !!p && !this.over.has(what) && p.until > Date.now() && (what === 'speech' ? p.secondsLeft >= 1 : p.requestsLeft >= 1)
  }

  private async ask(path: string, body: unknown, what?: 'speech' | 'chat'): Promise<Record<string, unknown>> {
    try {
      return await this.server.request('POST', path, body)
    } catch (e) {
      const { code, retryAfter } = e as { code?: number; retryAfter?: number }
      // The plan ended or is used up: look again, so the user's own key takes over.
      if (code === 402) {
        if (what) this.over.add(what)
        await this.refresh().catch(() => {})
        throw new AiError((e as Error).message, what ? 60 : null)
      }
      throw new AiError((e as Error).message, retryAfter ?? (code === 0 || (code ?? 0) >= 500 ? 60 : null))
    }
  }

  async transcribe(pcm: Buffer, offset: number, source: Source): Promise<Heard> {
    const r = await this.ask(`/api/pro/speech?language=${this.language()}`, pcm, 'speech')
    const p = this.plan?.pro
    if (p) p.secondsLeft = Math.max(0, p.secondsLeft - pcm.length / 32_000)
    const lines = (Array.isArray(r.lines) ? r.lines : []) as { start: number; end: number; text: string }[]
    return { segments: lines.map((l) => ({ source, start: offset + l.start, end: offset + l.end, text: l.text })), language: typeof r.language === 'string' ? r.language : null }
  }

  async chat(system: string, user: string, opts: { json?: boolean; maxTokens?: number; effort?: 'low' | 'medium' } = {}): Promise<string> {
    const r = await this.ask('/api/pro/chat', { system, user, json: opts.json, maxTokens: opts.maxTokens, effort: opts.effort }, 'chat')
    const p = this.plan?.pro
    if (p) p.requestsLeft = Math.max(0, p.requestsLeft - 1)
    return String(r.text ?? '')
  }

  async words(s: Sound): Promise<Word[]> {
    const r = await this.ask(`/api/pro/voices?kind=${s.kind}&seconds=${Math.max(1, s.seconds)}`, s.data)
    await this.refresh().catch(() => {})
    return (Array.isArray(r.words) ? r.words : []) as Word[]
  }
}

/** Free text and AI with our server's Groq key, for everyone with a login. The key never comes to the app. */
export class FreeAi implements Ai {
  /** All users share one key's requests, so sound goes in longer parts. */
  requestsLeft: number | null = 60

  constructor(private server: ServerLine, private pro: ProAi, private language: () => string, private sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {}

  get ready(): boolean {
    return !!this.pro.plan?.free
  }

  /** Short waits happen here, so a question does not fail because of them. */
  private async ask(path: string, body: unknown): Promise<Record<string, unknown>> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.server.request('POST', path, body)
      } catch (e) {
        const { code = 0, retryAfter } = e as { code?: number; retryAfter?: number }
        if (code === 503 && retryAfter && retryAfter <= 70 && attempt < 3) {
          await this.sleep(retryAfter * 1000 + 500)
          continue
        }
        // The free day or the free days are over: read it, so the app can show the plans.
        if (code === 402 || code === 429) await this.pro.refresh().catch(() => {})
        throw new AiError((e as Error).message, retryAfter ?? (code === 0 || code >= 500 ? 60 : null))
      }
    }
  }

  async transcribe(pcm: Buffer, offset: number, source: Source): Promise<Heard> {
    const r = await this.ask(`/api/free/speech?language=${this.language()}`, pcm)
    this.requestsLeft = Math.min(60, Number(r.left) || 0)
    const free = this.pro.plan?.free
    if (free) free.secondsLeft = Math.max(0, free.secondsLeft - pcm.length / 32_000)
    return { segments: toSegments(r, offset, source), language: typeof r.language === 'string' ? r.language.toLowerCase() : null }
  }

  async chat(system: string, user: string, opts: { json?: boolean; maxTokens?: number; effort?: 'low' | 'medium' } = {}): Promise<string> {
    const r = await this.ask('/api/free/chat', { system, user, json: opts.json, maxTokens: opts.maxTokens, effort: opts.effort })
    const free = this.pro.plan?.free
    if (free) free.requestsLeft = Math.max(0, free.requestsLeft - 1)
    return String(r.text ?? '')
  }
}

/** Uses Pro when the user has it and turned it on, then the user's own Groq key, then the free day of our server. */
export class AnyAi implements Ai {
  constructor(private own: Groq, private pro: ProAi, private free: FreeAi, private textOn: () => boolean, private wanted: () => boolean, private ownKey: () => boolean) {}

  /** Something can make text. With an empty free day the work waits for the next one. */
  get ready(): boolean {
    return this.textOn() && (this.ownKey() || this.pro.can('speech') && this.wanted() || this.free.ready)
  }

  usesPro(what: 'speech' | 'chat'): boolean {
    return this.textOn() && this.wanted() && this.pro.can(what)
  }

  get requestsLeft(): number | null {
    return this.usesPro('speech') ? null : this.orOwn().requestsLeft
  }

  private orOwn(): Ai {
    return this.textOn() && !this.ownKey() && this.free.ready ? this.free : this.own
  }

  transcribe: Ai['transcribe'] = async (...a) => (this.usesPro('speech') ? this.pro : this.orOwn()).transcribe(...a)
  chat: Ai['chat'] = async (...a) => (this.usesPro('chat') ? this.pro : this.orOwn()).chat(...a)
}
