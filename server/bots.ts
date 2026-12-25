import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import type { Binary, Db } from 'mongodb'
import { botName, meetingLink, type BotView, type Service } from '../src/shared/links.ts'
import type { Vault } from './crypto.ts'
import type { Pro } from './pro.ts'
import { Refused } from './refused.ts'

const HOUR = 3600
/** One meeting never uses more. */
const LONGEST = 3 * HOUR
/** Sending it for less makes no sense. */
const SHORTEST = 600
const LAPTOP_MS = 3 * 60_000

interface BotDoc {
  _id: string
  userId: string
  /** The number at the bot service. */
  botId: string
  /** Finds the same meeting again without storing its link. */
  linkId: string
  service: Service
  /** Link, title and name, encrypted. */
  data: Binary | Buffer
  at: Date
  state: BotView['state']
  why: string | null
  /** The most this one can use. */
  most: number
  /** What it used. null: not counted yet. */
  seconds: number | null
  /** The part of `seconds` that was free. */
  free: number
}
interface Private { link: string; title: string; name: string }
interface ServiceBot { state?: string; recording_state?: string; events?: { type?: string; sub_type?: string | null; created_at?: string }[] }

/** Counted against the user's hours, and stops a second bot for the same meeting. */
const RUNNING: BotView['state'][] = ['planned', 'joining', 'recording', 'saving']

const REFUSED = ['request_to_join_denied', 'host_denied_permission', 'request_timed_out', 'host_client_cannot_grant_permission', 'waiting_room_timeout_exceeded']
const WHY: Record<string, string> = {
  request_to_join_denied: 'The host did not let the notetaker in.',
  host_denied_permission: 'The host did not allow recording.',
  request_timed_out: 'Nobody allowed the recording in time.',
  host_client_cannot_grant_permission: 'The host could not allow recording from their device.',
  waiting_room_timeout_exceeded: 'Nobody let the notetaker in from the waiting room.',
  meeting_not_started_waiting_for_host: 'The meeting did not start.',
  meeting_ended_before_bot_joined: 'The meeting was already over.',
  meeting_not_found: 'This meeting was not found. Check the link.',
  unable_to_connect_to_meeting: 'The link or its password is not right.',
  login_required: 'This meeting only lets in people who are logged in.',
  blocked_by_captcha: 'The meeting service blocked the notetaker.',
  out_of_credits: 'The notetaker service of this server has no hours left.',
  unpublished_zoom_app: 'Zoom is not fully set up on this server yet.',
  zoom_authorization_failed: 'Zoom is not fully set up on this server yet.',
  zoom_app_cannot_join_anonymously: 'Zoom is not fully set up on this server yet.'
}

/** What the service says, in our words. Without a finished recording there is nothing to count. */
export function readBot(b: ServiceBot): { state: BotView['state']; why: string | null; seconds: number } {
  const events = b.events ?? []
  const time = (e: { created_at?: string } | undefined): number => Date.parse(e?.created_at ?? '') || 0
  const sub = events.map((e) => e.sub_type ?? '').findLast((s) => s in WHY)
  const no = (): ReturnType<typeof readBot> => ({ state: sub && REFUSED.includes(sub) ? 'refused' : 'failed', why: sub ? WHY[sub] : 'The notetaker could not record this meeting.', seconds: 0 })
  switch (b.state) {
    case 'ready': case 'scheduled': case 'staged': return { state: 'planned', why: null, seconds: 0 }
    case 'joining': case 'waiting_room': case 'joined_not_recording': return { state: 'joining', why: null, seconds: 0 }
    case 'joined_recording_permission_denied': return no()
    case 'joined_recording': case 'joined_recording_paused': case 'joining_breakout_room': case 'leaving_breakout_room': return { state: 'recording', why: null, seconds: 0 }
    case 'leaving': case 'post_processing': return { state: 'saving', why: null, seconds: 0 }
  }
  const from = events.find((e) => e.type === 'recording_permission_granted') ?? events.find((e) => e.type === 'joined_meeting')
  if (b.recording_state !== 'complete' || !from) return no()
  const to = events.find((e) => ['meeting_ended', 'left_meeting', 'leave_requested', 'fatal_error'].includes(e.type ?? '') && time(e) >= time(from)) ?? events.at(-1)
  return { state: 'ready', why: null, seconds: Math.max(0, (time(to) - time(from)) / 1000) }
}

/** One bot service (Attendee) for Meet, Teams and Zoom. It brings only sound; our own app makes the text. */
export class Bots {
  private all
  private vault: Vault
  private pro: Pro | null
  private set: { key: string; url: string; freeSeconds: number }
  /** When a user's laptop last said that it is recording. In memory: enough for one server. */
  private laptops = new Map<string, number>()

  constructor(db: Db, vault: Vault, pro: Pro | null, set: { key: string; url: string; freeSeconds: number }) {
    this.all = db.collection<BotDoc>('bots')
    this.vault = vault
    this.pro = pro
    this.set = set
  }

