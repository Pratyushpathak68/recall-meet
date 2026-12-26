import { createHash, randomInt, randomUUID } from 'node:crypto'
import type { Binary, Db } from 'mongodb'
import { createTransport } from 'nodemailer'
import { mailDay, mailText, type MailBox, type MailKind, type MailPerson, type MailView } from '../src/shared/mail.ts'
import type { Vault } from './crypto.ts'
import { Refused } from './refused.ts'

const DAY = 86_400_000
const MINUTE = 60_000
/** Emails a day. Gmail allows about 500 for the whole server; the rest is kept free for codes. */
const LIMITS = { user: 30, all: 400, codes: 5, open: 100 }
const LONGEST_PLAN = 31
const TRIES = 5

export interface Letter { to: MailPerson; subject: string; text: string; html: string; replyTo?: MailPerson; stop?: string }
export type Send = (l: Letter) => Promise<void>

/** Any mail service with SMTP: Gmail with an app password, or later Amazon SES. */
export function smtp(set: { host: string; user: string; password: string; from: string }): Send {
  const post = createTransport({ host: set.host, port: 465, secure: true, auth: { user: set.user, pass: set.password }, connectionTimeout: 20_000, socketTimeout: 40_000 })
  return async (l) => {
    await post.sendMail({
      from: { name: 'RecallMeet', address: set.from }, to: { name: l.to.name, address: l.to.email }, subject: l.subject, text: l.text, html: l.html,
      replyTo: l.replyTo && { name: l.replyTo.name, address: l.replyTo.email },
      headers: l.stop ? { 'List-Unsubscribe': `<${l.stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined
    })
  }
}

interface Doc {
  _id: string
  userId: string
  kind: MailKind
  /** Names, addresses and tasks, encrypted. */
  data: Binary | Buffer
  toId: string
  task: string | null
  next: Date | null
  /** Later moments. Empty for a plan. */
  later: Date[]
  until: Date | null
  state: MailView['state']
  sent: number
  tries: number
  createdAt: Date
}
interface Private { to: MailPerson; from: MailPerson; tasks: string[]; note: string; due: number | null }
interface UserDoc { _id: string; emailId: string; profile: Binary | Buffer; googleId?: string; mailProved?: boolean }

const bytes = (v: Binary | Buffer): Buffer => (Buffer.isBuffer(v) ? v : Buffer.from(v.buffer))
const safe = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, max) : '')
const EMAIL = /^[^\s@<>"(),:;\\[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i
const LINK = /https?:|www\.|[a-z0-9-]+\.(com|in|net|org|io|co|ru|xyz|top|link|click|info|biz)\b/i
const today = (): string => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
const untilTomorrow = (): number => Math.ceil((DAY - ((Date.now() + 5.5 * 3_600_000) % DAY)) / 1000)

function page(words: { hello: string; intro: string; end: string }, tasks: string[], note: string, due: number | null, stop?: string): { text: string; html: string } {
  const when = due ? `By ${mailDay(due)} (India time)` : ''
  return {
    text: [words.hello, '', words.intro, ...tasks.map((t) => `- ${t}`), ...(when ? ['', when] : []), ...(note ? ['', note] : []), '', words.end, ...(stop ? [`Stop these emails: ${stop}`] : [])].join('\n'),
    html: `<div style="background:#F5F5F5;padding:24px;font-family:'Segoe UI',Arial,sans-serif;color:#333333"><div style="max-width:560px;margin:auto;background:#FFFFFF;border-radius:14px;overflow:hidden"><div style="background:#0A2540;color:#FFFFFF;padding:18px 24px;font-size:18px;font-weight:600">RecallMeet</div><div style="padding:24px;font-size:15px;line-height:1.6"><p>${safe(words.hello)}</p><p>${safe(words.intro)}</p><ul style="padding-left:20px;color:#0A2540;font-weight:600">${tasks.map((t) => `<li>${safe(t)}</li>`).join('')}</ul>${when ? `<p><span style="background:#F9C642;color:#0A2540;border-radius:8px;padding:6px 12px;font-weight:600">${safe(when)}</span></p>` : ''}${note ? `<p>${safe(note)}</p>` : ''}<p style="font-size:13px;color:#333333;border-top:1px solid #F5F5F5;padding-top:14px">${safe(words.end)}${stop ? ` <a href="${safe(stop)}" style="color:#1A3A5C">Stop these emails</a>` : ''}</p></div></div></div>`
  }
}

/** Reminders, work for other people and daily plans, by email. Works while every laptop is off. */
export class Mail {
  private all
  private users
  private counts
  private stops
  private vault: Vault
  private send: Send
  private here: string
  /** Codes that prove an address. In memory: enough for one server. */
  private codes = new Map<string, { hash: string; until: number; tries: number }>()
  private working = false

  constructor(db: Db, vault: Vault, send: Send, here: string) {
    this.all = db.collection<Doc>('reminders')
    this.users = db.collection<UserDoc>('users')
    this.counts = db.collection<{ _id: string; n: number; expiresAt: Date }>('maildays')
    this.stops = db.collection<{ _id: string; at: Date }>('mailstops')
    this.vault = vault
    this.send = send
    this.here = here
  }

  async prepare(): Promise<void> {
    await this.all.createIndex({ userId: 1 })
    await this.all.createIndex({ state: 1, next: 1 })
    await this.counts.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  }

  private async me(userId: string): Promise<MailPerson & { proved: boolean; emailId: string }> {
    const u = await this.users.findOne({ _id: userId })
    if (!u) throw new Refused(401, 'Please log in again.')
    const p = this.vault.open(bytes(u.profile), userId) as MailPerson
    return { name: p.name, email: p.email, proved: (!!u.googleId || u.mailProved === true) && !(await this.stops.findOne({ _id: u.emailId })), emailId: u.emailId }
  }

  /** Takes one of today's emails. False when none is left. */
  private async take(who: string, most: number): Promise<boolean> {
    const _id = `${who}/${today()}`
    await this.counts.updateOne({ _id }, { $setOnInsert: { n: 0, expiresAt: new Date(Date.now() + 2 * DAY) } }, { upsert: true }).catch((e: { code?: number }) => {
      if (e.code !== 11000) throw e
    })
    return (await this.counts.updateOne({ _id, n: { $lt: most } }, { $inc: { n: 1 } })).modifiedCount === 1
  }

  private open(d: Doc): Private {
    return this.vault.open(bytes(d.data), `${d.userId}/reminder/${d._id}`) as Private
  }

  private view(d: Doc): MailView {
    const p = this.open(d)
    return { id: d._id, kind: d.kind, to: p.to, tasks: p.tasks, note: p.note, due: p.due, next: d.next?.getTime() ?? null, until: d.until?.getTime() ?? null, task: d.task, sent: d.sent, state: d.state }
  }

  async box(userId: string): Promise<MailBox> {
    const me = await this.me(userId)
    const used = (await this.counts.findOne({ _id: `${userId}/${today()}` }))?.n ?? 0
    const list = (await this.all.find({ userId }, { sort: { createdAt: -1 }, limit: 300 }).toArray()).map((d) => this.view(d))
    return { ready: true, me: { name: me.name, email: me.email }, proved: me.proved, leftToday: Math.max(0, LIMITS.user - used), list }
  }

  /** Anyone can type any email when they register. So nothing is sent for them before a code from that address. */
  async code(userId: string): Promise<void> {
    const me = await this.me(userId)
    if (!(await this.take(`code/${userId}`, LIMITS.codes)) || !(await this.take(`code/${me.emailId}`, LIMITS.codes))) throw new Refused(429, 'Too many codes today. Please try again tomorrow.', untilTomorrow())
    const code = String(randomInt(100_000, 1_000_000))
    this.codes.set(userId, { hash: createHash('sha256').update(`${userId} ${code}`).digest('hex'), until: Date.now() + 10 * MINUTE, tries: 0 })
    const words = { hello: `Hello ${me.name},`, intro: 'Type this code in RecallMeet. It works for 10 minutes:', end: 'If you did not ask for it, someone typed your address by mistake. You can ignore this email.' }
    await this.post({ to: me, subject: 'Your RecallMeet code', ...page(words, [code], '', null) })
  }

  async prove(userId: string, code: string): Promise<void> {
    const c = this.codes.get(userId)
    if (!c || c.until < Date.now() || ++c.tries > 5) {
      this.codes.delete(userId)
      throw new Refused(403, 'This code is too old. Please ask for a new one.')
    }
    if (createHash('sha256').update(`${userId} ${code}`).digest('hex') !== c.hash) throw new Refused(403, 'This code is not right.')
    this.codes.delete(userId)
    const me = await this.me(userId)
    await this.users.updateOne({ _id: userId }, { $set: { mailProved: true } })
    // The owner of the address wants emails again.
    await this.stops.deleteOne({ _id: me.emailId })
  }

  async add(userId: string, b: Record<string, unknown>): Promise<MailView> {
    const now = Date.now()
    const kind = (['me', 'assign', 'plan'] as const).find((k) => k === b.kind)
    if (!kind || !Array.isArray(b.tasks) || !Array.isArray(b.at)) throw new Refused(400, 'Bad request')
    if (b.agreed !== true) throw new Refused(400, 'Please check the email first.')
    const me = await this.me(userId)
    if (!me.proved) throw new Refused(403, 'Please prove your email address first.')
    const given = (b.to ?? {}) as Partial<Record<keyof MailPerson, unknown>>
    const to = kind === 'me' ? { name: me.name, email: me.email } : { name: line(given.name, 60), email: line(given.email, 200).toLowerCase() }
    if (!to.name) throw new Refused(400, 'Please type the name.')
    if (!EMAIL.test(to.email)) throw new Refused(400, 'This email address does not look right.')
    const tasks = b.tasks.slice(0, 30).map((t) => line(t, 300)).filter(Boolean)
    if (!tasks.length) throw new Refused(400, 'Please type at least one task.')
    const note = line(b.note, 500)
    const toId = this.vault.emailId(to.email)
    // Our address must not carry links to strangers.
    if (toId !== me.emailId && [...tasks, note, to.name, me.name].some((t) => LINK.test(t))) throw new Refused(400, 'Links cannot be sent to other people. Please remove the link.')
    const time = (v: unknown): v is number => typeof v === 'number' && v > now - 5 * MINUTE && v < now + 366 * DAY
    const at = [...new Set(b.at)].filter(time).sort((x, y) => x - y).slice(0, 5)
    const due = typeof b.due === 'number' && Number.isFinite(b.due) ? b.due : null
    const until = kind === 'plan' && time(b.until) ? b.until : null
    if (b.at.length && !at.length || kind === 'me' && !at.length) throw new Refused(400, 'Choose a time that is still to come.')
    if (kind === 'plan' && (!at.length || until === null || until < at[0] || until - at[0] > LONGEST_PLAN * DAY)) throw new Refused(400, `Choose a last day, at most ${LONGEST_PLAN} days later.`)
    if (await this.stops.findOne({ _id: toId })) throw new Refused(409, 'This person does not want emails from RecallMeet.')
    if (await this.all.countDocuments({ userId, state: 'on' }) >= LIMITS.open) throw new Refused(409, 'You have too many reminders. Remove some first.')
    const _id = randomUUID()
    const secret: Private = { to, from: { name: me.name, email: me.email }, tasks, note, due }
    // Work for somebody is told at once, then the reminders follow.
    const all = kind === 'assign' ? [now, ...at] : at
    const doc: Doc = {
      _id, userId, kind, data: this.vault.seal(secret, `${userId}/reminder/${_id}`), toId, task: line(b.task, 100) || null, next: new Date(all[0]),
      later: kind === 'plan' ? [] : all.slice(1).map((t) => new Date(t)), until: until === null ? null : new Date(until), state: 'on', sent: 0, tries: 0, createdAt: new Date()
    }
    await this.all.insertOne(doc)
    if (kind === 'assign') void this.tick()
    return this.view(doc)
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.all.deleteOne({ _id: id, userId })
  }

  /** The task is finished, so nobody has to be reminded. */
  async finished(userId: string, task: string): Promise<void> {
    if (task) await this.all.updateMany({ userId, task, state: 'on' }, { $set: { state: 'done', next: null, later: [] } })
  }

  /** From the link in an email: no more emails to this address, from anybody. */
  async stop(toId: string): Promise<boolean> {
    if (!/^[0-9a-f]{64}$/.test(toId) || !(await this.all.findOne({ toId }))) return false
    await this.stops.updateOne({ _id: toId }, { $set: { at: new Date() } }, { upsert: true })
    await this.all.updateMany({ toId, state: 'on' }, { $set: { state: 'stopped', next: null, later: [] } })
    return true
  }

  private async post(l: Letter): Promise<void> {
    if (!(await this.take('all', LIMITS.all))) throw new Refused(503, 'RecallMeet sent all its emails for today.', untilTomorrow())
    try {
      await this.send(l)
    } catch (e) {
      // Only the kind of error: the message could hold an address.
      console.error('Email failed', (e as { code?: string }).code ?? (e as Error).name)
      throw new Refused(503, (e as { code?: string }).code === 'EAUTH' ? 'The email password of this server is not right.' : 'The email could not be sent. Please try again.', 600)
    }
  }

  /** Sends what is due. Called often. */
  async tick(): Promise<void> {
    if (this.working) return
    this.working = true
    try {
      for (let i = 0; i < 50; i++) {
        const now = Date.now()
        // Moved first: if the server stops in the middle, it is tried again later, and never by two at once.
        const d = await this.all.findOneAndUpdate({ state: 'on', next: { $lte: new Date(now) } }, { $set: { next: new Date(now + 10 * MINUTE) }, $inc: { tries: 1 } }, { sort: { next: 1 } })
        if (!d) return
        await this.one(d, now)
      }
    } catch (e) {
      console.error('Reminders failed', (e as Error).name)
    } finally {
      this.working = false
    }
  }

  private async one(d: Doc, now: number): Promise<void> {
    // Removed or stopped in the meantime.
    const set = (change: Partial<Doc>): Promise<unknown> => this.all.updateOne({ _id: d._id, state: 'on' }, { $set: change })
    const p = this.open(d)
    if (!(await this.take(d.userId, LIMITS.user))) return void (await set({ next: new Date(now + untilTomorrow() * 1000), tries: 0 }))
    const stop = d.kind === 'me' ? undefined : `${this.here}/api/mail/stop?t=${d.toId}`
    const words = mailText({ kind: d.kind, tasks: p.tasks, note: p.note, due: p.due }, p.from, p.to, d.sent === 0)
    try {
      await this.post({ to: p.to, subject: words.subject, ...page(words, p.tasks, p.note, p.due, stop), replyTo: d.kind === 'me' ? undefined : p.from, stop })
    } catch (e) {
      const wait = Math.max(600, (e as Refused).retryAfter ?? 600) * 1000
      return void (await set(d.tries + 1 >= TRIES ? { state: 'failed', next: null } : { next: new Date(now + wait) }))
    }
    let next: Date | undefined
    let later = d.later
    if (d.until) {
      let t = (d.next?.getTime() ?? now)
      while (t <= now) t += DAY
      if (t <= d.until.getTime()) next = new Date(t)
    } else {
      // What was missed while the server was off is not sent several times.
      const open = d.later.filter((t) => t.getTime() > now)
      next = open[0]
      later = open.slice(1)
    }
    await set({ sent: d.sent + 1, tries: 0, next: next ?? null, later, state: next ? 'on' : 'done' })
  }

  async forget(userId: string): Promise<void> {
    await this.all.deleteMany({ userId })
    await this.counts.deleteMany({ _id: { $regex: `^(code/)?${userId}/` } })
  }
}

/** For the link in an email. Pressing is needed, because mail programs open links by themselves. */
export const stopPage = (token: string, done: boolean | null): string => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>RecallMeet</title><body style="font:16px/1.6 'Segoe UI',Arial,sans-serif;background:#F5F5F5;color:#333333;display:grid;place-items:center;min-height:90vh;margin:0"><main style="background:#FFFFFF;border-radius:16px;padding:32px;max-width:420px"><h1 style="color:#0A2540;font-size:22px">${done === null ? 'Stop emails from RecallMeet?' : done ? 'Done' : 'This link does not work'}</h1>${done === null ? `<p>Nobody can send you work or reminders with RecallMeet any more.</p><form method="post" action="/api/mail/stop?t=${/^[0-9a-f]{64}$/.test(token) ? token : ''}"><button style="font:inherit;background:#0A2540;color:#FFFFFF;border:0;border-radius:22px;padding:10px 22px">Stop these emails</button></form>` : done ? '<p>You will not get more emails from RecallMeet.</p>' : '<p>Please open it again from the email.</p>'}</main>`
