import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ask, NeedsNotes, newNumbers, NOT_FOUND, run, whatToRun } from '../src/main/ask'
import { makeConsent } from '../src/main/consent'
import { transcriptKey } from '../src/main/decisions'
import { checkTask, NoteBook } from '../src/main/notes'
import { mergePrompts, Prompts } from '../src/main/prompts'
import { Store } from '../src/main/store'
import { merge } from '../src/main/sync'
import { pickLines, searchWords } from '../src/main/text'
import type { MeetingDetail, Segment, Task } from '../src/shared/types'
import { Safe } from '../src/main/safe'

const safe = new Safe(Buffer.alloc(32, 7))
const talk = (...lines: string[]): Segment[] => lines.map((l, i) => ({ source: l[0] === 'Y' ? 'you' : 'them', start: i * 6, end: i * 6 + 5, text: l.slice(3) }))
const meeting = (id: string, segments: Segment[], more: object = {}): MeetingDetail =>
  ({ id, title: `M ${id}`, app: 'Google Meet', startedAt: Number(id), duration: 60, status: 'done', pending: [], segments, chat: [], consent: makeConsent('everyone', null), ...more }) as MeetingDetail
const says = (...replies: (string | object)[]) => {
  const seen: string[] = []
  return { seen, chat: async (_s: string, user: string) => { seen.push(user); const r = replies.shift(); return typeof r === 'string' ? r : JSON.stringify(r) } }
}
const S = talk('O: Budget 50,000 rupees hai.', 'Y: Main Friday tak report bhej dunga.', 'O: Rahul will test the login page.', 'O: Someone should call the vendor.')
const task = (o: object) => checkTask({ text: '', owner: null, ownerLine: null, due: null, dueLine: null, ...o }, S)

describe('tasks', () => {
  it('keeps an owner and a deadline only when they were said', () => {
    expect(task({ text: 'Send the report', line: 2, quote: 'report bhej dunga', owner: 'You', ownerLine: 2, due: 'Friday tak', dueLine: 2 })).toMatchObject({ owner: 'You', due: 'Friday tak' })
    expect(task({ text: 'Test the login page', line: 3, quote: 'test the login page', owner: 'Rahul', due: 'Monday' })).toMatchObject({ owner: 'Rahul', due: null })
    expect(task({ text: 'Call the vendor', line: 4, quote: 'call the vendor', owner: 'Priya' })).toMatchObject({ owner: null })
    expect(task({ text: 'Call the vendor', line: 4, quote: 'call the vendor', owner: 'You', ownerLine: 4 })).toMatchObject({ owner: null })
  })
  it('drops a task whose words were never said', () => {
    expect(task({ text: 'Book a hotel', line: 4, quote: 'book a hotel' })).toBeNull()
  })
})

describe('with a store', () => {
  let dir: string
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'recall-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  it('finding tasks again keeps what the user changed or finished', async () => {
    const store = new Store(dir, safe)
    const m = store.create('Meet', makeConsent('everyone', null))
    store.update(m.id, (x) => Object.assign(x, { status: 'done', segments: S }))
    const reply = { points: [{ line: 1, text: 'Budget is 50,000', main: true }], tasks: [{ text: 'Call the vendor', line: 4, quote: 'call the vendor' }, { text: 'Send the report', line: 2, quote: 'report bhej dunga' }] }
    const book = new NoteBook(store, says(reply, reply), () => false, () => {})
    const find = async () => { book.add(m.id); for (let i = 0; i < 100 && book.job(m.id); i++) await new Promise((r) => setTimeout(r, 5)) }
    await find()
    const [first, second] = book.list()
    expect([first.text, second.text]).toEqual(['Send the report', 'Call the vendor'])
    book.change(m.id, first.id, { done: true, owner: 'Asha' })
    store.update(m.id, (x) => void (x.segments[0].text = 'Budget 60,000 hai.'))
    expect(book.state(store.get(m.id)!)).toBe('old')
    await find()
    expect(book.list().map((t) => [t.id, t.done, t.owner])).toEqual([[first.id, true, 'Asha'], [second.id, false, null]])
  })
  it('keeps prompts per account, moves early ones into the account and never brings back deleted ones', () => {
    let owner: string | null = null
    const p = new Prompts(join(dir, 'p.json'), () => owner, () => {}, safe)
    const a = p.save({ name: 'One', text: 'x' })
    const b = p.save({ name: 'Two', text: 'y' })
    p.move(b.id, -1)
    expect(p.list().map((x) => x.name)).toEqual(['Two', 'One'])
    owner = 'u1'
    expect(p.list()).toEqual([])
    p.adopt()
    const other = p.all()
    p.remove(a.id)
    expect(mergePrompts(other, p.all()).filter((x) => !x.deleted).map((x) => x.name)).toEqual(['Two'])
    expect(() => p.save({ name: ' ', text: 'x' })).toThrow()
    expect(new Prompts(join(dir, 'p.json'), () => 'u1', () => {}, safe).list()).toHaveLength(1)
  })
})

