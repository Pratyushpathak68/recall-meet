// Uses the real MongoDB from .env, in a new database that is removed at the end. Run: npx vitest run --config tests/real.config.ts server
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import type { Db, MongoClient } from 'mongodb'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../server/app'
import { Bots } from '../server/bots'
import { connect } from '../server/connect'
import type { Google } from '../server/google'
import { Vault } from '../server/crypto'
import { Mail, type Letter } from '../server/mail'
import { Pro } from '../server/pro'
import type { MailBox } from '../src/shared/mail'
import { TIERS } from '../src/shared/tiers'
import { makeConsent } from '../src/main/consent'
import { Prompts } from '../src/main/prompts'
import { Store } from '../src/main/store'
import { Sync, type SavedLogin } from '../src/main/sync'
import { Safe } from '../src/main/safe'

const safe = new Safe(Buffer.alloc(32, 7))
let client: MongoClient
let db: Db
let server: Server
let base: string
const dir = mkdtempSync(join(tmpdir(), 'recall-'))
beforeAll(async () => {
  client = await connect(parseEnv(readFileSync('.env', 'utf8')).MONGODB_URI!)
  db = client.db(`recallmeet_test_${randomBytes(4).toString('hex')}`)
  server = createServer(await createApp(db, new Vault(randomBytes(32).toString('hex'))))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}, 60_000)
afterAll(async () => {
  server?.close()
  await db?.dropDatabase()
  await client?.close()
  rmSync(dir, { recursive: true, force: true })
}, 30_000)

