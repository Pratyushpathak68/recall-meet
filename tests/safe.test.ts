import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFile, readWavRange, wavHeader, wavSeconds } from '../src/main/audio'
import { restoreBackup, saveBackup } from '../src/main/backup'
import { makeConsent } from '../src/main/consent'
import { Prompts } from '../src/main/prompts'
import { Safe } from '../src/main/safe'
import { Store } from '../src/main/store'

const safe = new Safe(randomBytes(32))
let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'recall-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const T = 1_790_000_000_000
function laptop(name: string, s = new Safe(randomBytes(32))) {
  const root = join(dir, name)
  const store = new Store(join(root, 'meetings'), s)
  return { root, store, prompts: new Prompts(join(root, 'prompts.json'), () => store.owner, () => {}, s) }
}
function meeting(store: Store, t: number, text: string, pcm?: Buffer) {
  const m = store.create('Meet', makeConsent('everyone', null), t)
  store.update(m.id, (x) => { x.status = 'done'; x.segments = [{ source: 'them', start: 1, end: 2, text }] })
  if (pcm) {
    const w = store.safe.writer(store.audioPath(m.id))
    w.write(pcm)
    w.close()
  }
  return m.id
}

describe('encrypted files', () => {
  it('reads any part of the sound, across pieces', () => {
    const p = join(dir, 'audio.wav')
    const pcm = randomBytes(100_002)
    const w = safe.writer(p)
    for (let at = 0; at < pcm.length; at += 7777) w.write(pcm.subarray(at, at + 7777))
    w.close()
    expect(wavSeconds(p, safe)).toBeCloseTo(pcm.length / 32000)
    expect(readWavRange(p, { start: 0.5, end: 2.5 }, safe).equals(pcm.subarray(16_000, 80_000))).toBe(true)
    const whole = Buffer.concat([wavHeader(pcm.length), pcm])
    for (const [from, n] of [[0, 1e9], [0, 10], [10, 50], [43, 2], [44, 5], [32_040, 9], [99_990, 1e6]]) expect(readFile(p, safe, from, n).equals(whole.subarray(from, from + n))).toBe(true)
  })
  it('a crash loses only the last piece', () => {
    const p = join(dir, 'audio.wav')
    const w = safe.writer(p)
    const pcm = randomBytes(80_000)
    w.write(pcm)
    expect(safe.readSound(p).equals(pcm.subarray(0, 64_000))).toBe(true)
    w.close()
    expect(safe.readSound(p).equals(pcm)).toBe(true)
  })
  it('opens only with the right key, in the right place, unchanged', () => {
    const { store } = laptop('a', safe)
    const id = meeting(store, T, 'secret plan', Buffer.alloc(40_000))
    const path = join(store.folder(id), 'meeting.json')
    expect(readFileSync(path).includes('secret')).toBe(false)
    expect(() => new Safe(randomBytes(32)).readText(path)).toThrow()
    const other = String(T + 1)
    mkdirSync(store.folder(other))
    copyFileSync(path, join(store.folder(other), 'meeting.json'))
    expect(store.get(other)).toBeNull()
    const b = readFileSync(store.audioPath(id))
    b[5000] ^= 1
    writeFileSync(store.audioPath(id), b)
    expect(() => safe.readSound(store.audioPath(id))).toThrow()
  })
  it('encrypts files from an older version, with the same content', () => {
    const root = join(dir, 'old', 'meetings', String(T))
    mkdirSync(root, { recursive: true })
    const pcm = randomBytes(1_200_002)
    const { store: maker } = laptop('x', safe)
    const m = maker.get(meeting(maker, T, 'old words'))!
    writeFileSync(join(root, 'meeting.json'), JSON.stringify(m))
    writeFileSync(join(root, 'audio.wav'), Buffer.concat([wavHeader(pcm.length), pcm]))
    writeFileSync(join(root, 'audio.webm'), pcm)
    const store = new Store(join(dir, 'old', 'meetings'), safe)
    store.recover()
    store.lockSound(m.id)
    expect(readdirSync(root).sort()).toEqual(['audio.wav', 'audio.webm', 'meeting.json'])
    expect(readFileSync(join(root, 'meeting.json')).includes('old words')).toBe(false)
    expect(store.get(m.id)).toEqual(m)
    expect(safe.readSound(store.audioPath(m.id)).equals(pcm)).toBe(true)
    expect(safe.readSound(store.smallPath(m.id)).equals(pcm)).toBe(true)
  })
})

describe('backup', () => {
  const PASS = 'long password 1'
  it('moves meetings, sound and prompts to another laptop', async () => {
    const a = laptop('a')
    const pcm = randomBytes(2_500_000)
    const one = meeting(a.store, T, 'first', pcm)
    const two = meeting(a.store, T + 1, 'second')
    a.prompts.save({ name: 'Client', text: 'Write an update' })
    const file = join(dir, 'x.recallmeet')
    expect(await saveBackup(file, PASS, a.store, a.prompts, true)).toBe(2)
    expect(readFileSync(file).includes('first')).toBe(false)
    const b = laptop('b')
    b.store.owner = 'u1'
    const mine = meeting(b.store, T + 1, 'changed here')
    expect(mine).toBe(two)
    expect(await restoreBackup(file, PASS, b.store, b.prompts, join(b.root, 'tmp'))).toEqual({ added: 1, already: 1 })
    expect(b.store.get(one)).toMatchObject({ ownerId: 'u1', segments: [{ text: 'first' }] })
    expect(b.store.safe.readSound(b.store.audioPath(one)).equals(pcm)).toBe(true)
    expect(b.store.get(two)!.segments[0].text).toBe('changed here')
    expect(b.prompts.list().map((p) => p.name)).toEqual(['Client'])
    expect(existsSync(join(b.root, 'tmp'))).toBe(false)
  })
  it('changes nothing with a wrong password or a damaged file', async () => {
    const a = laptop('a')
    meeting(a.store, T, 'first', randomBytes(100_000))
    const file = join(dir, 'x.recallmeet')
    await expect(saveBackup(file, 'short', a.store, a.prompts, true)).rejects.toThrow('at least 10')
    await saveBackup(file, PASS, a.store, a.prompts, true)
    const b = laptop('b')
    const go = (p = PASS) => restoreBackup(file, p, b.store, b.prompts, join(b.root, 'tmp'))
    await expect(go('another password')).rejects.toThrow('password is wrong')
    const good = readFileSync(file)
    const bad = Buffer.from(good)
    bad[50_000] ^= 1
    writeFileSync(file, bad)
    await expect(go()).rejects.toThrow('damaged')
    writeFileSync(file, good)
    truncateSync(file, good.length - 4 - 29 - 27)
    await expect(go()).rejects.toThrow(/damaged|not complete/)
    writeFileSync(file, 'hello')
    appendFileSync(file, ' world, this is not a backup')
    await expect(go()).rejects.toThrow('not a RecallMeet backup')
    expect(b.store.list()).toEqual([])
  })
})
