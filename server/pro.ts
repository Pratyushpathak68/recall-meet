import { DAYS, FREE_DAY, OFFERS, TIERS, TRIAL_DAYS } from '../src/shared/tiers.ts'
import { randomUUID } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import type { Db } from 'mongodb'
import { Refused } from './refused.ts'

const DAY = 86_400_000
/** A payment page stays open this long. After it, a new one is made. */
const LINK_MINUTES = 60

export interface ProKeys {
  elevenlabs: string
  /** Empty: Groq answers instead. */
  recallAi: string
  groq: string
  razorpayId: string
  razorpaySecret: string
  /** Real money. Without it only Razorpay's test keys are accepted. */
  live: boolean
}
/** Our own stand-ins, for tests. */
export interface ProUrls { elevenlabs?: string; recallAi?: string; groq?: string; razorpay?: string }

/** One payment is one period of 30 days, and holds what was used in it. */
interface PaymentDoc {
  _id: string
  /** null: the account was deleted. The payment itself is kept for the books. */
  userId: string | null
  status: 'open' | 'paid' | 'closed'
  url: string
  tier: string
  /** What this payment gives. */
  maxSeconds: number
  maxRequests: number
  /** Seconds of the notetaker. Missing on payments from before it existed. */
  maxBot?: number
  bot?: number
  amount: number
  test: boolean
  createdAt: Date
  from?: Date
  until?: Date
  seconds: number
  requests: number
}

/** What one user used of the free day. */
interface FreeDoc {
  _id: string
  userId: string
  seconds: number
  requests: number
  expiresAt: Date
}

/** Days begin at midnight in India. */
const INDIA = 5.5 * 3_600_000
const today = (): string => new Date(Date.now() + INDIA).toISOString().slice(0, 10)
const untilTomorrow = (): number => Math.ceil((DAY - ((Date.now() + INDIA) % DAY)) / 1000)

export interface Plan {
  /** Payment is set up on this server. */
  canBuy: boolean
  /** Razorpay's test mode: no real money. */
  test: boolean
  days: number
  /** Prices in paise. */
  tiers: { id: string; name: string; price: number; hours: number; questions: number; bot: number }[]
  /** Who gets the sound and the text. */
  services: string[]
  /** Free text and AI for everyone with a login, with this server's Groq key. null: this server has none. */
  free: { seconds: number; requests: number; secondsLeft: number; requestsLeft: number; until: number } | null
  pro: { name: string; until: number; seconds: number; requests: number; secondsLeft: number; requestsLeft: number } | null
}

interface RawWord { type?: string; text?: string; start?: number; end?: number; speaker_id?: string }

export class Pro {
  private payments
  private days
  private users
  private free: { seconds: number; requests: number }
  private keys: ProKeys
  private urls: ProUrls
  private recallAi: Anthropic | null

  constructor(db: Db, keys: ProKeys, urls: ProUrls = {}, free: { seconds: number; requests: number } = FREE_DAY) {
    this.payments = db.collection<PaymentDoc>('payments')
    this.days = db.collection<FreeDoc>('freedays')
    this.users = db.collection<{ _id: string; createdAt: Date }>('users')
    this.free = free
    this.keys = keys
    this.urls = urls
    if (/^rzp_live_/.test(keys.razorpayId) && !keys.live) throw new Error('RAZORPAY_KEY_ID is a live key. Use a test key (rzp_test_...), or set RAZORPAY_LIVE=yes for real money.')
    this.recallAi = keys.recallAi ? new Anthropic({ apiKey: keys.recallAi, baseURL: urls.recallAi, timeout: 90_000, maxRetries: 1 }) : null
  }

  async prepare(): Promise<void> {
    await this.payments.createIndex({ userId: 1, status: 1 })
    await this.days.createIndex({ userId: 1 })
    await this.days.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  }

  /** When the free days of this account end. */
  private async trial(userId: string): Promise<number> {
    const user = await this.users.findOne({ _id: userId }, { projection: { createdAt: 1 } })
    return (user?.createdAt.getTime() ?? Date.now()) + TRIAL_DAYS * DAY
  }

  private get canBuy(): boolean {
    return !!(this.keys.razorpayId && this.keys.razorpaySecret && this.keys.elevenlabs && (this.keys.recallAi || this.keys.groq))
  }

