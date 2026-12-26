import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { IncomingMessage, RequestListener } from 'node:http'
import type { Binary, Db } from 'mongodb'
import type { Bots } from './bots.ts'
import { upcoming } from './calendar.ts'
import { Go, type Google } from './google.ts'
import { stopPage, type Mail } from './mail.ts'
import type { Pro } from './pro.ts'
import { Refused } from './refused.ts'
import { checkPassword, hashPassword, newToken, tokenId, type Vault } from './crypto.ts'

interface UserDoc { _id: string; emailId: string; profile: Binary | Buffer; /** Missing: signs in with Google. */ password?: string; /** Google's number of the user, hashed. */ googleId?: string; createdAt: Date }
interface SessionDoc { _id: string; userId: string; expiresAt: Date }
interface MeetingDoc { _id: string; userId: string; id: string; rev: number; deleted: boolean; data: Binary | Buffer | null; updatedAt: Date }

interface PromptDoc { _id: string; rev: number; data: Binary | Buffer }

/** Who has the biggest plan without paying. `local`: only this computer reaches the server. */
export interface Owners { emails: string[]; local: boolean }

const DAY = 86_400_000
const MAX_BODY = 8 * 1024 * 1024
/** One hour of WAV, or many hours of the smaller copy. */
const MAX_SOUND = 120 * 1024 * 1024

/** Answers with a page for the browser. */
class Page {
  readonly html: string
  constructor(html: string) {
    this.html = html
  }
}

/** Counts tries in memory. Enough for one server. */
class Limit {
  private seen = new Map<string, number[]>()
  private max: number
  private ms: number
  private words: string
  private wait: number | undefined
  constructor(max: number, ms: number, words = 'Too many tries. Please wait 15 minutes.', wait?: number) {
    this.max = max
    this.ms = ms
    this.words = words
    this.wait = wait
  }
  check(who: string): void {
    const now = Date.now()
    if (this.seen.size > 10_000) this.seen.clear()
    const recent = (this.seen.get(who) ?? []).filter((t) => now - t < this.ms)
    this.seen.set(who, recent)
    if (recent.length >= this.max) throw new Refused(429, this.words, this.wait)
  }
  add(who: string): void {
    this.seen.get(who)?.push(Date.now())
  }
}

/**
 * The user's address, for the limits on login tries. `proxies`: how many of our own proxies stand in front.
 * Each adds the address it saw at the end, so only the last ones are trusted: a user can type anything before them.
 */
