import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeConsent } from '../src/main/consent'
import { DecisionBook, parts, verify } from '../src/main/decisions'
import { AiError } from '../src/main/groq'
import { Store } from '../src/main/store'
import type { DecisionStatus, Segment, Source } from '../src/shared/types'
import { Safe } from '../src/main/safe'

const safe = new Safe(Buffer.alloc(32, 7))
const talk = (...lines: string[]): Segment[] =>
  lines.map((l, i) => ({ source: (l.startsWith('Y ') ? 'you' : 'them') as Source, start: i * 6, end: i * 6 + 5, text: l.slice(2) }))
/** A model item. p and o are line numbers; the quote is the whole line unless given. */
const item = (s: Segment[], status: DecisionStatus, p: number, o: number | null, more: object = {}) => ({
  continues: null, replaces: null, topic: 'database', text: s[p - 1]?.text ?? '', status, proposal: { line: p, quote: s[p - 1]?.text ?? 'nothing' },
  outcome: o ? { line: o, quote: s[o - 1].text } : null, explicit: true, confidence: 0.9, reason: 'r', ...more
})
const status = (s: Segment[], st: DecisionStatus, p: number, o: number | null, more?: object) => verify(item(s, st, p, o, more), s)?.ai.status

describe('the evidence check (the model says too much, the code lowers it)', () => {
  it('1: a suggestion does not become final', () => {
    expect(status(talk('O We could launch the product next month.'), 'FINAL_DECISION', 1, null)).toBe('UNDER_DISCUSSION')
    expect(status(talk('O We could launch the product next month.'), 'FINAL_DECISION', 1, 1)).toBe('UNDER_DISCUSSION')
    expect(status(talk('O We could launch the product next month.'), 'IDEA_PROPOSED', 1, null)).toBe('IDEA_PROPOSED')
  })
  it('2: a question does not become final', () => {
    expect(status(talk('O Should we finalize PostgreSQL?'), 'FINAL_DECISION', 1, 1)).toBe('UNDER_DISCUSSION')
  })
  it('3: agreement is found, and a plain yes is only accepted', () => {
    const s = talk('O I suggest we use PostgreSQL.', 'Y Yes, that works for me.')
    expect(status(s, 'ACCEPTED', 1, 2)).toBe('ACCEPTED')
    expect(verify(item(s, 'FINAL_DECISION', 1, 2), s)?.ai).toMatchObject({ status: 'ACCEPTED', lowered: 'FINAL_DECISION' })
  })
  it('a plain yes to "is that final?" is final', () => {
    expect(status(talk('O So we are finalizing PostgreSQL, correct?', 'Y Yes.'), 'FINAL_DECISION', 1, 2)).toBe('FINAL_DECISION')
    expect(status(talk('O Can we use PostgreSQL?', 'O Is that final?', 'Y Haan ji.'), 'FINAL_DECISION', 1, 3)).toBe('FINAL_DECISION')
  })
  it('4 and 5: rejected and deferred need words that say so', () => {
    const s = talk("O Let's use Firebase.", "Y No, let's not use it.")
    expect(status(s, 'REJECTED', 1, 2)).toBe('REJECTED')
    expect(status(s, 'REJECTED', 1, null)).toBe('UNDER_DISCUSSION')
    expect(status(s, 'DEFERRED', 1, null)).toBe('UNDER_DISCUSSION')
  })
  it('6: unsure or only inferred is not final', () => {
    const s = talk('O PostgreSQL then.', 'Y Confirmed.')
    expect(status(s, 'FINAL_DECISION', 1, 2, { confidence: 0.5 })).toBe('UNDER_DISCUSSION')
    expect(status(s, 'FINAL_DECISION', 1, 2, { explicit: false })).toBe('UNDER_DISCUSSION')
    expect(status(talk('O Should we hire?', 'Y We need to think about it.'), 'UNRESOLVED', 1, 2)).toBe('UNRESOLVED')
  })
  it('7: Hindi and Hinglish', () => {
    // A new question after the agreement does not take it back; a question about the decision does.
    expect(status(talk('O Launch 21 March ko final, sab agree?', 'O Haan, agreed, 21 March aur budget kitna hai?'), 'FINAL_DECISION', 1, 2)).toBe('FINAL_DECISION')
    expect(status(talk('O Launch 21 March ko?', 'O Haan, 21 March aur final kab karein?'), 'FINAL_DECISION', 1, 2)).toBe('UNDER_DISCUSSION')
    expect(status(talk('O Launch 21 March ko?', 'O Haan, final karein?'), 'FINAL_DECISION', 1, 2)).toBe('UNDER_DISCUSSION')
    // One line can settle it.
    expect(status(talk('O Budget 75 hazaar final hai, usse zyada nahi milega.'), 'FINAL_DECISION', 1, null)).toBe('FINAL_DECISION')
    expect(status(talk('O Budget final karna hai kya?'), 'FINAL_DECISION', 1, null)).toBe('UNDER_DISCUSSION')
    expect(status(talk('O Budget abhi final nahi hai.'), 'FINAL_DECISION', 1, null)).toBe('UNDER_DISCUSSION')
    expect(status(talk('O PostgreSQL use karein?', 'Y Haan, final kar dete hain.'), 'FINAL_DECISION', 1, 2)).toBe('FINAL_DECISION')
    for (const no of ['Y Abhi final nahi hua.', 'Y अभी confirm नहीं है.', 'Y अभी तय नहीं हुआ।']) expect(status(talk('O PostgreSQL use karein?', no), 'FINAL_DECISION', 1, 2)).toBe('UNDER_DISCUSSION')
  })
  it('11: words that were never said are dropped', () => {
    const s = talk('O We talked about lunch.')
    expect(verify(item(s, 'FINAL_DECISION', 1, 1, { proposal: { line: 1, quote: 'We will use Oracle for billing' } }), s)).toBeNull()
    expect(verify(item(s, 'FINAL_DECISION', 9, null), s)).toBeNull()
    expect(verify('nonsense', s)).toBeNull()
  })
  it('11: an invented number or day is replaced by the real words', () => {
    const s = talk('O Budget is 50,000, confirmed.')
    expect(verify(item(s, 'FINAL_DECISION', 1, 1, { text: 'Budget is 80000.' }), s)?.text).toBe('Budget is 50,000, confirmed.')
    expect(verify(item(s, 'FINAL_DECISION', 1, 1, { text: 'Budget is 50000 by Friday.' }), s)?.text).toBe('Budget is 50,000, confirmed.')
    expect(verify(item(s, 'FINAL_DECISION', 1, 1, { text: 'The budget is 50000.' }), s)?.text).toBe('The budget is 50000.')
  })
  it('parts of a long meeting overlap and cover every line', () => {
    const s = talk(...Array.from({ length: 900 }, (_, i) => `O line number ${i} with some more words in it`))
    const p = parts(s)
    expect(p.length).toBeGreaterThan(1)
    expect([p[0][0], p.at(-1)![1]]).toEqual([0, 900])
    p.slice(1).forEach(([from], i) => expect(from).toBe(p[i][1] - 4))
  })
})

