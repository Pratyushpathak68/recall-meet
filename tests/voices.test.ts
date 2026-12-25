import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ask } from '../src/main/ask'
import { makeConsent } from '../src/main/consent'
import { namesKey, transcriptKey } from '../src/main/decisions'
import { checkTask, claimTasks } from '../src/main/notes'
import { Store } from '../src/main/store'
import { merge } from '../src/main/sync'
import { assignVoices, ElevenLabs, nameSpeaker, setSpeaker, Voices, type Word } from '../src/main/voices'
import { namer, saidName, speakers } from '../src/shared/speakers'
import type { MeetingDetail, Segment, Task } from '../src/shared/types'
import { Safe } from '../src/main/safe'

const safe = new Safe(Buffer.alloc(32, 7))
const talk = (...lines: string[]): Segment[] => lines.map((l, i) => ({ source: l[0] === 'Y' ? 'you' : 'them', start: i * 10, end: i * 10 + 9, text: l.slice(3) }))
const meeting = (segments: Segment[], more: object = {}): MeetingDetail =>
  ({ id: '1', title: 'M', app: 'Google Meet', startedAt: 1, duration: 60, status: 'done', pending: [], segments, chat: [], consent: makeConsent('everyone', null), ...more }) as MeetingDetail
const word = (speaker: string, start: number, end: number): Word => ({ speaker, start, end })