  async prepare(): Promise<void> {
    await this.all.createIndex({ userId: 1, state: 1 })
    // The database itself refuses a second bot for the same meeting, also when a button is pressed twice.
    await this.all.createIndex({ userId: 1, linkId: 1 }, { unique: true, partialFilterExpression: { state: { $in: RUNNING } } })
  }

  private async service(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    const res = await fetch(this.set.url + path, {
      method, headers: { Authorization: `Token ${this.set.key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000)
    }).catch(() => null)
    if (!res) throw new Refused(503, 'The notetaker service is not answering. Please try again.', 60)
    if (res.status === 401 || res.status === 403) throw new Refused(503, 'The notetaker service did not accept the key of this server.')
    if (res.status === 402) throw new Refused(503, 'The notetaker service of this server has no hours left.')
    if (!res.ok) throw new Refused(res.status === 404 ? 404 : 502, 'The notetaker service refused this. Check the link and try again.')
    return (await res.json().catch(() => ({}))) as Record<string, unknown>
  }

  private open(d: BotDoc): Private {
    return this.vault.open(Buffer.isBuffer(d.data) ? d.data : Buffer.from(d.data.buffer), `${d.userId}/bot/${d._id}`) as Private
  }
  private linkId(userId: string, link: string): string {
    return createHash('sha256').update(this.vault.emailId(`${userId} ${link}`)).digest('hex')
  }

  /** Free hours for testing first, then those of the plan. What planned bots may still use is taken off. */
  private async left(userId: string): Promise<{ free: number; all: number }> {
    const mine = await this.all.find({ userId }, { projection: { free: 1, most: 1, state: 1, seconds: 1 } }).toArray()
    const free = Math.max(0, this.set.freeSeconds - mine.reduce((t, b) => t + b.free, 0))
    const waiting = mine.reduce((t, b) => t + (RUNNING.includes(b.state) ? b.most : 0), 0)
    return { free, all: Math.max(0, free + ((await this.pro?.botLeft(userId)) ?? 0) - waiting) }
  }

  async send(userId: string, ask: { link: string; name: string; title: string; agreed: boolean; at: number | null }): Promise<BotView> {
    if (!ask.agreed) throw new Refused(400, 'Everyone in the meeting has to agree first.')
    const link = meetingLink(ask.link)
    if (!link) throw new Refused(400, 'This is not a Google Meet, Microsoft Teams or Zoom link.')
    const name = botName(ask.name)
    const now = Date.now()
    const planned = ask.at !== null && ask.at > now + 60_000
    if (planned && ask.at! > now + 30 * 24 * HOUR * 1000) throw new Refused(400, 'This is too far in the future.')
    if (!planned && this.records(userId)) throw new Refused(409, 'Your laptop is recording now, so the notetaker is not needed.')
    const linkId = this.linkId(userId, link.url)
    const twice = new Refused(409, 'Your notetaker already goes to this meeting.')
    if (await this.all.findOne({ userId, linkId, state: { $in: RUNNING } })) throw twice
    const left = await this.left(userId)
    if (left.all < SHORTEST) throw new Refused(402, 'You have no notetaker hours left. They come with Pro.')
    const _id = randomUUID()
    const secret: Private = { link: link.url, title: ask.title || `${link.service} meeting`, name }
    const doc: BotDoc = {
      _id, userId, botId: '', linkId, service: link.service, data: this.vault.seal(secret, `${userId}/bot/${_id}`),
      at: new Date(planned ? ask.at! : now), state: planned ? 'planned' : 'joining', why: null, most: Math.min(LONGEST, left.all), seconds: null, free: 0
    }
    try {
      await this.all.insertOne(doc)
    } catch (e) {
      if ((e as { code?: number }).code === 11000) throw twice
      throw e
    }
    try {
      const r = await this.service('POST', '/bots', {
        meeting_url: link.url, bot_name: name,
        bot_chat_message: { to: 'everyone', message: `Hi, I am ${name}. I record the sound of this meeting for notes. If you do not agree, please say so, and the host can remove me.` },
        // Only sound, and no text there: the text is made by the user's own app.
        recording_settings: { format: 'mp3' }, transcription_settings: { enabled: false },
        automatic_leave_settings: { max_uptime_seconds: Math.floor(doc.most), waiting_room_timeout_seconds: 600 },
        ...(planned ? { join_at: doc.at.toISOString() } : {})
      })
      if (typeof r.id !== 'string' || !/^[\w-]{4,100}$/.test(r.id)) throw new Refused(502, 'The notetaker service sent an unexpected answer.')
      await this.all.updateOne({ _id }, { $set: { botId: r.id } })
      return this.view({ ...doc, botId: r.id })
    } catch (e) {
      await this.all.deleteOne({ _id })
      throw e
    }
  }

  private view(d: BotDoc): BotView {
    const { title, name } = this.open(d)
    return { id: d._id, service: d.service, title, name, at: d.at.getTime(), state: d.state, why: d.why }
  }

  /** Asks the service what became of a bot, and counts its time once. */
  private async look(d: BotDoc): Promise<BotDoc> {
    if (!d.botId || !RUNNING.includes(d.state)) return d
    let now
    try {
      now = readBot(await this.service('GET', `/bots/${d.botId}`))
    } catch (e) {
      if (!(e instanceof Refused) || e.code !== 404) return d
      now = { state: 'failed' as const, why: 'The notetaker service does not know this bot any more.', seconds: 0 }
    }
    if (now.state === d.state) return d
    const change: Partial<BotDoc> = { state: now.state, why: now.why }
    if (!RUNNING.includes(now.state)) {
      const seconds = Math.min(now.seconds, d.most)
      const free = Math.min(seconds, (await this.left(d.userId)).free)
      Object.assign(change, { seconds, free })
    }
    // Only one of two requests at the same moment gets to count.
    const r = await this.all.updateOne({ _id: d._id, state: d.state }, { $set: change })
    if (!r.modifiedCount) return (await this.all.findOne({ _id: d._id })) ?? d
    if (change.seconds) await this.pro?.useBot(d.userId, change.seconds - change.free!)
    return { ...d, ...change }
  }

  async list(userId: string): Promise<{ secondsLeft: number; bots: BotView[] }> {
    const mine = await this.all.find({ userId, state: { $ne: 'cancelled' } }, { sort: { at: -1 }, limit: 30 }).toArray()
    const now = await Promise.all(mine.map((d) => this.look(d)))
    return { secondsLeft: (await this.left(userId)).all, bots: now.map((d) => this.view(d)) }
  }

  private async mine(userId: string, id: string): Promise<BotDoc> {
    const d = await this.all.findOne({ _id: id, userId })
    if (!d) throw new Refused(404, 'Not found')
    return d
  }

  /** Passed straight on to the user's phone. Our server does not keep it. */
  async sound(userId: string, id: string): Promise<Readable> {
    const d = await this.look(await this.mine(userId, id))
    if (d.state !== 'ready') throw new Refused(409, 'The recording is not ready yet.', 30)
    const { url } = await this.service('GET', `/bots/${d.botId}/recording`)
    const at = new URL(String(url))
    if (at.protocol !== 'https:' && at.hostname !== '127.0.0.1') throw new Refused(502, 'The notetaker service sent an unexpected answer.')
    const res = await fetch(at, { signal: AbortSignal.timeout(600_000) }).catch(() => null)
    if (!res?.ok || !res.body) throw new Refused(502, 'The recording could not be read. Please try again.', 60)
    return Readable.fromWeb(res.body as ReadableStream)
  }

  /** Before the meeting: it does not go. During it: it leaves, and what it has is kept. After it: everything is deleted there. */
  async remove(userId: string, id: string): Promise<Record<string, never>> {
    const d = await this.look(await this.mine(userId, id))
    if (d.state === 'planned') await this.service('DELETE', `/bots/${d.botId}`)
    else if (d.state === 'joining' || d.state === 'recording') await this.service('POST', `/bots/${d.botId}/leave`)
    else if (d.state === 'saving') throw new Refused(409, 'The recording is still being saved. Try again in a minute.', 60)
    else if (d.state === 'ready') await this.wipe(d)
    if (d.state === 'recording') return {}
    // What was used stays counted.
    await this.all.updateOne({ _id: d._id }, { $set: { state: 'cancelled' } })
    return {}
  }

  private async wipe(d: BotDoc): Promise<void> {
    await this.service('POST', `/bots/${d.botId}/delete_data`).catch((e: unknown) => {
      if (!(e instanceof Refused) || e.code !== 404) throw e
    })
  }

  private records(userId: string): boolean {
    return Date.now() - (this.laptops.get(userId) ?? 0) < LAPTOP_MS
  }

  /** The laptop wins: a bot in the same user's name leaves. A bot for later is left alone. */
  async laptop(userId: string, recording: boolean): Promise<void> {
    if (!recording) return void this.laptops.delete(userId)
    this.laptops.set(userId, Date.now())
    for (const old of await this.all.find({ userId, state: { $in: ['joining', 'recording', 'planned'] }, at: { $lte: new Date() } }).toArray()) {
      const d = await this.look(old)
      if (d.state !== 'joining' && d.state !== 'recording') continue
      await this.service('POST', `/bots/${d.botId}/leave`).catch(() => {})
      if (d.state === 'joining') await this.all.updateOne({ _id: d._id, state: 'joining' }, { $set: { state: 'laptop', why: 'Your laptop recorded this meeting, so the notetaker left.' } })
    }
  }

  /** The account was deleted: nothing of it stays at the service either. */
  async forget(userId: string): Promise<void> {
    for (const d of await this.all.find({ userId, state: { $ne: 'cancelled' } }).toArray()) {
      const act = RUNNING.includes(d.state) && d.state !== 'saving' ? (d.state === 'planned' ? ['DELETE', ''] : ['POST', '/leave']) : ['POST', '/delete_data']
      await this.service(act[0], `/bots/${d.botId}${act[1]}`).catch(() => {})
      // What a leaving bot already recorded can be deleted only a little later.
      if (d.state === 'recording' || d.state === 'saving') setTimeout(() => void this.wipe(d).catch(() => {}), 10 * 60_000).unref()
    }
    await this.all.deleteMany({ userId })
  }
}
