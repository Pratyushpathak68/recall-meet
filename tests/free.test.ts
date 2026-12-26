import { expect, it } from 'vitest'
import type { Groq } from '../src/main/groq'
import { AnyAi, FreeAi, ProAi } from '../src/main/pro'
import { needsPlan } from '../src/shared/tiers'
import type { Plan } from '../src/shared/types'

function setup() {
  const calls: string[] = []
  const on = { text: true, pro: false, key: false }
  const server = { fail: 0, request: async (_m: string, path: string) => {
    calls.push(path.split('?')[0])
    if (server.fail-- > 0) throw Object.assign(new Error('The AI is busy.'), { code: 503, retryAfter: 5 })
    return { text: 'from server', segments: [{ start: 0, end: 1, text: 'haan' }], left: 88, lines: [] }
  } }
  const own = { requestsLeft: 12, chat: async () => 'own', transcribe: async () => ({ segments: [], language: null }) } as unknown as Groq
  const pro = new ProAi(server, () => 'auto', () => {})
  const slept: number[] = []
  const free = new FreeAi(server, pro, () => 'auto', async (ms) => void slept.push(ms))
  const ai = new AnyAi(own, pro, free, () => on.text, () => on.pro, () => on.key)
  const plan = (p: Partial<Plan>) => pro.set({ canBuy: false, test: true, days: 30, tiers: [], services: ['ElevenLabs'], pro: null, ...p } as Plan)
  return { calls, on, server, ai, plan, slept }
}
const FREE = { seconds: 3600, requests: 30, secondsLeft: 3600, requestsLeft: 30 }
const PRO = { name: 'Pro', until: Date.now() + 9e8, seconds: 10, requests: 10, secondsLeft: 10, requestsLeft: 10 }

it('logged in without a key: the server answers', async () => {
  const { ai, plan, calls } = setup()
  expect(ai.ready).toBe(false)
  plan({ free: FREE })
  expect(ai.ready).toBe(true)
  expect(await ai.chat('a', 'b')).toBe('from server')
  expect((await ai.transcribe(Buffer.alloc(32_000), 40, 'them')).segments).toEqual([{ source: 'them', start: 40, end: 41, text: 'haan' }])
  expect(calls).toEqual(['/api/free/chat', '/api/free/speech'])
  expect(ai.requestsLeft).toBe(60)
})

it('with the text switched off nothing is sent to the server', async () => {
  const { ai, plan, calls, on } = setup()
  plan({ free: FREE, pro: PRO })
  on.text = false
  on.pro = true
  expect(ai.ready).toBe(false)
  await ai.chat('a', 'b')
  await ai.transcribe(Buffer.alloc(32_000), 0, 'them')
  expect(calls).toEqual([])
})

it('Pro only when it is switched on, then the own key, then free', async () => {
  const { ai, plan, calls, on } = setup()
  plan({ free: FREE, pro: PRO })
  await ai.chat('a', 'b')
  on.pro = true
  await ai.chat('a', 'b')
  expect(calls).toEqual(['/api/free/chat', '/api/pro/chat'])
  on.pro = false
  on.key = true
  expect([await ai.chat('a', 'b'), ai.requestsLeft, calls.length]).toEqual(['own', 12, 2])
})

it('a short wait does not break a question', async () => {
  const { ai, plan, server, slept } = setup()
  plan({ free: FREE })
  server.fail = 2
  expect(await ai.chat('a', 'b')).toBe('from server')
  expect(slept).toEqual([5500, 5500])
})

it('says why a plan is needed', () => {
  const now = Date.now()
  const day = { ...FREE, until: now + 1000 }
  expect(needsPlan(null, true)).toBeNull()
  expect(needsPlan({ free: day, pro: null }, false, now)).toBeNull()
  expect(needsPlan({ free: FREE, pro: null }, false, now)).toBeNull()
  expect(needsPlan({ free: { ...day, until: now }, pro: null }, false, now)).toBe('trial')
  expect(needsPlan({ free: { ...day, secondsLeft: 40 }, pro: null }, false, now)).toBe('today')
  expect(needsPlan({ free: { ...day, requestsLeft: 0 }, pro: null }, false, now)).toBe('today')
  const big = { ...PRO, secondsLeft: 5000 }
  expect(needsPlan({ free: { ...day, until: 0 }, pro: big }, true, now)).toBeNull()
  expect(needsPlan({ free: { ...day, until: 0 }, pro: big }, false, now)).toBe('off')
  expect(needsPlan({ free: day, pro: big }, false, now)).toBeNull()
  expect(needsPlan({ free: day, pro: { ...big, requestsLeft: 0 } }, true, now)).toBe('plan')
  expect(needsPlan({ free: { ...day, until: 0 }, pro: { ...big, until: now - 1 } }, true, now)).toBe('trial')
})