const post = async (path: string, body: unknown, token = '', method = 'POST') => {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}` }, body: method === 'GET' ? undefined : JSON.stringify(body) })
  return { code: r.status, body: await r.json() }
}
function laptop(name: string, url = base) {
  const store = new Store(join(dir, name, 'meetings'), safe)
  let saved: SavedLogin | null = null
  const prompts = new Prompts(join(dir, `${name}.json`), () => store.owner, () => {}, safe)
  const sync = new Sync(store, { get: () => saved, set: (x) => void (saved = x) }, join(dir, name, 'sync.json'), url, () => false, () => {}, () => {}, prompts)
  const enter = async (path: '/api/login' | '/api/register', email: string, password = 'long password 1') => {
    await sync.enter(path, { name: 'Test', email, password })
    sync.stop()
  }
  const run = async () => { await sync.run(); sync.stop(); return sync.account() }
  const add = (t: number, text: string) => {
    const m = store.create('Meet', makeConsent('everyone', null), t)
    store.update(m.id, (x) => { x.status = 'done'; x.segments = [{ source: 'them', start: 1, end: 2, text }, { source: 'you', start: 3, end: 4, text: 'haan' }] })
    return m.id
  }
  return { store, prompts, sync, enter, run, add, token: () => saved!.token }
}
const T = 1_790_000_000_000

it('login rules, and one user cannot reach another', async () => {
  const a = laptop('a0')
  await a.enter('/api/register', 'A0@example.com')
  await expect(a.enter('/api/register', 'a0@example.com')).rejects.toThrow('already has an account')
  await expect(a.enter('/api/login', 'a0@example.com', 'wrong password')).rejects.toThrow('wrong')
  expect((await post('/api/login', { email: { $ne: null }, password: { $ne: null } })).code).toBe(403)
  expect((await post('/api/register', { name: 'x', email: 'b@example.com', password: 'short' })).code).toBe(400)
  const id = a.add(T, 'Secret budget')
  await a.run()

  const b = laptop('b0')
  await b.enter('/api/register', 'b0@example.com')
  expect((await post(`/api/meetings/${id}`, null, b.token(), 'GET')).code).toBe(404)
  await post(`/api/meetings/${id}`, null, b.token(), 'DELETE')
  await post(`/api/meetings/${id}`, { meeting: { id, title: 'hacked' }, base: 1 }, b.token(), 'PUT')
  expect((await post('/api/meetings', null, b.token(), 'GET')).body.meetings).toEqual([])
  expect((await post(`/api/meetings/${id}`, null, a.token(), 'GET')).body.meeting.segments[0].text).toBe('Secret budget')
  expect((await post('/api/meetings', null, '', 'GET')).code).toBe(401)

  const raw = JSON.stringify([await db.collection('meetings').find().toArray(), await db.collection('users').find().toArray(), await db.collection('sessions').find().toArray()])
  for (const s of ['Secret', 'example.com', 'long password', a.token()]) expect(raw).not.toContain(s)
  for (const m of await db.collection('meetings').find().toArray()) expect(Buffer.from(m.data.buffer).toString('latin1')).not.toContain('Secret')

  // Same laptop, other account: the first user's meeting is not shown and not uploaded.
  await a.sync.logout()
  expect(a.store.list()).toEqual([])
  await a.enter('/api/login', 'b0@example.com')
  await a.run()
  expect(a.store.list()).toEqual([])
  expect((await post('/api/meetings', null, a.token(), 'GET')).body.meetings).toEqual([])
}, 40_000)

it('two laptops: same meeting, both change it, private, delete', async () => {
  const one = laptop('one')
  const two = laptop('two')
  const id = one.add(T, 'hum Friday tak karenge')
  await one.enter('/api/register', 'two@example.com')
  await two.enter('/api/login', 'two@example.com')
  expect((await one.run()).state).toBe('idle')
  await two.run()
  expect(two.store.get(id)).toMatchObject({ segments: [{ text: 'hum Friday tak karenge' }, {}] })

  const fix = (l: typeof one, i: number, text: string) => l.store.update(id, (m) => { m.segments[i].original = m.segments[i].text; m.segments[i].text = text })
  fix(one, 0, 'hum Monday tak karenge')
  fix(two, 1, 'haan ji')
  await one.run(); await two.run(); await one.run()
  for (const l of [one, two]) expect(l.store.get(id)!.segments.map((s) => s.text)).toEqual(['hum Monday tak karenge', 'haan ji'])

  // A meeting whose text is not complete waits.
  const half = one.add(T + 1, 'half')
  one.store.update(half, (m) => void (m.pending = [{ source: 'them', start: 5, end: 9 }]))
  await one.run(); await two.run()
  expect(two.store.get(half)).toBeNull()

  one.store.update(id, (m) => void (m.private = true))
  await one.run(); await two.run()
  expect([!!one.store.get(id), two.store.get(id)]).toEqual([true, null])
  one.store.update(id, (m) => void (m.private = false))
  await one.run(); await two.run()
  expect(two.store.get(id)).not.toBeNull()

  two.store.remove(id)
  two.sync.removed(id)
  await two.run(); await one.run()
  expect(one.store.get(id)).toBeNull()
}, 60_000)

it('saved prompts reach the other laptop, encrypted, and deleted ones stay deleted', async () => {
  const one = laptop('p1')
  const two = laptop('p2')
  const early = one.prompts.save({ name: 'Client mood', text: 'Hidden words' })
  await one.enter('/api/register', 'prompts@example.com')
  await two.enter('/api/login', 'prompts@example.com')
  two.prompts.save({ name: 'Second', text: 'y' })
  await one.run(); await two.run(); await one.run()
  for (const l of [one, two]) expect(l.prompts.list().map((p) => p.name).sort()).toEqual(['Client mood', 'Second'])
  for (const p of await db.collection('prompts').find().toArray()) expect(Buffer.from(p.data.buffer).toString('latin1')).not.toContain('Hidden')
  two.prompts.remove(early.id)
  await two.run(); await one.run()
  expect(one.prompts.list().map((p) => p.name)).toEqual(['Second'])
  const other = laptop('p3')
  await other.enter('/api/register', 'prompts2@example.com')
  expect((await other.run()).state).toBe('idle')
  expect(other.prompts.list()).toEqual([])
  await one.sync.deleteAccount('long password 1')
  expect(await db.collection('prompts').countDocuments()).toBe(0)
}, 60_000)

it('a lost folder does not delete anything online; deleting the account does', async () => {
  const l = laptop('lost')
  await l.enter('/api/register', 'lost@example.com')
  const id = l.add(T, 'keep me')
  await l.run()
  rmSync(join(dir, 'lost', 'meetings', id), { recursive: true })
  await l.run()
  expect(l.store.get(id)!.segments[0].text).toBe('keep me')
  await expect(l.sync.deleteAccount('nope nope nope')).rejects.toThrow('wrong')
  const user = l.sync.account().user!.id
  await l.sync.deleteAccount('long password 1')
  expect(await db.collection('meetings').countDocuments({ userId: user })).toBe(0)
  expect(l.store.get(id)).not.toBeNull()
}, 40_000)

it('offline: nothing is lost, and it goes up later', async () => {
  let up = true
  const proxy = createServer((req, res) => {
    if (!up) return void req.socket.destroy()
    const parts: Buffer[] = []
    req.on('data', (d) => parts.push(d)).on('end', async () => {
      const r = await fetch(base + req.url, { method: req.method, headers: { Authorization: req.headers.authorization ?? '' }, body: parts.length ? Buffer.concat(parts) : undefined })
      res.writeHead(r.status).end(await r.text())
    })
  })
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))
  const l = laptop('off', `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`)
  await l.enter('/api/register', 'off@example.com')
  up = false
  const id = l.add(T, 'made offline')
  expect((await l.run()).state).toBe('offline')
  expect(l.store.get(id)).not.toBeNull()
  up = true
  expect((await l.run()).state).toBe('idle')
  expect((await post(`/api/meetings/${id}`, null, l.token(), 'GET')).code).toBe(200)
  proxy.close()
}, 40_000)

it('Pro: only a full payment counts, and the limits hold', async () => {
  // Stand-ins for Razorpay, ElevenLabs and RecallMeet AI: no money and no keys.
  let status = 'created', amount = 0, speechWorks = true, links = 0, heard = 0
  const outside = createServer((q, r) => void q.on('data', () => {}).on('end', () => {
    const send = (code: number, v: unknown) => r.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v))
    if (q.url === '/payment_links') return send(200, { id: `plink_${++links}`, short_url: 'https://rzp.io/i/x' })
    if (q.url!.startsWith('/payment_links/')) return send(200, { id: q.url!.split('/').at(-1), currency: 'INR', status, amount_paid: amount })
    if (q.url === '/speech-to-text') return speechWorks ? (heard++, send(200, { language_code: 'hin', words: [] })) : send(500, {})
    send(404, {})
  }))
  await new Promise<void>((r) => outside.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`
  const keys = { elevenlabs: 'x', recallAi: '', groq: 'x', razorpayId: 'rzp_test_x', razorpaySecret: 'x', live: false }
  const make = (k = keys) => new Pro(db, k, { elevenlabs: url, recallAi: url, groq: url, razorpay: url })
  expect(() => make({ ...keys, razorpayId: 'rzp_live_x' })).toThrow('live')
  const pro = make()
  await pro.prepare()
  const [me, other] = ['pro-me', 'pro-other']
  const second = Buffer.alloc(32_000)
  const payments = db.collection<{ _id: string; userId: string; seconds: number }>('payments')
  const used = async () => (await payments.findOne({ userId: me }))!.seconds

  await expect(pro.speech(me, second, 'hi')).rejects.toThrow('need Pro')
  await expect(pro.buy(me, 'free')).rejects.toThrow('does not exist')
  await pro.buy(me, 'pro')
  await pro.buy(me, 'pro')
  expect(links).toBe(1)
  status = 'paid'
  amount = TIERS[0].price - 1
  expect((await pro.plan(me)).pro).toBeNull()
  amount = TIERS[0].price
  // Looked at by several requests at the same moment: still one period.
  const plans = await Promise.all([pro.plan(me), pro.plan(me), pro.plan(me)])
  expect(plans.every((p) => p.pro!.until < Date.now() + 31 * 86_400_000)).toBe(true)
  expect((await pro.plan(me)).pro).toMatchObject({ name: 'Pro', seconds: 72_000, secondsLeft: 72_000, requestsLeft: 1500 })
  expect((await pro.plan(other)).pro).toBeNull()

  speechWorks = false
  await expect(pro.speech(me, second, 'hi')).rejects.toThrow('not answering')
  expect(await used()).toBe(0)
  speechWorks = true
  await payments.updateOne({ userId: me }, { $set: { seconds: 72_000 - 3 } })
  heard = 0
  const many = await Promise.allSettled(Array.from({ length: 12 }, () => pro.speech(me, second, 'hi')))
  expect(many.filter((r) => r.status === 'fulfilled').length).toBe(3)
  expect(heard).toBe(3)
  expect(await used()).toBe(72_000)

  // The same plan again starts after the first one. The bigger one starts at once.
  await pro.buy(me, 'pro')
  const longer = (await pro.plan(me)).pro!
  expect(longer.until).toBeGreaterThan(Date.now() + 59 * 86_400_000)
  expect(longer.secondsLeft).toBe(0)
  amount = TIERS[1].price
  await pro.buy(me, 'plus')
  expect((await pro.plan(me)).pro).toMatchObject({ name: 'Pro Plus', secondsLeft: 180_000 })

  // Test payments are worth nothing on a server that takes real money.
  expect((await make({ ...keys, razorpayId: 'rzp_live_x', live: true }).plan(me)).pro).toBeNull()
  await pro.forget(me)
  expect(await payments.countDocuments({ userId: me })).toBe(0)
  outside.close()
}, 60_000)

