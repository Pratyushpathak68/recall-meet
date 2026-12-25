import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE, toPcm, WavWriter } from '../src/main/audio'
import { makeConsent } from '../src/main/consent'
import { AiError, Groq, type Heard } from '../src/main/groq'
import { Importer } from '../src/main/importer'
import { Recorder } from '../src/main/recorder'
import { Store } from '../src/main/store'
import { Transcriber } from '../src/main/transcriber'
import { Resampler } from '../src/shared/resample'
import type { Source } from '../src/shared/types'
import { Safe } from '../src/main/safe'

const safe = new Safe(Buffer.alloc(32, 7))
const tone = (sec: number, amp = 0.2) => Float32Array.from({ length: Math.round(RATE * sec) }, (_, i) => amp * Math.sin(i / 5))
const loud = (pcm: Buffer) => Math.max(...new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2).slice(0, 50_000)) / 32767

/** Stands in for Groq. Writes one line per piece and remembers what was sent. */
class Fake extends Groq {
  sent: { start: number; sec: number; source: Source; loud: number }[] = []
  fail: Error | null = null
  gate: Promise<void> | null = null
  constructor() {
    super(() => 'k')
  }
  override async transcribe(pcm: Buffer, start: number, source: Source): Promise<Heard> {
    this.sent.push({ start, sec: pcm.length / 2 / RATE, source, loud: loud(pcm) })
    await this.gate
    if (this.fail) throw this.fail
    return { segments: [{ source, start, end: start + 1, text: `${source} ${Math.round(start)}` }], language: 'hindi' }
  }
}

let dir: string
let store: Store
let ai: Fake
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'recall-'))
  store = new Store(dir, safe)
  ai = new Fake()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

const wav = (path: string, ...parts: Float32Array[]) => {
  const w = new WavWriter(path, safe)
  parts.forEach((p) => w.write(toPcm(p)))
  w.close()
}
const upload = (...parts: Float32Array[]) => {
  const m = store.create('File', makeConsent('solo', null), Date.now(), 'Lecture')
  const im = new Importer(store)
  im.begin(m)
  for (const p of parts) im.write(m.id, p.slice().buffer)
  im.finish(m.id)
  return m.id
}
const idle = (t: Transcriber, id: string) => vi.waitFor(() => expect(['queued', 'working']).not.toContain(t.job(id)?.state))

describe('Transcriber', () => {
  it('makes text for a whole file without sending long silence', async () => {
    const id = upload(tone(10), tone(100, 0), tone(100), tone(20, 0), tone(20))
    const t = new Transcriber(store, ai, () => false, () => {})
    t.add(id)
    await idle(t, id)
    const m = store.get(id)!
    expect(m).toMatchObject({ status: 'done', title: 'Lecture', duration: 250, pending: [], languages: ['hindi'] })
    expect(ai.sent.map((s) => Math.round(s.start))).toEqual([0, 110, 230])
    expect(ai.sent.reduce((n, s) => n + s.sec, 0)).toBeLessThan(200)
    expect(t.job(id)).toBeNull()
  })
  it('keeps finished pieces when the limit is reached, and goes on by itself', async () => {
    const id = upload(tone(105), tone(1, 0), tone(70))
    const real = ai.transcribe.bind(ai)
    let n = 0
    ai.transcribe = async (...a) => {
      if (++n === 2) throw new AiError('limit', 600)
      return real(...a)
    }
    vi.useFakeTimers()
    const t = new Transcriber(store, ai, () => false, () => {})
    t.add(id)
    await vi.advanceTimersByTimeAsync(10)
    expect(t.job(id)?.state).toBe('waiting')
    expect(store.get(id)!.segments).toHaveLength(1)
    expect(store.get(id)!.pending[0].start).toBeGreaterThan(100)
    await vi.advanceTimersByTimeAsync(606_000)
    expect(t.job(id)).toBeNull()
    expect(store.get(id)).toMatchObject({ pending: [], segments: [{ start: 0 }, {}] })
    expect(n).toBe(3)
  })
  it('stops on a wrong key and says why', async () => {
    const id = upload(tone(3))
    ai.fail = new AiError('bad key')
    const t = new Transcriber(store, ai, () => false, () => {})
    t.add(id)
    await idle(t, id)
    expect(t.job(id)).toEqual({ state: 'stopped', error: 'bad key' })
    expect(store.get(id)!.pending).toHaveLength(1)
  })
  it('waits while a call is being recorded', async () => {
    const id = upload(tone(3))
    let busy = true
    const t = new Transcriber(store, ai, () => busy, () => {})
    t.add(id)
    await new Promise((r) => setTimeout(r, 20))
    expect([t.job(id)?.state, ai.sent.length]).toEqual(['queued', 0])
    busy = false
    void t.next()
    await idle(t, id)
    expect(ai.sent).toHaveLength(1)
  })
  it('still knows who is You when text is made later', async () => {
    const m = store.create('Zoom', makeConsent('everyone', null))
    ai.fail = new AiError('offline', 60)
    const r = new Recorder(m, store, ai, true, () => {})
    for (let i = 0; i < 60; i++) r.feed(tone(0.1, i < 30 ? 0.3 : 0), tone(0.1, i < 30 ? 0 : 0.1))
    await r.stop()
    expect(store.get(m.id)!.pending.map((p) => p.source)).toEqual(['them', 'you'])
    expect(existsSync(store.micPath(m.id))).toBe(true)
    ai.fail = null
    ai.sent = []
    const t = new Transcriber(store, ai, () => false, () => {})
    t.add(m.id)
    await idle(t, m.id)
    expect(ai.sent.map((s) => [s.source, s.loud.toFixed(1)])).toEqual([['them', '0.3'], ['you', '0.1']])
    // The extra mic file goes once all text is there.
    expect(existsSync(store.micPath(m.id))).toBe(false)
  })
})