export function address(req: Pick<IncomingMessage, 'headers' | 'socket'>, proxies: number): string {
  const seen = String(req.headers['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  return (proxies > 0 && seen[seen.length - proxies]) || (req.socket.remoteAddress ?? '')
}

async function raw(req: IncomingMessage, max: number): Promise<Buffer> {
  const parts: Buffer[] = []
  let size = 0
  for await (const p of req as AsyncIterable<Buffer>) {
    size += p.length
    if (size > max) throw new Refused(413, 'This is too long for the server.')
    parts.push(p)
  }
  return Buffer.concat(parts)
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const data = await raw(req, MAX_BODY)
  try {
    const v: unknown = JSON.parse(data.toString('utf8'))
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {
    // Falls through.
  }
  throw new Refused(400, 'Bad request')
}

/** Anything that is not text becomes '', so a query can never be smuggled in. */
const text = (v: unknown, max: number): string => (typeof v === 'string' && v.length <= max ? v.trim() : '')
const bytes = (v: Binary | Buffer): Buffer => (Buffer.isBuffer(v) ? v : Buffer.from(v.buffer))

export async function createApp(db: Db, vault: Vault, pro: Pro | null = null, bots: Bots | null = null, origins: string[] = [], google: Google | null = null, owners: Owners | null = null, proxies = 0, mail: Mail | null = null): Promise<RequestListener> {
  const users = db.collection<UserDoc>('users')
  const sessions = db.collection<SessionDoc>('sessions')
  const meetings = db.collection<MeetingDoc>('meetings')
  const prompts = db.collection<PromptDoc>('prompts')
  await Promise.all([
    pro?.prepare(),
    bots?.prepare(),
    mail?.prepare(),
    users.createIndex({ emailId: 1 }, { unique: true }),
    users.createIndex({ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $exists: true } } }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions.createIndex({ userId: 1 }),
    meetings.createIndex({ userId: 1, id: 1 }, { unique: true })
  ])
  const byIp = new Limit(60, 15 * 60_000)
  const byUser = new Limit(10, 15 * 60_000)
  const byPro = new Limit(40, 60_000, 'Too many requests at once. Please wait a minute.', 60)
  const byMail = new Limit(60, 60_000, 'Too many requests at once. Please wait a minute.', 60)
  const byBots = new Limit(60, 60_000, 'Too many requests at once. Please wait a minute.', 60)
  /** Who is sending a long sound now. One at a time each, or a few users could fill the memory. */
  const sending = new Set<string>()
  // Used when the address is unknown, so both cases take the same time.
  const nobody = await hashPassword(newToken())

  const ownerIds = new Set(owners?.emails.map((e) => vault.emailId(e)))
  /** Anyone can type any email with a password. So online, only an email that Google checked counts as the owner's. */
  const owner = async (userId: string): Promise<boolean> => {
    if (!ownerIds.size) return false
    const user = await users.findOne({ _id: userId })
    return !!user && ownerIds.has(user.emailId) && (!!user.googleId || owners!.local)
  }

  const begin = async (user: UserDoc) => {
    const token = newToken()
    await sessions.insertOne({ _id: tokenId(token), userId: user._id, expiresAt: new Date(Date.now() + 30 * DAY) })
    return { token, user: { id: user._id, ...(vault.open(bytes(user.profile), user._id) as { name: string; email: string }), ...(user.googleId ? { google: true } : {}) } }
  }

  async function answer(req: IncomingMessage): Promise<unknown> {
    const path = new URL(req.url ?? '/', 'http://x').pathname
    const route = `${req.method} ${path}`
    const ip = address(req, proxies)
    if (route === 'GET /api/health') return { ok: true }

    if (path === '/api/mail/stop' && (req.method === 'GET' || req.method === 'POST')) {
      byIp.check(ip)
      byIp.add(ip)
      const token = text(new URL(req.url ?? '/', 'http://x').searchParams.get('t'), 100)
      return new Page(stopPage(token, req.method === 'GET' ? null : ((await mail?.stop(token)) ?? false)))
    }

    if (path.startsWith('/api/google/')) {
      byIp.check(ip)
      byIp.add(ip)
      if (!google) throw new Refused(503, 'Google sign-in is not set up on this server yet.')
      if (route === 'GET /api/google/done') return google.back(new URL(req.url ?? '/', 'http://x').searchParams)
      const b = route === 'POST /api/google/start' || route === 'POST /api/google/finish' ? await body(req) : null
      if (!b) throw new Refused(404, 'Not found')
      if (route.endsWith('start')) {
        const from = req.headers.origin
        if (from && !origins.includes(from)) throw new Refused(403, 'Bad request')
        return google.start(text(b.challenge, 100), from, b.port)
      }
      const p = google.finish(text(b.code, 100), text(b.verifier, 200))
      const googleId = vault.emailId(`google:${p.sub}`)
      const old = await users.findOne({ googleId })
      if (old) return begin(old)
      const emailId = vault.emailId(p.email)
      // We never checked who made that account, so it is not simply joined with this person.
      if (await users.findOne({ emailId })) throw new Refused(409, 'This email already has an account with a password. Please log in with the password.')
      const _id = randomUUID()
      const user: UserDoc = { _id, emailId, googleId, profile: vault.seal({ name: p.name, email: p.email }, _id), createdAt: new Date() }
      try {
        await users.insertOne(user)
      } catch (e) {
        if ((e as { code?: number }).code === 11000) throw new Refused(409, 'Please try again.')
        throw e
      }
      return begin(user)
    }

    if (route === 'POST /api/register' || route === 'POST /api/login') {
      byIp.check(ip)
      byIp.add(ip)
      const b = await body(req)
      const email = text(b.email, 200).toLowerCase()
      const password = typeof b.password === 'string' && b.password.length <= 200 ? b.password : ''
      const emailId = vault.emailId(email)
      if (route.endsWith('login')) {
        byUser.check(emailId)
        const user = await users.findOne({ emailId })
        const right = await checkPassword(password, user?.password ?? nobody)
        if (!user || !right) {
          byUser.add(emailId)
          throw new Refused(403, 'Email or password is wrong.')
        }
        return begin(user)
      }
      const name = text(b.name, 80)
      if (!name) throw new Refused(400, 'Please type your name.')
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Refused(400, 'This email address does not look right.')
      if (password.length < 10) throw new Refused(400, 'Use a password with at least 10 letters or numbers.')
      const _id = randomUUID()
      const user: UserDoc = { _id, emailId, profile: vault.seal({ name, email }, _id), password: await hashPassword(password), createdAt: new Date() }
      try {
        await users.insertOne(user)
      } catch (e) {
        if ((e as { code?: number }).code === 11000) throw new Refused(409, 'This email already has an account. Please log in.')
        throw e
      }
      return begin(user)
    }

    // Everything below needs a login. The user comes from the login, never from the request.
    const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
    const session = token ? await sessions.findOne({ _id: tokenId(token), expiresAt: { $gt: new Date() } }) : null
    if (!session) throw new Refused(401, 'Please log in again.')
    const userId = session.userId

    if (route === 'POST /api/logout') {
      await sessions.deleteOne({ _id: session._id })
      return {}
    }
    if (route === 'POST /api/delete-account') {
      byUser.check(userId)
      const b = await body(req)
      const user = await users.findOne({ _id: userId })
      // Someone with only Google has no password here, and types the email instead.
      const right = user && (user.password ? await checkPassword(text(b.password, 200) ? String(b.password) : '', user.password) : (vault.open(bytes(user.profile), userId) as { email: string }).email === text(b.password, 200).toLowerCase())
      if (!right) {
        byUser.add(userId)
        throw new Refused(403, user && !user.password ? 'This is not the email of your account.' : 'The password is wrong.')
      }
      await meetings.deleteMany({ userId })
      await prompts.deleteOne({ _id: userId })
      await pro?.forget(userId)
      await bots?.forget(userId)
      await mail?.forget(userId)
      await users.deleteOne({ _id: userId })
      await sessions.deleteMany({ userId })
      return {}
    }
    if (pro && /^\/api\/(plan$|pro\/|bots)/.test(path) && (await owner(userId))) await pro.gift(userId)
    // The phone's notetaker. A laptop only says that it records, so that both never do.
    if (path === '/api/laptop' || path === '/api/calendar' || path === '/api/bots' || path.startsWith('/api/bots/')) {
      if (route === 'POST /api/laptop') {
        await bots?.laptop(userId, (await body(req)).recording === true)
        return {}
      }
      byBots.check(userId)
      byBots.add(userId)
      if (route === 'POST /api/calendar') return { events: await upcoming(text((await body(req)).address, 2000)) }
      if (route === 'GET /api/bots') return bots ? { ready: true, ...(await bots.list(userId)) } : { ready: false, secondsLeft: 0, bots: [] }
      if (!bots) throw new Refused(503, 'The notetaker is not set up on this server yet.')
      if (route === 'POST /api/bots') {
        const b = await body(req)
        return bots.send(userId, { link: text(b.link, 4000), name: text(b.name, 200), title: text(b.title, 200), agreed: b.agreed === true, at: typeof b.at === 'number' ? b.at : null })
      }
      const [, one, what] = /^\/api\/bots\/([0-9a-f-]{36})(\/sound)?$/.exec(path) ?? []
      if (one && what && req.method === 'GET') return bots.sound(userId, one)
      if (one && !what && req.method === 'DELETE') return bots.remove(userId, one)
      throw new Refused(404, 'Not found')
    }
    if (route === 'GET /api/plan') return pro ? pro.plan(userId) : null
    if (route === 'POST /api/buy' || path.startsWith('/api/pro/') || path.startsWith('/api/free/')) {
      if (!pro) throw new Refused(503, 'Pro is not set up on this server yet.')
      byPro.check(userId)
      byPro.add(userId)
      if (route === 'POST /api/buy') return pro.buy(userId, text((await body(req)).plan, 20))
      // Before the sound is read, so nobody without Pro can fill the memory. Free sound comes in small parts.
      const free = path.startsWith('/api/free/')
      if (!free) await pro.has(userId)
      const q = new URL(req.url ?? '/', 'http://x').searchParams
      if (route === 'POST /api/pro/speech' || route === 'POST /api/free/speech') {
        const pcm = await raw(req, MAX_BODY)
        if (pcm.length < 3200 || pcm.length % 2) throw new Refused(400, 'Bad request')
        return (free ? pro.freeSpeech : pro.speech).call(pro, userId, pcm, q.get('language') ?? '')
      }
      if (route === 'POST /api/pro/voices') {
        const seconds = Number(q.get('seconds'))
        if (!(seconds > 0 && seconds < 36_000)) throw new Refused(400, 'Bad request')
        if (sending.has(userId)) throw new Refused(429, 'Another recording is still being sent. Please wait.', 60)
        sending.add(userId)
        try {
          return await pro.voices(userId, await raw(req, MAX_SOUND), q.get('kind') === 'webm' ? 'webm' : 'wav', seconds)
        } finally {
          sending.delete(userId)
        }
      }
      if (route === 'POST /api/pro/chat' || route === 'POST /api/free/chat') {
        const b = await body(req)
        const system = text(b.system, 20_000)
        const user = text(b.user, 300_000)
        if (!system || !user) throw new Refused(400, 'Bad request')
        return (free ? pro.freeChat : pro.chat).call(pro, userId, { system, user, json: b.json === true, maxTokens: Math.min(4000, Math.max(100, Number(b.maxTokens) || 1500)), effort: b.effort === 'medium' ? 'medium' : 'low' })
      }
      throw new Refused(404, 'Not found')
    }
    if (path.startsWith('/api/mail')) {
      byMail.check(userId)
      byMail.add(userId)
      if (!mail) {
        if (route === 'GET /api/mail') return { ready: false, me: { name: '', email: '' }, proved: false, leftToday: 0, list: [] }
        throw new Refused(503, 'Emails are not set up on this server yet.')
      }
      if (route === 'GET /api/mail') return mail.box(userId)
      if (route === 'POST /api/mail') return mail.add(userId, await body(req))
      if (route === 'POST /api/mail/code') return mail.code(userId).then(() => ({}))
      if (route === 'POST /api/mail/prove') return mail.prove(userId, text((await body(req)).code, 10)).then(() => ({}))
      if (route === 'POST /api/mail/finished') return mail.finished(userId, text((await body(req)).task, 100)).then(() => ({}))
      const one = /^\/api\/mail\/([0-9a-f-]{36})$/.exec(path)?.[1]
      if (one && req.method === 'DELETE') return mail.remove(userId, one).then(() => ({}))
      throw new Refused(404, 'Not found')
    }
    if (route === 'GET /api/meetings') {
      const list = await meetings.find({ userId }, { projection: { _id: 0, id: 1, rev: 1, deleted: 1 } }).toArray()
      return { meetings: list }
    }
    if (route === 'GET /api/prompts') {
      const p = await prompts.findOne({ _id: userId })
      return { rev: p?.rev ?? 0, prompts: p ? vault.open(bytes(p.data), `${userId}/prompts`) : [] }
    }
    if (route === 'PUT /api/prompts') {
      const b = await body(req)
      if (!Array.isArray(b.prompts) || b.prompts.length > 500 || typeof b.base !== 'number') throw new Refused(400, 'Bad request')
      const change = { rev: b.base + 1, data: vault.seal(b.prompts, `${userId}/prompts`) }
      try {
        const r = await prompts.updateOne({ _id: userId, rev: b.base }, { $set: change }, { upsert: b.base === 0 })
        if (!r.matchedCount && !r.upsertedCount) throw new Refused(409, 'Changed on another laptop')
      } catch (e) {
        if ((e as { code?: number }).code === 11000) throw new Refused(409, 'Changed on another laptop')
        throw e
      }
      return { rev: change.rev }
    }
    const id = /^\/api\/meetings\/(\d{13})$/.exec(path)?.[1]
    if (!id) throw new Refused(404, 'Not found')
    const place = `${userId}/${id}`
    if (req.method === 'GET') {
      const m = await meetings.findOne({ userId, id, deleted: false })
      if (!m?.data) throw new Refused(404, 'Not found')
      return { rev: m.rev, meeting: vault.open(bytes(m.data), place) }
    }
    if (req.method === 'PUT') {
      const b = await body(req)
      const meeting = b.meeting as { id?: unknown } | null
      if (!meeting || typeof meeting !== 'object' || meeting.id !== id || typeof b.base !== 'number') throw new Refused(400, 'Bad request')
      const change = { rev: b.base + 1, deleted: false, data: vault.seal(meeting, place), updatedAt: new Date() }
      // `base` is the version this change was made on. If another laptop saved first, nothing is overwritten.
      if (b.base > 0) {
        const r = await meetings.updateOne({ userId, id, rev: b.base }, { $set: change })
        if (!r.matchedCount) throw new Refused(409, 'Changed on another laptop')
      } else {
        try {
          await meetings.insertOne({ _id: place, userId, id, ...change })
        } catch (e) {
          if ((e as { code?: number }).code === 11000) throw new Refused(409, 'Changed on another laptop')
          throw e
        }
      }
      return { rev: change.rev }
    }
    if (req.method === 'DELETE') {
      // Only the number stays, so other laptops learn that it is gone.
      await meetings.updateOne({ userId, id }, { $set: { deleted: true, data: null, updatedAt: new Date() }, $inc: { rev: 1 } })
      return {}
    }
    throw new Refused(404, 'Not found')
  }

  return (req, res) => {
    // Only the phone app calls from a page. The login is in a header, never in a cookie.
    const from = req.headers.origin
    const allow: Record<string, string> = from && origins.includes(from) ? { 'Access-Control-Allow-Origin': from, Vary: 'Origin' } : {}
    if (req.method === 'OPTIONS') return void res.writeHead(allow.Vary ? 204 : 403, { ...allow, 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '3600' }).end()
    const send = (code: number, v: unknown): void => void res.writeHead(code, { ...allow, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(v))
    answer(req).then((v) => {
      if (v instanceof Go) return void res.writeHead(302, { Location: v.to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end()
      if (v instanceof Page) return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" }).end(v.html)
      if (!(v instanceof Readable)) return send(200, v)
      res.writeHead(200, { ...allow, 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' })
      v.on('error', () => res.destroy()).pipe(res)
      res.on('close', () => v.destroy())
    }, (e: Error) => {
      if (e instanceof Refused) return send(e.code, { error: e.message, ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}) })
      // Only the kind of error: messages could hold private text.
      console.error('Request failed', e.name)
      send(500, { error: 'The server had a problem. Please try again.' })
    })
  }
}