it('the notetaker: one per meeting, the laptop wins, and nobody reaches the bot of another user', async () => {
  // A stand-in for the bot service.
  const calls: string[] = []
  const bots = new Map<string, Record<string, unknown>>()
  const outside = createServer((q, r) => void q.on('data', () => {}).on('end', () => {
    const send = (code: number, v: unknown) => r.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v))
    calls.push(`${q.method} ${q.url}`)
    if (q.url === '/bots') {
      const id = `bot_${bots.size + 1}abc`
      bots.set(id, { id, state: 'joining' })
      return send(201, { id })
    }
    const id = q.url!.split('/')[2]
    send(bots.has(id) ? 200 : 404, bots.get(id) ?? {})
  }))
  await new Promise<void>((r) => outside.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`
  const vault = new Vault(randomBytes(32).toString('hex'))
  const own = createServer(await createApp(db, vault, null, new Bots(db, vault, null, { key: 'x', url, freeSeconds: 7200 }), ['https://localhost']))
  await new Promise<void>((r) => own.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(own.address() as AddressInfo).port}`
  const me = laptop('bot1', at)
  const other = laptop('bot2', at)
  await me.enter('/api/register', 'bot1@example.com')
  await other.enter('/api/register', 'bot2@example.com')
  const ask = (link: string, more = {}) => ({ link, name: 'Asha', title: 'Private title', agreed: true, at: null, ...more })
  const send = (l: typeof me, a: object) => l.sync.request('POST', '/api/bots', a) as unknown as Promise<{ id: string; name: string }>
  const meet = 'https://meet.google.com/abc-defg-hij'
  const later = { at: Date.now() + 3_600_000 }
  try {
    await expect(send(me, ask(meet, { agreed: false }))).rejects.toThrow('agree')
    await expect(send(me, ask('https://example.com/abc'))).rejects.toThrow('not a Google Meet')
    // Pressed many times at once: one bot.
    const many = await Promise.allSettled(Array.from({ length: 5 }, () => send(me, ask(meet, later))))
    expect(many.filter((x) => x.status === 'fulfilled').length).toBe(1)
    expect(calls.filter((c) => c === 'POST /bots').length).toBe(1)
    const planned = (many.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<{ id: string; name: string }>).value
    expect(planned.name).toBe('Asha Notetaker')
    bots.get('bot_1abc')!.state = 'scheduled'

    for (const [method, path] of [['DELETE', ''], ['GET', '/sound']]) await expect(other.sync.request(method, `/api/bots/${planned.id}${path}`)).rejects.toThrow('Not found')
    expect((await other.sync.request('GET', '/api/bots')).bots).toEqual([])
    expect(JSON.stringify(await db.collection('bots').find().toArray())).not.toMatch(/abc-defg|Private|Asha/)
    // Both hours are kept for the planned one.
    await expect(send(me, ask('https://zoom.us/j/123456789'))).rejects.toThrow('hours left')
    await me.sync.request('DELETE', `/api/bots/${planned.id}`)
    expect(calls).toContain('DELETE /bots/bot_1abc')

    await me.sync.request('POST', '/api/laptop', { recording: true })
    await expect(send(me, ask(meet))).rejects.toThrow('laptop is recording')
    await me.sync.request('POST', '/api/laptop', { recording: false })
    await send(me, ask(meet))
    await me.sync.request('POST', '/api/laptop', { recording: true })
    expect(calls).toContain('POST /bots/bot_2abc/leave')
    expect(await me.sync.request('GET', '/api/bots')).toMatchObject({ secondsLeft: 7200, bots: [{ state: 'laptop' }] })

    await expect(me.sync.request('POST', '/api/calendar', { address: 'http://127.0.0.1:1/x.ics' })).rejects.toThrow('iCal')
    await expect(me.sync.request('POST', '/api/calendar', { address: 'https://calendar.google.com.example.com/x.ics' })).rejects.toThrow('iCal')

    const from = (origin: string) => fetch(`${at}/api/health`, { method: 'OPTIONS', headers: { Origin: origin } }).then((r) => [r.status, r.headers.get('access-control-allow-origin')])
    expect([await from('https://localhost'), await from('https://evil.example')]).toEqual([[204, 'https://localhost'], [403, null]])

    await me.sync.deleteAccount('long password 1')
    expect(await db.collection('bots').countDocuments()).toBe(0)
  } finally {
    own.close()
    outside.close()
  }
}, 60_000)