describe('Recorder', () => {
  it('sends nothing more after an objection', async () => {
    const m = store.create('Zoom', makeConsent('everyone', null))
    let open = (): void => {}
    ai.gate = new Promise((r) => (open = r))
    const r = new Recorder(m, store, ai, true, () => {})
    for (let i = 0; i < 20; i++) r.feed(tone(0.1), tone(0.1))
    r.discard()
    const end = r.stop()
    open()
    await end
    expect(ai.sent).toHaveLength(0)
  })
})

describe('Store', () => {
  it('finds text that was lost when the app closed during the last lines', () => {
    const m = store.create('Zoom', makeConsent('everyone', null))
    wav(store.audioPath(m.id), tone(30))
    store.update(m.id, (x) => {
      x.status = 'done'
      x.textUntil = { them: 20, you: 30 }
    })
    store.recover()
    expect(store.get(m.id)!.pending).toEqual([{ start: 20, end: 30, source: 'them' }])
    store.recover()
    expect(store.get(m.id)!.pending).toHaveLength(1)
  })
  it('removes a half-added file', () => {
    const m = store.create('File', makeConsent('solo', null), Date.now(), 'x')
    store.recover()
    expect(store.get(m.id)).toBeNull()
  })
  it('never drops a line that the user corrected', () => {
    const m = store.create('Zoom', makeConsent('everyone', null))
    const seg = (source: Source, original?: string) => ({ source, start: 1, end: 3, text: 'deploy the feature friday', original })
    store.update(m.id, (x) => void (x.segments = [seg('you', 'before')]))
    store.addText(m.id, { segments: [seg('them')], language: null }, () => {})
    expect(store.get(m.id)!.segments).toHaveLength(2)
  })
})

describe('Groq', () => {
  const reply = (status: number, body: unknown, headers = {}) => new Response(JSON.stringify(body), { status, headers })
  afterEach(() => vi.unstubAllGlobals())
  it('waits for short limits, hands long ones back, and reads the language', async () => {
    const slept: number[] = []
    const calls = vi.fn()
      .mockResolvedValueOnce(reply(429, {}, { 'retry-after': '7' }))
      .mockResolvedValueOnce(reply(200, { language: 'Hindi', segments: [{ start: 1, end: 2, text: ' ठीक है ' }] }, { 'x-ratelimit-remaining-requests': '42' }))
      .mockResolvedValueOnce(reply(429, {}, { 'retry-after': '900' }))
    vi.stubGlobal('fetch', calls)
    const g = new Groq(() => 'secret', () => 'auto', async (ms) => void slept.push(ms))
    expect(await g.transcribe(Buffer.alloc(100), 10, 'them')).toEqual({ language: 'hindi', segments: [{ source: 'them', start: 11, end: 12, text: 'ठीक है' }] })
    expect([slept, g.requestsLeft]).toEqual([[7500], 42])
    expect((calls.mock.calls[0][1].body as FormData).has('language')).toBe(false)
    await expect(g.transcribe(Buffer.alloc(100), 0, 'them')).rejects.toMatchObject({ retryAfter: 900 })
  })
})

describe('Resampler', () => {
  it.each([48_000, 44_100, 22_050, 16_000, 8000])('keeps length and level from %i Hz, in any piece size', (rate) => {
    const r = new Resampler(rate)
    const input = Float32Array.from({ length: rate * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / rate))
    const out: number[] = []
    for (let i = 0; i < input.length; i += 1111) out.push(...r.push(input.subarray(i, i + 1111)))
    expect(Math.abs(out.length - 32_000)).toBeLessThan(3)
    expect(r.count).toBe(out.length)
    expect(Math.max(...out)).toBeCloseTo(0.5, 1)
  })
})