describe('history, corrections and questions', () => {
  let dir: string
  let store: Store
  /** Replies by kind of question; each list is used in order. */
  let replies: Record<'find' | 'link' | 'ask', (object | Error)[]>
  let asked: { kind: string; user: string }[]
  let book: DecisionBook
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'recall-'))
    store = new Store(dir, safe)
    replies = { find: [], link: [], ask: [] }
    asked = []
    book = new DecisionBook(store, {
      chat: async (system, user) => {
        const kind = system.startsWith('You find') ? 'find' : system.startsWith('You compare') ? 'link' : 'ask'
        asked.push({ kind, user })
        const r = replies[kind].shift()
        if (!r) throw new Error(`unexpected ${kind}`)
        if (r instanceof Error) throw r
        return JSON.stringify(r)
      }
    }, () => false, () => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })
  const meeting = (day: number, ...lines: string[]) => {
    const m = store.create('Meet', makeConsent('everyone', null), new Date(2026, 5, day).getTime())
    store.update(m.id, (x) => { x.status = 'done'; x.segments = talk(...lines) })
    return { id: m.id, s: talk(...lines) }
  }
  const run = async (id: string) => {
    book.add(id)
    await vi.waitFor(() => expect(['queued', 'working']).not.toContain(book.job(id)?.state))
    expect(book.job(id)).toBeNull()
  }
  const link = (relation: string) => ({ links: [{ item: 'N1', earlier: 'E1', relation }] })
  const three = async () => {
    const a = meeting(1, 'O We will use MongoDB, that is final.')
    const b = meeting(2, 'O We should switch to PostgreSQL.', 'Y Let us check the cost.')
    const c = meeting(3, 'O Confirmed, we are switching to PostgreSQL.')
    replies.find.push({ items: [item(a.s, 'FINAL_DECISION', 1, 1)] }, { items: [item(b.s, 'UNDER_DISCUSSION', 1, 2)] }, { items: [item(c.s, 'FINAL_DECISION', 1, 1)] })
    replies.link.push(link('replaces'), link('replaces'))
    await run(a.id); await run(b.id)
    expect(book.list(a.id)[0].replacedBy).toBeNull() // a proposal to change is not a change
    await run(c.id)
    return { a, b, c }
  }

  it('8: a later final decision replaces the earlier one and keeps it', async () => {
    const { a, b, c } = await three()
    expect(book.list(a.id)[0]).toMatchObject({ status: 'FINAL_DECISION', replacedBy: { meetingId: c.id }, text: 'We will use MongoDB, that is final.' })
    expect(book.list(b.id)[0]).toMatchObject({ status: 'UNDER_DISCUSSION', previous: { meetingId: a.id } })
    expect(book.list(c.id)[0]).toMatchObject({ replacedBy: null, previous: { meetingId: a.id, relation: 'replaces' }, proposal: { start: 0 } })
  })
  it('8: also inside one meeting, and when the older meeting is checked last', async () => {
    const one = meeting(1, 'O MongoDB is final.', 'O No wait, PostgreSQL is final.')
    replies.find.push({ items: [item(one.s, 'FINAL_DECISION', 1, 1), item(one.s, 'FINAL_DECISION', 2, 2, { replaces: 1 })] })
    await run(one.id)
    expect(book.list(one.id).map((d) => !!d.replacedBy)).toEqual([true, false])

    const old = meeting(10, 'O Office in Pune, confirmed.')
    const late = meeting(11, 'O Office in Delhi, confirmed.')
    replies.find.push({ items: [item(late.s, 'FINAL_DECISION', 1, 1)] }, { items: [item(old.s, 'FINAL_DECISION', 1, 1)] })
    replies.link.push({ links: [] }, { links: [] }, link('replaces'))
    await run(late.id); await run(old.id)
    expect(book.list(old.id)[0].replacedBy?.meetingId).toBe(late.id)
  })
  it('9: questions follow the status, not the model', async () => {
    const { a, b, c } = await three()
    const all = { ids: ['D1', 'D2', 'D3'] }
    replies.ask.push({ want: 'final', ...all }, { want: 'options', ...all }, { want: 'pending', ...all }, { want: 'check', ids: ['D2'] }, { want: 'final', ids: [] }, { want: 'check', ids: ['D3'] })
    const f = await book.ask('What did we finalize about the database?')
    expect(f.items.map((d) => d.meetingId)).toEqual([c.id, a.id])
    expect(f.text).toContain('switching to PostgreSQL')
    expect(asked.at(-1)!.user).toContain('REPLACED')
    expect((await book.ask('What options did we discuss?')).items).toHaveLength(3)
    expect((await book.ask('What is pending?')).items.map((d) => d.meetingId)).toEqual([b.id])
    expect((await book.ask('Is it done?')).text).toContain('No confirmed final decision')
    expect(await book.ask('Launch date?')).toMatchObject({ items: [], text: expect.stringContaining('No confirmed final decision') })
    // The AI picked only the replaced MongoDB decision: the current one still comes first.
    expect((await book.ask('Is it done?')).items.map((d) => d.meetingId)).toEqual([c.id, a.id])
  })
  it('10: a correction changes the label, the history and the answers, and survives a new check', async () => {
    const { a, c } = await three()
    const d = book.list(c.id)[0]
    book.correct(c.id, d.id, 'UNDER_DISCUSSION')
    expect(book.list(c.id)[0]).toMatchObject({ status: 'UNDER_DISCUSSION', ai: { status: 'FINAL_DECISION' }, corrections: [{ from: 'FINAL_DECISION', to: 'UNDER_DISCUSSION' }] })
    expect(book.list(a.id)[0].replacedBy).toBeNull()
    expect(() => book.correct(c.id, d.id, 'DONE')).toThrow()
    store.update(c.id, (m) => void (m.segments[0].text += ' Today.'))
    expect(book.state(store.get(c.id)!)).toBe('old')
    replies.find.push({ items: [item(c.s, 'FINAL_DECISION', 1, 1)] })
    await run(c.id)
    expect(book.list(c.id)).toMatchObject([{ id: d.id, status: 'UNDER_DISCUSSION' }])
    expect(store.get(c.id)!.decisionsBefore).toHaveLength(1)
  })
  it('a new check keeps ids, so links from later meetings stay; a removed link stays removed', async () => {
    const { a, c } = await three()
    const id = book.list(a.id)[0].id
    store.update(a.id, (m) => void (m.segments[0].text += ' Ok.'))
    replies.find.push({ items: [item(a.s, 'FINAL_DECISION', 1, 1)] })
    await run(a.id)
    expect(book.list(a.id)[0]).toMatchObject({ id, replacedBy: { meetingId: c.id } })
    book.unlink(c.id, book.list(c.id)[0].id)
    expect(book.list(a.id)[0].replacedBy).toBeNull()
    expect(store.get(c.id)!.decisions![0].link?.removedAt).toBeGreaterThan(0)
  })
  it('an unchanged transcript is not paid for twice', async () => {
    const m = meeting(1, 'O Hello.')
    replies.find.push({ items: [] })
    await run(m.id); await run(m.id)
    expect(asked).toHaveLength(1)
  })
  it('waits at the free limit and keeps finished parts', async () => {
    const m = meeting(1, ...Array.from({ length: 250 }, (_, i) => `O line number ${i} with some more words in it`))
    expect(parts(m.s)).toHaveLength(2)
    replies.find.push({ items: [] }, new AiError('limit', 1), { items: [] })
    vi.useFakeTimers()
    book.add(m.id)
    await vi.advanceTimersByTimeAsync(10)
    expect(book.job(m.id)?.state).toBe('waiting')
    await vi.advanceTimersByTimeAsync(61_000)
    expect(book.job(m.id)).toBeNull()
    expect(asked).toHaveLength(3)
    expect(store.get(m.id)!.decisionsKey).toBeTruthy()
  })
})
