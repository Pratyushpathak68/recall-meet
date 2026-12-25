import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Chunker, mergeRanges, mix, RATE, readFile, readWavRange, toPcm, wavSeconds, WavWriter } from '../src/main/audio'
import { ConsentLog, isBasis, makeConsent } from '../src/main/consent'
import { Groq } from '../src/main/groq'
import { Recorder } from '../src/main/recorder'
import { serveAudio } from '../src/main/serve'
import { SettingsFile } from '../src/main/settings'
import { Store } from '../src/main/store'
import { Safe } from '../src/main/safe'

const safe = new Safe(Buffer.alloc(32, 7))
const tone = (sec: number, amp = 0.2) => Float32Array.from({ length: RATE * sec }, (_, i) => amp * Math.sin(i / 5))
const feed = (c: Chunker, sec: number, amp: number, target = 20) => {
  const out = []
  for (let i = 0; i < sec * 10; i++) {
    const r = c.feed(tone(0.1, amp), target)
    if (r) out.push(r)
  }
  return out
}

const consent = makeConsent('everyone', null)
let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'recall-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('wav', () => {
  it('writes a readable file and reads parts back', () => {
    const p = join(dir, 'a.wav')
    const w = new WavWriter(p, safe)
    w.write(toPcm(tone(1)))
    w.write(toPcm(tone(1, 0)))
    w.close()
    expect(readFileSync(p).includes(Buffer.alloc(100))).toBe(false)
    const b = readFile(p, safe)
    expect(b.readUInt32LE(40)).toBe(RATE * 4)
    expect(wavSeconds(p, safe)).toBe(2)
    expect(readWavRange(p, { start: 1, end: 5 }, safe).every((v) => v === 0)).toBe(true)
  })
  it('does not wrap around when both sides are loud', () => {
    expect(toPcm(mix(new Float32Array([0.9]), new Float32Array([0.9]))).readInt16LE(0)).toBe(32767)
  })
})

describe('Chunker', () => {
  it('never sends silence', () => {
    const c = new Chunker()
    expect(feed(c, 60, 0)).toEqual([])
    expect(c.flush()).toBeNull()
  })
  it('cuts at a pause and keeps correct times after silence', () => {
    const c = new Chunker()
    feed(c, 30, 0)
    const [first] = [...feed(c, 21, 0.2), ...feed(c, 1, 0)]
    expect(first.start).toBeCloseTo(29.5, 0)
    expect(first.end).toBeGreaterThan(51)
  })
  it('cuts even when nobody pauses', () => expect(feed(new Chunker(), 31, 0.2)).toHaveLength(1))
})

it('merges overlapping ranges', () => {
  expect(mergeRanges([{ start: 5, end: 9 }, { start: 0, end: 6 }, { start: 20, end: 21 }])).toEqual([{ start: 0, end: 9 }, { start: 20, end: 21 }])
})

describe('Recorder and Store', () => {
  it('saves audio and marks speech as waiting when there is no key', async () => {
    const store = new Store(dir, safe)
    const m = store.create('Zoom', consent)
    const r = new Recorder(m, store, new Groq(() => null), true, () => {})
    for (let i = 0; i < 50; i++) r.feed(tone(0.1), new Float32Array(1600))
    await r.stop()
    const saved = store.get(m.id)!
    expect(saved).toMatchObject({ status: 'done', duration: 5, pending: [{ start: 0, end: 5, source: 'them' }] })
  })
  it('recovers a recording cut off by a crash', () => {
    const store = new Store(dir, safe)
    const m = store.create('Zoom', consent)
    const w = new WavWriter(store.audioPath(m.id), safe)
    w.write(toPcm(tone(8)))
    store.recover()
    w.close()
    expect(store.get(m.id)).toMatchObject({ status: 'done', duration: 8, pending: [{ start: 0, end: 8 }] })
  })
  it('refuses ids that are not ids', () => expect(() => new Store(dir, safe).audioPath('../../x')).toThrow())
})

describe('serveAudio', () => {
  it('supports seeking', async () => {
    const p = join(dir, 'a.wav')
    const w = new WavWriter(p, safe)
    w.write(toPcm(tone(1)))
    w.close()
    const r = serveAudio(p, 'bytes=10-19', safe)
    expect([r.status, r.headers.get('content-range')]).toEqual([206, `bytes 10-19/${RATE * 2 + 44}`])
    expect((await r.arrayBuffer()).byteLength).toBe(10)
    expect(serveAudio(p, 'bytes=999999-', safe).status).toBe(416)
    expect(serveAudio(join(dir, 'none'), null, safe).status).toBe(404)
  })
})

describe('consent', () => {
  it('accepts only a real confirmation', () => {
    expect([undefined, null, true, '', 'standing', 'yes'].some(isBasis)).toBe(false)
    expect(isBasis('everyone')).toBe(true)
  })
  it('is saved with the recording', () => {
    const store = new Store(dir, safe)
    const m = store.create('Zoom', makeConsent('everyone', 5, 9))
    expect(store.rows()[0]).toMatchObject({ id: m.id, audioBytes: 0, consent: { basis: 'everyone', confirmedAt: 9, noticeCopiedAt: 5 } })
  })
  it('keeps a log that is only added to', () => {
    const p = join(dir, 'log.jsonl')
    new ConsentLog(p).add('confirmed', '1', { basis: 'everyone' })
    new ConsentLog(p).add('withdrawn', '1')
    expect(readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l).event)).toEqual(['confirmed', 'withdrawn'])
  })
})

describe('settings', () => {
  it('ignore bad values and survive a restart', () => {
    const p = join(dir, 's.json')
    new SettingsFile(p).save({ autoMode: 'off', recordMic: 'yes', other: 1 })
    expect(new SettingsFile(p).value).toMatchObject({ autoMode: 'off', recordMic: true, consentAccepted: false })
  })
  it('never record by themselves without the advance agreement', () => {
    const s = new SettingsFile(join(dir, 's.json'))
    expect(s.save({ autoMode: 'auto' }).autoMode).toBe('ask')
    expect(s.save({ autoMode: 'auto', standingConsentAt: 1 }).autoMode).toBe('auto')
    expect(s.save({ autoMode: 'ask' }).standingConsentAt).toBeNull()
  })
})