it('free day: works without Pro, the key stays on the server, and the limit holds', async () => {
  let works = true, bigWorks = true, retry = '7', heard = 0, auth = '', sent = ''
  const outside = createServer((q, r) => void q.on('data', (d) => (sent += d)).on('end', () => {
    const big = sent.includes('gpt-oss-120b')
    sent = ''
    auth = q.headers.authorization ?? ''
    if (!works || (big && !bigWorks)) return r.writeHead(429, { 'retry-after': retry }).end('{}')
    r.setHeader('x-ratelimit-remaining-requests', '88')
    if (q.url === '/audio/transcriptions') {
      heard++
      return r.end(JSON.stringify({ language: 'Hindi', segments: [{ start: 0, end: 1, text: ' haan ' }] }))
    }
    r.end(JSON.stringify({ choices: [{ message: { content: big ? 'big' : 'small' } }] }))
  }))
  await new Promise<void>((r) => outside.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`
  const make = (groq: string) => new Pro(db, { elevenlabs: '', recallAi: '', groq, razorpayId: '', razorpaySecret: '', live: false }, { groq: url }, { seconds: 5, requests: 3 })
  const pro = make('gsk_secret')
  const own = createServer(await createApp(db, new Vault(randomBytes(32).toString('hex')), pro))
  await new Promise<void>((r) => own.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(own.address() as AddressInfo).port}`
  try {
    const second = Buffer.alloc(32_000)
    const nobody = await fetch(`${at}/api/free/speech`, { method: 'POST', body: second })
    expect(nobody.status).toBe(401)
    const l = laptop('free1', at)
    await l.enter('/api/register', 'free1@example.com')
    await expect(l.sync.request('POST', '/api/pro/speech', second)).rejects.toThrow('need Pro')

    works = false
    await expect(l.sync.request('POST', '/api/free/speech', second)).rejects.toMatchObject({ code: 503, retryAfter: 7 })
    retry = '900'
    await expect(l.sync.request('POST', '/api/free/chat', { system: 'a', user: 'b' })).rejects.toThrow('many people')
    works = true
    // What failed cost nothing. Many at once stay under the limit, also on the first use of a day.
    const many = await Promise.allSettled(Array.from({ length: 9 }, () => l.sync.request('POST', '/api/free/speech', second)))
    expect([many.filter((r) => r.status === 'fulfilled').length, heard]).toEqual([5, 5])
    const no = (many.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason
    expect(no).toMatchObject({ code: 429, message: expect.stringContaining('today') })
    expect(no.retryAfter).toBeGreaterThan(0)
    expect(no.retryAfter).toBeLessThanOrEqual(86_400)
    // The big model is used up: the smaller one answers, and it counts once.
    bigWorks = false
    expect(await l.sync.request('POST', '/api/free/chat', { system: 'a', user: 'b' })).toEqual({ text: 'small' })
    bigWorks = true
    expect(await l.sync.request('POST', '/api/free/chat', { system: 'a', user: 'b' })).toEqual({ text: 'big' })
    const chats = await Promise.allSettled(Array.from({ length: 5 }, () => l.sync.request('POST', '/api/free/chat', { system: 'a', user: 'b' })))
    expect(chats.filter((r) => r.status === 'fulfilled').length).toBe(1)

    const plan = await l.sync.request('GET', '/api/plan')
    expect(plan.free).toEqual({ seconds: 5, requests: 3, secondsLeft: 0, requestsLeft: 0, until: expect.any(Number) })
    expect(Math.abs((plan.free as { until: number }).until - Date.now() - 3 * 86_400_000)).toBeLessThan(120_000)
    expect(auth).toBe('Bearer gsk_secret')
    expect(JSON.stringify(plan)).not.toContain('gsk_')
    const other = laptop('free2', at)
    await other.enter('/api/register', 'free2@example.com')
    expect((await other.sync.request('GET', '/api/plan')).free).toMatchObject({ secondsLeft: 5 })
    expect((await make('').plan('x')).free).toBeNull()
    // Three days later: a new day does not help any more.
    const before = heard
    await db.collection('users').updateMany({}, { $set: { createdAt: new Date(Date.now() - 3 * 86_400_000) } })
    await expect(other.sync.request('POST', '/api/free/speech', second)).rejects.toMatchObject({ code: 402, message: expect.stringContaining('3 free days') })
    await expect(other.sync.request('POST', '/api/free/chat', { system: 'a', user: 'b' })).rejects.toMatchObject({ code: 402 })
    expect((await other.sync.request('GET', '/api/plan')).free).toMatchObject({ secondsLeft: 0, requestsLeft: 0 })
    expect(heard).toBe(before)
    await l.sync.deleteAccount('long password 1')
    expect(await db.collection('freedays').countDocuments()).toBe(0)
  } finally {
    own.close()
    outside.close()
  }
}, 60_000)

it('Google never takes over an account that has a password', async () => {
  const person = { sub: 'g1', name: 'Test', email: 'g-old@example.com' }
  const fake = { finish: () => person } as unknown as Google
  const own = createServer(await createApp(db, new Vault(randomBytes(32).toString('hex')), null as never, null, [], fake))
  await new Promise<void>((r) => own.listen(0, '127.0.0.1', r))
  const send = async (path: string, body: unknown, token = '') => {
    const r = await fetch(`http://127.0.0.1:${(own.address() as AddressInfo).port}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    return { code: r.status, body: (await r.json()) as { token: string; user: { id: string } } }
  }
  const finish = () => send('/api/google/finish', { code: 'c', verifier: 'v' })
  expect((await send('/api/register', { name: 'Test', email: person.email, password: 'long password 1' })).code).toBe(200)
  expect((await finish()).code).toBe(409)
  person.email = 'g-new@example.com'
  const first = await finish()
  expect(first.code).toBe(200)
  person.email = 'g-changed@example.com'
  expect((await finish()).body.user.id).toBe(first.body.user.id)
  expect((await send('/api/login', { email: 'g-new@example.com', password: '' })).code).not.toBe(200)
  expect((await send('/api/login', { email: 'g-new@example.com', password: 'g-new@example.com' })).code).toBe(403)
  expect((await send('/api/delete-account', { password: 'wrong' }, first.body.token)).code).toBe(403)
  expect((await send('/api/delete-account', { password: 'G-new@example.com' }, first.body.token)).code).toBe(200)
  own.close()
})

it('only the owner has the biggest plan without paying', async () => {
  const pro = new Pro(db, { elevenlabs: 'x', recallAi: '', groq: 'x', razorpayId: '', razorpaySecret: '', live: false })
  const vault = new Vault(randomBytes(32).toString('hex'))
  const person = { sub: 'own1', name: 'Test', email: 'own-google@example.com' }
  const fake = { finish: () => person } as unknown as Google
  const open = async (local: boolean) => {
    const s = createServer(await createApp(db, vault, pro, null, [], fake, { emails: ['Own@example.com', 'own-google@example.com'], local }))
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
    return { s, at: `http://127.0.0.1:${(s.address() as AddressInfo).port}` }
  }
  const [online, here] = [await open(false), await open(true)]
  const call = async (at: string, path: string, body?: unknown, token = '') => (await fetch(at + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })).json()
  try {
    const mine = (await call(here.at, '/api/register', { name: 'Test', email: 'own@example.com', password: 'long password 1' })).token
    const other = (await call(here.at, '/api/register', { name: 'Test', email: 'own2@example.com', password: 'long password 1' })).token
    // Online, a typed email proves nothing.
    expect((await call(online.at, '/api/plan', undefined, mine)).pro).toBeNull()
    expect((await call(here.at, '/api/plan', undefined, other)).pro).toBeNull()
    const plans = await Promise.all([1, 2, 3].map(() => call(here.at, '/api/plan', undefined, mine)))
    for (const p of plans) expect(p.pro).toMatchObject({ name: 'Pro Plus', seconds: 50 * 3600, requests: 4000 })
    const google = (await call(online.at, '/api/google/finish', { code: 'c', verifier: 'v' })).token
    expect((await call(online.at, '/api/plan', undefined, google)).pro.name).toBe('Pro Plus')
    expect(await db.collection('payments').countDocuments({ amount: 0 })).toBe(2)
    await call(here.at, '/api/delete-account', { password: 'long password 1' }, mine)
    expect(await db.collection('payments').countDocuments({ amount: 0 })).toBe(1)
  } finally {
    online.s.close()
    here.s.close()
  }
}, 60_000)

it('emails: proved address, checked first, sent on time, stopped by the receiver', async () => {
  const letters: Letter[] = []
  let works = true
  const vault = new Vault(randomBytes(32).toString('hex'))
  const mail = new Mail(db, vault, async (l) => { if (!works) throw Object.assign(new Error('x'), { code: 'EAUTH' }); letters.push(l) }, 'https://server.example')
  const own = createServer(await createApp(db, vault, null, null, [], null, null, 0, mail))
  await new Promise<void>((r) => own.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(own.address() as AddressInfo).port}`
  const rows = db.collection<{ _id: string; next: Date | null }>('reminders')
  const due = async () => { await rows.updateMany({ state: 'on' }, { $set: { next: new Date(Date.now() - 1000) } }); await mail.tick() }
  try {
    const l = laptop('mail1', at)
    await l.enter('/api/register', 'mail1@example.com')
    const ask = (b: object) => l.sync.request('POST', '/api/mail', b)
    const soon = Date.now() + 3_600_000
    const me = { kind: 'me', to: null, tasks: ['Send budget'], note: '', due: soon, at: [soon], until: null, task: 'm/1', agreed: true }
    await expect(ask(me)).rejects.toThrow('prove your email')
    await l.sync.request('POST', '/api/mail/code', {})
    const code = /\d{6}/.exec(letters[0].text)![0]
    await expect(l.sync.request('POST', '/api/mail/prove', { code: '000000' })).rejects.toThrow('not right')
    await l.sync.request('POST', '/api/mail/prove', { code })
    await expect(ask({ ...me, agreed: false })).rejects.toThrow('check the email')
    await expect(ask({ ...me, at: [Date.now() - 9e6] })).rejects.toThrow('still to come')
    await ask(me)
    await mail.tick()
    expect(letters.length).toBe(1)
    await due()
    await mail.tick()
    expect(letters.length).toBe(2)
    expect(letters[1]).toMatchObject({ to: { email: 'mail1@example.com' }, subject: 'Reminder: Send budget' })

    // Work for somebody goes at once. No links, and nothing readable in the database.
    const give = { ...me, kind: 'assign', to: { name: 'Riya <b>', email: 'Riya@Example.org' }, task: 'm/2' }
    await expect(ask({ ...give, tasks: ['Look at evil.com'] })).rejects.toThrow('Links')
    await ask(give)
    for (let i = 0; i < 50 && letters.length < 3; i++) await new Promise((r) => setTimeout(r, 100))
    expect(letters[2]).toMatchObject({ to: { email: 'riya@example.org' }, subject: 'Test gave you work: Send budget', replyTo: { email: 'mail1@example.com' } })
    expect(letters[2].html).not.toContain('<b>')
    expect(JSON.stringify(await rows.find().toArray())).not.toMatch(/riya|budget/i)
    // Finished in the app: the reminder that was still to come does not go.
    await l.sync.request('POST', '/api/mail/finished', { task: 'm/2' })
    await due()
    expect(letters.length).toBe(3)

    // A plan comes every day until its last day.
    await ask({ ...me, kind: 'plan', to: { name: 'Riya', email: 'riya@example.org' }, task: null, until: soon + 86_400_000 })
    await rows.updateOne({ kind: 'plan' }, { $set: { next: new Date(soon - 7_200_000) } })
    await mail.tick()
    const plan = (await rows.findOne({ kind: 'plan' }))!
    expect([letters.length, plan.next!.getTime() - soon]).toEqual([4, 86_400_000 - 7_200_000])

    // A wrong password of the mail account: nothing is lost, and it is tried again.
    works = false
    await due()
    works = true
    expect((await l.sync.request('GET', '/api/mail') as unknown as MailBox).list[0]).toMatchObject({ state: 'on', sent: 1 })

    // Opening the link does nothing yet; pressing the button does.
    const link = `${at}${letters[3].stop!.slice('https://server.example'.length)}`
    expect(await (await fetch(link)).text()).toContain('<form method="post"')
    expect((await rows.findOne({ kind: 'plan' }) as unknown as { state: string }).state).toBe('on')
    expect(await (await fetch(link, { method: 'POST' })).text()).toContain('Done')
    await due()
    expect(letters.length).toBe(4)
    await expect(ask({ ...give, task: null })).rejects.toThrow('does not want')

    const other = laptop('mail2', at)
    await other.enter('/api/register', 'mail2@example.com')
    await other.sync.request('DELETE', `/api/mail/${plan._id}`)
    expect(await rows.countDocuments()).toBe(3)
    expect((await other.sync.request('GET', '/api/mail') as unknown as MailBox).list).toEqual([])
    await l.sync.deleteAccount('long password 1')
    expect(await rows.countDocuments()).toBe(0)
  } finally {
    own.close()
  }
}, 60_000)
