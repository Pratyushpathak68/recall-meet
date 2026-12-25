import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { toPcm, WavWriter } from '../src/main/audio'
import { makeConsent } from '../src/main/consent'
import { Sound } from '../src/main/sound'
import { Store } from '../src/main/store'
import { Loudness, sameSound } from '../src/shared/loudness'
import { Safe } from '../src/main/safe'

const safe = new Safe(Buffer.alloc(32, 7))
const DAY = 86_400_000
const NOW = 1_800_000_000_000
let dir: string
let store: Store
let busy: boolean
let inUse: string | null
let make: (id: string) => Promise<'done' | 'later'>
let sound: Sound
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'recall-'))
  store = new Store(dir, safe)
  busy = false
  inUse = null
  sound = new Sound(store, () => busy, (id) => id === inUse, (id) => make(id), () => {}, () => {})
  make = async (id) => {
    expect(sound.read(id, 0)!.byteLength).toBe(32000)
    sound.save(id, new Uint8Array([1, 2, 3]).buffer)
    return 'done'
  }
})
afterEach(() => {
  sound.stop()
  rmSync(dir, { recursive: true, force: true })
})
const add = (daysOld: number, more: object = {}) => {
  const m = store.create('Meet', makeConsent('everyone', null), NOW - daysOld * DAY)
  const w = new WavWriter(store.audioPath(m.id), safe)
  w.write(toPcm(new Float32Array(16000).fill(0.1)))
  w.close()
  store.update(m.id, (x) => Object.assign(x, { status: 'done', duration: 1, segments: [{ source: 'them', start: 0, end: 1, text: 'hi' }] }, more))
  return m.id
}
const run = async () => { await sound.next(); sound.stop() }

it('replaces the big file only once the text is complete', async () => {
  const ok = add(1)
  const waiting = add(2, { pending: [{ start: 0, end: 1 }] })
  const working = (inUse = add(3))
  await run()
  expect([ok, waiting, working].map((id) => store.soundFile(id))).toEqual(['webm', 'wav', 'wav'])
  expect(existsSync(store.audioPath(ok))).toBe(false)
})
it('keeps the big file when making the copy fails, is put off, or a recording runs', async () => {
  const id = add(1)
  let tries = 0
  make = async () => { tries++; return 'later' }
  await run(); await run()
  make = async () => { tries++; throw new Error('bad copy') }
  await run(); await run()
  expect([tries, store.soundFile(id)]).toEqual([3, 'wav'])
  busy = true
  expect(sound.read(id, 0)).toBeNull()
  expect(() => sound.save(id, new ArrayBuffer(3))).toThrow()
})
it('finishes a change that was cut off by a crash', async () => {
  const id = add(1)
  writeFileSync(store.smallPath(id), 'x')
  await run()
  expect([store.soundFile(id), existsSync(store.audioPath(id))]).toEqual(['webm', false])
})
it('removes only old sound that has complete text, and keeps the transcript', () => {
  const old = add(31)
  const others = [add(29), add(40, { segments: [] }), add(41, { pending: [{ start: 0, end: 1 }] })]
  sound.sweep(0, NOW)
  expect(store.soundFile(old)).toBe('wav')
  sound.sweep(30, NOW)
  expect(store.soundFile(old)).toBeNull()
  expect(store.get(old)).toMatchObject({ segments: [{ text: 'hi' }], soundRemovedAt: NOW })
  expect(others.map((id) => store.soundFile(id))).toEqual(['wav', 'wav', 'wav'])
})
it('notices a copy that is short, silent or quiet in one place', () => {
  const l = (rate: number, ...parts: [number, number][]) => {
    const x = new Loudness(rate)
    for (const [sec, v] of parts) x.add(new Float32Array(rate * sec).fill(v))
    return x
  }
  const a = l(16000, [10, 0.1], [10, 0], [10, 0.2])
  expect(sameSound(a, l(48000, [10, 0.11], [10, 0.001], [10, 0.19]))).toBe(true)
  expect(sameSound(a, l(48000, [10, 0.1], [10, 0], [9, 0.2]))).toBe(false)
  expect(sameSound(a, l(48000, [10, 0], [10, 0], [10, 0.2]))).toBe(false)
  expect(sameSound(l(16000), l(48000))).toBe(false)
})