  /** Test payments never count on a server that takes real money. */
  private get test(): boolean {
    return this.keys.razorpayId.startsWith('rzp_test_')
  }

  /** What runs now, the bigger plan first. Two can run together after a change to the bigger plan. */
  private now(userId: string): Promise<PaymentDoc[]> {
    const t = new Date()
    return this.payments.find({ userId, status: 'paid', test: this.test, from: { $lte: t }, until: { $gt: t } }, { sort: { maxSeconds: -1, until: 1 } }).toArray()
  }

  async plan(userId: string): Promise<Plan> {
    if (this.canBuy) await this.look(userId)
    const used = this.keys.groq ? await this.days.findOne({ _id: `${userId}/${today()}` }) : null
    const until = await this.trial(userId)
    const some = until > Date.now()
    const all = await this.now(userId)
    const last = all[0] && (await this.payments.findOne({ userId, status: 'paid', test: this.test }, { sort: { until: -1 } }))
    const sum = (f: (p: PaymentDoc) => number): number => Math.floor(all.reduce((t, p) => t + Math.max(0, f(p)), 0))
    return {
      canBuy: this.canBuy, test: this.test, days: DAYS,
      tiers: OFFERS,
      services: ['ElevenLabs', this.recallAi ? 'Claude (Anthropic)' : 'Groq'],
      free: this.keys.groq ? { ...this.free, until, secondsLeft: some ? Math.max(0, Math.floor(this.free.seconds - (used?.seconds ?? 0))) : 0, requestsLeft: some ? Math.max(0, this.free.requests - (used?.requests ?? 0)) : 0 } : null,
      pro: last ? {
        name: TIERS.find((t) => t.id === all[0].tier)?.name ?? 'Pro', until: last.until!.getTime(), seconds: sum((p) => p.maxSeconds), requests: sum((p) => p.maxRequests),
        secondsLeft: sum((p) => p.maxSeconds - p.seconds), requestsLeft: sum((p) => p.maxRequests - p.requests)
      } : null
    }
  }