describe('questions', () => {
  const list = [meeting('1', S)]
  it('shows an answer with places that exist', async () => {
    const a = await ask(says({ found: true, answer: 'The budget is 50000 rupees [M1L1] [M1L9].', quotes: [{ line: 'M1L1', quote: 'Budget 50,000 rupees' }] }), list, [], 'budget?')
    expect(a).toMatchObject({ found: true, text: 'The budget is 50000 rupees [#0].', cites: [{ meetingId: '1', start: 0 }] })
  })
  it('does not show an answer without real words behind it', async () => {
    expect((await ask(says({ found: true, answer: 'It is 50,000 [M1L1]', quotes: [{ line: 'M1L1', quote: 'budget is approved' }] }), list, [], 'budget?')).text).toBe(NOT_FOUND)
    expect((await ask(says({ found: false, answer: '', quotes: [] }), list, [], 'weather?')).found).toBe(false)
    expect((await ask(says(), [], [], 'budget?')).text).toBe(NOT_FOUND)
  })
  it('hides an answer with a number nobody said, but shows the lines', async () => {
    const a = await ask(says({ found: true, answer: 'It is 75,000 [M1L1]', quotes: [{ line: 'M1L1', quote: 'Budget 50,000 rupees' }] }), list, [], 'budget?')
    expect(a.text).not.toContain('75')
    expect(a.cites).toHaveLength(1)
  })
  it('knows numbers in other writing and list numbers', () => {
    expect(newNumbers('1. ₹50000\n2. 12 log [M1L44]', 'M1L1 50,000 aur १२ log')).toEqual([])
    expect(newNumbers('50001', '50,000')).toEqual(['50001'])
    expect(newNumbers('60,000 and 1,50,000 and 2 crore', '60 hazaar, 1.5 lakh, 2 करोड़')).toEqual([])
    expect(newNumbers('60 thousand', 'Rs 60000')).toEqual([])
    expect(newNumbers('60 lakh', '60 hazaar')).toEqual(['60'])
  })
  it('finds the right lines in long meetings and asks for more words first', async () => {
    const filler = (n: number) => talk(...Array.from({ length: n }, (_, i) => `O: ordinary talk about topic number ${i} and nothing else that matters here today`))
    const long = filler(400)
    long[333] = { ...long[333], text: 'Paisa pachas hazaar se zyada nahi lagega.' }
    const ai = says({ words: ['paisa', 'cost'] }, { found: false, answer: '', quotes: [] })
    const a = await ask(ai, [meeting('1', filler(300)), meeting('2', long)], [], 'What is the budget?')
    expect(ai.seen[1]).toContain('M2L334 Paisa')
    expect(a.warning).toContain('Only the parts')
    expect(pickLines([long], searchWords('kuch bhi'), 100).lines[0]).toEqual([])
  })
})

describe('buttons', () => {
  const done = { tasks: [{ text: 'Send the report', owner: 'You', due: null, done: false, evidence: { source: 'you', start: 6, end: 11, quote: 'report' } }] as Task[] }
  it('lists tasks without using the AI', async () => {
    const a = await run(says(), meeting('1', S, done), [], whatToRun('mine', []), null)
    expect(a.text).toBe('- Send the report. Who: You. By when: not mentioned. [#0]')
  })
  it('reads only what was said before the user came', async () => {
    const ai = says('- Budget was told [M1L1]')
    await run(ai, meeting('1', S, done), [], whatToRun('missed', []), 6)
    expect(ai.seen[0]).toContain('M1L1')
    expect(ai.seen[0]).not.toMatch(/M1L2|Friday|Send the report/)
  })
  it('warns about a number that was not said', async () => {
    expect((await run(says('**Total** 99 [M1L1]'), meeting('1', S), [], { key: 'x', ask: 'brief' }, null))).toMatchObject({ text: 'Total 99 [#0]', warning: expect.stringContaining('99') })
  })
  it('needs notes for a long meeting, then uses them', async () => {
    const long = meeting('1', talk(...Array.from({ length: 500 }, (_, i) => `O: a long ordinary sentence about the subject with number ${i} in it`)))
    const what = { key: 'x', ask: 'brief' }
    await expect(run(says(), long, [], what, null)).rejects.toBeInstanceOf(NeedsNotes)
    const ai = says('Fine [M1L401]')
    const a = await run(ai, { ...long, notesKey: transcriptKey(long), points: [{ source: 'them', start: 2400, text: 'The big point', main: true }] }, [], what, null)
    expect(ai.seen[0]).toContain('M1L401 The big point')
    expect(a.cites[0].start).toBe(2400)
  })
})

it('changes on two laptops keep answers and changed tasks of both', () => {
  const t = (id: string, updatedAt: number, touched = false) => ({ id, updatedAt, touchedAt: touched ? updatedAt : null, evidence: { start: 1 } }) as Task
  const turn = (id: string, at: number) => ({ id, at }) as MeetingDetail['chat'][number]
  const both = merge(meeting('1', S, { notesKey: 'k', tasks: [t('a', 5, true), t('c', 1)], chat: [turn('x', 1)] }), meeting('1', S, { notesKey: 'k', tasks: [t('a', 3)], chat: [turn('y', 2)] }))
  expect(both.tasks!.map((x) => [x.id, x.updatedAt])).toEqual([['a', 5]])
  expect(both.chat.map((x) => x.id)).toEqual(['x', 'y'])
})