it('gives each line the voice that spoke most of it, and leaves out the user', () => {
  const s = talk('O: a', 'Y: b', 'O: c', 'O: d', 'O: e')
  const words = [word('x', 0, 8), word('me', 10, 19), word('y', 20, 23), word('me', 23, 29), word('x', 30, 33), word('y', 33, 39)]
  expect(assignVoices(s, words).map((l) => l.speaker)).toEqual(['S1', undefined, 'S2', 'S2', undefined])
  s[0].speaker = 'S4'
  expect(assignVoices(s, words).map((l) => l.speaker)).toEqual(['S4', undefined, 'S5', 'S5', undefined])
})
it('names: default, given, changed line by line, and only for real speakers', () => {
  const m = meeting(talk('O: a', 'Y: b', 'O: c'))
  const names = () => m.segments.map(namer(m))
  expect(names()).toEqual(['Others', 'You', 'Others'])
  nameSpeaker(m, 'them', '  Asha \n Rao ')
  nameSpeaker(m, 'you', 'Boss')
  nameSpeaker(m, '__proto__', 'x')
  setSpeaker(m, 'them', 20, 'new')
  expect(names()).toEqual(['Asha Rao', 'You', 'Speaker 1'])
  setSpeaker(m, 'them', 0, 'you')
  expect(names()[0]).toBe('You')
  setSpeaker(m, 'them', 0, 'them')
  nameSpeaker(m, 'them', '')
  expect(names()[0]).toBe('Others')
  expect(speakers(m).map((x) => [x.key, x.seconds])).toEqual([['them', 9], ['you', 9], ['S1', 9]])
  expect([meeting(talk('O: a'))].map((v) => namer(v)(v.segments[0]))).toEqual([null])
})
it('suggests a name only when someone says their own', () => {
  const said = (text: string) => saidName(meeting(talk(`O: ${text}`)), 'them')
  expect(['Hello, this is Rahul speaking', 'Main Priya bol rahi hoon', 'mera naam amit hai', 'मेरा नाम राहुल है', "I'm Sara from Pune"].map(said)).toEqual(['Rahul', 'Priya', 'Amit', 'Rahul', 'Sara'])
  expect(['मैं रोहन बोल रहा हूँ', 'मेरा नाम प्रिया है', 'मेरा नाम अभिषेक है', 'मेरा नाम अनिल है'].map(said)).toEqual(['Rohan', 'Priya', 'Abhishek', 'Anil'])
  expect(['main theek hoon', 'main yahan hai', 'this is good', "I'm Fine", 'I am here'].map(said)).toEqual([null, null, null, null, null])
})
it('a name makes tasks and answers old, but not decisions', () => {
  const m = meeting(talk('O: a'))
  const before = transcriptKey(m)
  expect(namesKey(m)).toBe(before)
  nameSpeaker(m, 'them', 'Asha')
  expect(namesKey(m)).not.toBe(before)
  expect(transcriptKey(m)).toBe(before)
})
it('a named speaker keeps their tasks, without asking the AI again', () => {
  const m = meeting(talk('O: I will call', 'O: ok'))
  m.segments[0].speaker = 'S1'
  m.tasks = [{ owner: 'Speaker 1' }, { owner: null }] as Task[]
  m.notesKey = namesKey(m)
  nameSpeaker(m, 'S1', 'Asha')
  expect(m.tasks.map((t) => t.owner)).toEqual(['Asha', null])
  expect(m.notesKey).toBe(namesKey(m))
  m.notesKey = 'old'
  nameSpeaker(m, 'S1', 'Ravi')
  expect(m.notesKey).toBe('old')
})
it('gives a task to the person who said "I will", only when that is known', () => {
  const m = meeting(talk('O: Okay main payment ka test kar dungi', 'O: कल मैं options भेज दूँगा', 'O: Someone should call the vendor', 'O: Sab theek hoga'))
  m.tasks = m.segments.map((s) => ({ owner: null, evidence: s })) as unknown as Task[]
  claimTasks(m)
  expect(m.tasks.map((t) => t.owner)).toEqual([null, null, null, null])
  m.segments.forEach((s, i) => (s.speaker = `S${(i % 2) + 1}`))
  claimTasks(m)
  expect(m.tasks.map((t) => t.owner)).toEqual(['Speaker 1', 'Speaker 2', null, null])
  nameSpeaker(m, 'S1', 'Priya')
  expect(m.tasks[0].owner).toBe('Priya')
})
it('tasks and questions use the names', async () => {
  const m = meeting(talk('O: I will send the design', 'O: Please call the vendor'), { speakers: { S1: 'Asha' } })
  m.segments[0].speaker = 'S1'
  m.segments[1].speaker = 'S2'
  const t = (o: object) => checkTask({ text: 'x', line: 1, quote: 'send the design', ownerLine: 1, ...o }, m.segments, namer(m))?.owner
  expect([t({ owner: 'Asha' }), t({ owner: 'Speaker 2' }), t({ owner: 'You' }), t({ owner: 'Ravi' })]).toEqual(['Asha', null, null, null])
  let seen = ''
  await ask({ chat: async (_s, u) => { seen = u; return '{"found":false,"answer":"","quotes":[]}' } }, [m], [], 'design?')
  expect(seen).toContain('M1L1 Asha: I will')
  expect(seen).toContain('M1L2 Speaker 2: Please')
})
it('changes on two laptops keep names', () => {
  const a = meeting(talk('O: a', 'O: b'), { speakers: { S1: 'Asha' } })
  a.segments[0].speaker = 'S1'
  const b = meeting(talk('O: a', 'O: b'), { speakers: { them: 'Team' } })
  b.segments[1] = { ...b.segments[1], text: 'c', original: 'b' }
  expect(merge(a, b)).toMatchObject({ speakers: { S1: 'Asha', them: 'Team' }, segments: [{ speaker: 'S1' }, { text: 'c' }] })
})
it('tells the difference between a bad key, no hours left and a busy service', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'recall-'))
  const real = globalThis.fetch
  const answer = (status: number, body: object) => { globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch }
  try {
    const e = new ElevenLabs(() => 'k')
    const file = { data: Buffer.from('x'), kind: 'webm', seconds: 1 } as const
    answer(401, { detail: { status: 'invalid_api_key' } })
    await expect(e.checkKey('k')).rejects.toThrow('did not accept')
    answer(401, { detail: { status: 'quota_exceeded' } })
    await expect(e.words(file)).rejects.toMatchObject({ message: expect.stringContaining('used up'), retryAfter: null })
    answer(401, { detail: { status: 'missing_permissions' } })
    await expect(e.checkKey('k')).rejects.toThrow('Speech to Text')
    answer(503, {})
    await expect(e.words(file)).rejects.toMatchObject({ retryAfter: 120 })
    answer(422, {})
    await e.checkKey('k')
    const store = new Store(dir, safe)
    const v = new Voices(store, e, () => false, () => {})
    const m = store.create('Meet', makeConsent('everyone', null))
    v.add(m.id)
    await new Promise((r) => setTimeout(r, 20))
    expect(v.job(m.id)).toMatchObject({ state: 'stopped' })
    expect(store.get(m.id)!.voicesAt).toBeUndefined()
  } finally {
    globalThis.fetch = real
    rmSync(dir, { recursive: true, force: true })
  }
})