  private async razorpay(path: string, body?: unknown): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.urls.razorpay ?? 'https://api.razorpay.com/v1'}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Basic ${Buffer.from(`${this.keys.razorpayId}:${this.keys.razorpaySecret}`).toString('base64')}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000)
    }).catch(() => null)
    if (!res?.ok) throw new Refused(502, res?.status === 401 ? 'Razorpay did not accept the keys of this server.' : 'The payment service is not answering. Please try again.')
    return (await res.json()) as Record<string, unknown>
  }

  /** The page where the user pays. We never see the card or the UPI PIN. */
  async buy(userId: string, id: string): Promise<{ url: string }> {
    const tier = TIERS.find((t) => t.id === id)
    if (!tier) throw new Refused(400, 'This plan does not exist.')
    if (!this.canBuy) throw new Refused(503, 'Payment is not set up on this server yet.')
    await this.look(userId)
    // An unfinished page is used again, so pressing twice cannot charge twice.
    const open = await this.payments.findOne({ userId, status: 'open', test: this.test, tier: tier.id, amount: tier.price, createdAt: { $gt: new Date(Date.now() - (LINK_MINUTES - 15) * 60_000) } })
    if (open) return { url: open.url }
    const link = await this.razorpay('/payment_links', {
      amount: tier.price, currency: 'INR', accept_partial: false, reference_id: randomUUID(),
      description: `RecallMeet ${tier.name} for ${DAYS} days. It does not renew by itself.`,
      expire_by: Math.floor(Date.now() / 1000) + LINK_MINUTES * 60, notify: { sms: false, email: false }, reminder_enable: false
    })
    if (typeof link.id !== 'string' || typeof link.short_url !== 'string') throw new Refused(502, 'The payment service sent an unexpected answer.')
    await this.payments.insertOne({ _id: link.id, userId, status: 'open', url: link.short_url, tier: tier.id, maxSeconds: tier.seconds, maxRequests: tier.requests, maxBot: tier.bot, bot: 0, amount: tier.price, test: this.test, createdAt: new Date(), seconds: 0, requests: 0 })
    return { url: link.short_url }
  }

  /** Asks Razorpay itself about unfinished payments. What the app says about a payment does not count. */
  private async look(userId: string): Promise<void> {
    for (const p of await this.payments.find({ userId, status: 'open', test: this.test }).toArray()) {
      let link
      try {
        link = await this.razorpay(`/payment_links/${encodeURIComponent(p._id)}`)
      } catch {
        // Looked at again next time.
        continue
      }
      if (link.status === 'paid' && link.id === p._id && link.currency === 'INR' && Number(link.amount_paid) >= p.amount) {
        // The same plan again is added at the end. A bigger one starts at once.
        const last = await this.payments.findOne({ userId, status: 'paid', test: this.test, maxSeconds: { $gte: p.maxSeconds } }, { sort: { until: -1 } })
        const from = new Date(Math.max(Date.now(), last?.until?.getTime() ?? 0))
        // Only once, even when two requests look at the same moment.
        await this.payments.updateOne({ _id: p._id, status: 'open' }, { $set: { status: 'paid', from, until: new Date(from.getTime() + DAYS * DAY) } })
      } else if (link.status === 'expired' || link.status === 'cancelled') await this.payments.updateOne({ _id: p._id, status: 'open' }, { $set: { status: 'closed' } })
    }
  }

  /** Takes it from the plan before the work, so many requests at once cannot go over the limit. Gives it back on failure. */
  private async use<T>(userId: string, what: 'seconds' | 'requests', amount: number, work: () => Promise<T>): Promise<T> {
    const all = await this.now(userId)
    if (!all.length) throw new Refused(402, 'You need Pro for this.')
    let id: string | null = null
    for (const p of all) {
      const most = what === 'seconds' ? p.maxSeconds : p.maxRequests
      if (id === null && (await this.payments.updateOne({ _id: p._id, [what]: { $lte: most - amount } }, { $inc: { [what]: amount } })).modifiedCount) id = p._id
    }
    if (id === null) throw new Refused(402, what === 'seconds' ? 'Your Pro hours for this period are used up.' : 'Your Pro AI requests for this period are used up.')
    try {
      return await work()
    } catch (e) {
      await this.payments.updateOne({ _id: id }, { $inc: { [what]: -amount } })
      throw e
    }
  }

  /** The same for the free day. */
  private async useFree<T>(userId: string, what: 'seconds' | 'requests', amount: number, work: () => Promise<T>): Promise<T> {
    if (!this.keys.groq) throw new Refused(503, 'Free text is not set up on this server.')
    if ((await this.trial(userId)) <= Date.now()) throw new Refused(402, `Your ${TRIAL_DAYS} free days are over. Choose a plan to go on.`)
    const _id = `${userId}/${today()}`
    await this.days.updateOne({ _id }, { $setOnInsert: { userId, seconds: 0, requests: 0, expiresAt: new Date(Date.now() + 2 * DAY) } }, { upsert: true }).catch((e: { code?: number }) => {
      // Another request made it at the same moment.
      if (e.code !== 11000) throw e
    })
    if (!(await this.days.updateOne({ _id, [what]: { $lte: this.free[what] - amount } }, { $inc: { [what]: amount } })).modifiedCount) throw new Refused(429, what === 'seconds' ? 'Your free minutes for today are used up.' : 'Your free AI requests for today are used up.', untilTomorrow())
    try {
      return await work()
    } catch (e) {
      await this.days.updateOne({ _id }, { $inc: { [what]: -amount } })
      throw e
    }
  }

  /** Groq's own answer, which the app reads as if it had asked itself. */
  freeSpeech(userId: string, pcm: Buffer, language: string): Promise<unknown> {
    return this.useFree(userId, 'seconds', pcm.length / 32_000, async () => {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(wav(pcm))], { type: 'audio/wav' }), 'audio.wav')
      form.append('model', 'whisper-large-v3')
      form.append('response_format', 'verbose_json')
      form.append('temperature', '0')
      if (/^(hi|en)$/.test(language)) form.append('language', language)
      const res = await this.groq('/audio/transcriptions', { body: form })
      const { segments, language: heard } = (await res.json()) as { segments?: unknown; language?: unknown }
      return { segments, language: heard, left: Number(res.headers.get('x-ratelimit-remaining-requests') ?? 60) }
    })
  }

  freeChat(userId: string, ask: Parameters<Pro['chat']>[1]): Promise<{ text: string }> {
    return this.useFree(userId, 'requests', 1, async () => {
      const text = (await this.askGroq(ask)).trim()
      if (!text) throw new Refused(503, 'The AI sent an empty reply.', 60)
      return { text }
    })
  }

  /** The biggest plan without a payment, for the owner of this server. New each month, with the plan's usual limits. */
  async gift(userId: string): Promise<void> {
    if (!this.keys.elevenlabs) return
    const month = today().slice(0, 7)
    const [y, m] = month.split('-').map(Number)
    const tier = TIERS[TIERS.length - 1]
    await this.payments.updateOne({ _id: `gift/${userId}/${month}/${this.test ? 'test' : 'real'}` }, {
      $setOnInsert: { userId, status: 'paid', url: '', tier: tier.id, maxSeconds: tier.seconds, maxRequests: tier.requests, maxBot: tier.bot, bot: 0, amount: 0, test: this.test, createdAt: new Date(), from: new Date(), until: new Date(Date.UTC(y, m, 1) - INDIA), seconds: 0, requests: 0 }
    }, { upsert: true }).catch((e: { code?: number }) => {
      // Another request made it at the same moment.
      if (e.code !== 11000) throw e
    })
  }

  /** Seconds of the notetaker that are left. */
  async botLeft(userId: string): Promise<number> {
    return (await this.now(userId)).reduce((t, p) => t + Math.max(0, (p.maxBot ?? 0) - (p.bot ?? 0)), 0)
  }

  /** Counted after the meeting, because only then its length is known. */
  async useBot(userId: string, seconds: number): Promise<void> {
    let left = seconds
    for (const p of await this.now(userId)) {
      const take = Math.min(left, Math.max(0, (p.maxBot ?? 0) - (p.bot ?? 0)))
      if (take > 0) await this.payments.updateOne({ _id: p._id }, { $inc: { bot: take } })
      left -= take
    }
  }

  async has(userId: string): Promise<void> {
    if (!(await this.now(userId)).length) throw new Refused(402, 'You need Pro for this.')
  }

  private async scribe(file: Buffer, kind: 'wav' | 'webm', options: Record<string, string>): Promise<{ words: RawWord[]; language: string }> {
    const form = new FormData()
    form.append('model_id', 'scribe_v3')
    form.append('tag_audio_events', 'false')
    form.append('timestamps_granularity', 'word')
    for (const [k, v] of Object.entries(options)) form.append(k, v)
    form.append('file', new Blob([new Uint8Array(file)], { type: `audio/${kind}` }), `sound.${kind}`)
    const res = await fetch(`${this.urls.elevenlabs ?? 'https://api.elevenlabs.io/v1'}/speech-to-text`, { method: 'POST', headers: { 'xi-api-key': this.keys.elevenlabs }, body: form, signal: AbortSignal.timeout(600_000) }).catch(() => null)
    if (!res?.ok) {
      const why = res ? await res.text().catch(() => '') : ''
      if (/quota|credit/i.test(why)) throw new Refused(503, 'The speech service of this server has no hours left.', 3600)
      throw new Refused(503, 'The speech service is not answering.', 60)
    }
    const data = (await res.json()) as { words?: RawWord[]; language_code?: string }
    return { words: Array.isArray(data.words) ? data.words : [], language: String(data.language_code ?? '') }
  }

  /** `pcm`: 16 kHz, 16 bit, one channel. */
  speech(userId: string, pcm: Buffer, language: string): Promise<unknown> {
    return this.use(userId, 'seconds', pcm.length / 32_000, async () => {
      const { words, language: heard } = await this.scribe(wav(pcm), 'wav', /^(hi|en)$/.test(language) ? { language_code: language } : {})
      return { lines: lines(words), language: { hi: 'hindi', hin: 'hindi', en: 'english', eng: 'english' }[heard] ?? (heard || null) }
    })
  }

  voices(userId: string, sound: Buffer, kind: 'wav' | 'webm', seconds: number): Promise<unknown> {
    return this.use(userId, 'seconds', seconds, async () => {
      const { words } = await this.scribe(sound, kind, { diarize: 'true' })
      // The length came from the app. If the sound was longer, the rest is counted too.
      const more = Math.max(0, ...words.map((w) => w.end ?? 0)) - seconds
      const p = more > 1 ? (await this.now(userId))[0] : null
      if (p) await this.payments.updateOne({ _id: p._id }, { $inc: { seconds: more } })
      return { words: words.flatMap((w) => (w.type === 'word' && typeof w.start === 'number' && typeof w.end === 'number' && w.speaker_id ? [{ start: w.start, end: w.end, speaker: w.speaker_id }] : [])) }
    })
  }

  chat(userId: string, ask: { system: string; user: string; json: boolean; maxTokens: number; effort: 'low' | 'medium' }): Promise<{ text: string }> {
    return this.use(userId, 'requests', 1, async () => {
      const text = (this.recallAi ? await this.askRecallAi(this.recallAi, ask) : await this.askGroq(ask)).trim()
      if (!text) throw new Refused(503, 'The AI sent an empty reply.', 60)
      return { text }
    })
  }

  private async askRecallAi(recallAi: Anthropic, a: Parameters<Pro['chat']>[1]): Promise<string> {
    try {
      const r = await recallAi.messages.create({
        model: 'claude-haiku-5-5',
        // Thinking counts too, so it gets its own room.
        max_tokens: a.maxTokens + 4000,
        thinking: { type: 'adaptive' },
        output_config: { effort: a.effort },
        system: a.system,
        messages: [{ role: 'user', content: a.user }]
      })
      if (r.stop_reason === 'refusal') throw new Refused(422, 'The AI did not want to answer this.')
      return r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
    } catch (e) {
      if (e instanceof Refused) throw e
      const busy = !(e instanceof Anthropic.APIError) || e.status === undefined || e.status === 429 || e.status >= 500
      throw new Refused(503, busy ? 'The AI is busy.' : 'The AI of this server is not set up correctly.', busy ? 60 : undefined)
    }
  }

  private async groq(path: string, init: { body: string | FormData; headers?: Record<string, string> }): Promise<Response> {
    const res = await fetch(`${this.urls.groq ?? 'https://api.groq.com/openai/v1'}${path}`, { method: 'POST', body: init.body, headers: { ...init.headers, Authorization: `Bearer ${this.keys.groq}` }, signal: AbortSignal.timeout(90_000) }).catch(() => null)
    if (res?.ok) return res
    const wait = Math.min(3600, Math.ceil(Number(res?.headers.get('retry-after'))) || 60)
    // All users share the limits of one key.
    throw new Refused(503, res?.status === 429 && wait > 120 ? 'The free AI of RecallMeet is used up for now, because many people use it. It goes on later.' : 'The AI is busy.', wait)
  }

  private async askGroq(a: Parameters<Pro['chat']>[1]): Promise<string> {
    const ask = async (model: string, effort: 'low' | 'medium', most: number): Promise<string> => {
      const res = await this.groq('/chat/completions', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, reasoning_effort: effort, temperature: 0, max_completion_tokens: most,
          ...(a.json ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'system', content: a.system }, { role: 'user', content: a.user }]
        })
      })
      return ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? ''
    }
    try {
      return await ask('openai/gpt-oss-120b', a.effort, a.maxTokens)
    } catch (e) {
      // The smaller model has its own daily limit, so people can go on when the first one is used up.
      // It thinks longer: without less effort and more room, its JSON was cut off.
      return ask('openai/gpt-oss-20b', 'low', a.maxTokens + 1000).catch(() => { throw e })
    }
  }

  /** The books keep the payment, without the person. */
  async forget(userId: string): Promise<void> {
    await this.payments.deleteMany({ userId, amount: 0 })
    await this.payments.updateMany({ userId }, { $set: { userId: null } })
    await this.days.deleteMany({ userId })
  }
}

/** `pcm`: 16 kHz, 16 bit, one channel. */
function wav(pcm: Buffer): Buffer {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([head, pcm])
}

/** Joins words to lines: a new one after the end of a sentence, a pause, or when it gets long. */
export function lines(words: RawWord[]): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = []
  let now: { start: number; end: number; text: string } | null = null
  for (const w of words) {
    if (w.type === 'spacing') {
      if (now) now.text += ' '
      continue
    }
    if (w.type !== 'word' || typeof w.start !== 'number' || typeof w.end !== 'number' || !w.text) continue
    if (now && (w.start - now.end > 0.9 || (/[.?!।]\s*$/.test(now.text) && now.end - now.start > 1) || w.end - now.start > 15)) {
      out.push(now)
      now = null
    }
    now ??= { start: w.start, end: w.end, text: '' }
    now.text += w.text
    now.end = w.end
  }
  if (now) out.push(now)
  return out.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text)
}
