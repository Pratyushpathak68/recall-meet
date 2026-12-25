import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { checkPassword, hashPassword, Vault } from '../server/crypto'
import { merge } from '../src/main/sync'
import type { Decision, MeetingDetail } from '../src/shared/types'

describe('encryption on the server', () => {
  const v = new Vault(randomBytes(32).toString('hex'))
  it('hides the text, and opens only at its own place', () => {
    const sealed = v.seal({ text: 'Budget 50,000 है' }, 'a/1')
    expect(sealed.includes('Budget')).toBe(false)
    expect(v.open(sealed, 'a/1')).toEqual({ text: 'Budget 50,000 है' })
    expect(() => v.open(sealed, 'b/1')).toThrow()
    expect(() => new Vault(randomBytes(32).toString('hex')).open(sealed, 'a/1')).toThrow()
    expect(() => new Vault('')).toThrow('server:key')
  })
  it('checks passwords without storing them', async () => {
    const saved = await hashPassword('correct horse')
    expect(saved).not.toContain('horse')
    expect([await checkPassword('correct horse', saved), await checkPassword('wrong horse', saved)]).toEqual([true, false])
  })
})

it('two changes to one meeting keep the corrections of both laptops', () => {
  const d = (id: string, at: number, more = {}) => ({ id, updatedAt: at, verifiedAt: null, proposal: { start: 1 }, ...more }) as Decision
  const base = { title: 'A', segments: [{ source: 'them', start: 1, end: 2, text: 'x' }, { source: 'them', start: 3, end: 4, text: 'y' }] } as MeetingDetail
  const here = { ...base, segments: [{ ...base.segments[0], text: 'X', original: 'x' }, base.segments[1]], decisions: [d('1', 9), d('2', 1)], decisionsKey: 'k' }
  const there = { ...base, title: 'B', segments: [base.segments[0], { ...base.segments[1], text: 'Y', original: 'y' }], decisions: [d('1', 5), d('2', 7)], decisionsKey: 'k' }
  const m = merge(here, there)
  expect([m.title, ...m.segments.map((s) => s.text)]).toEqual(['B', 'X', 'Y'])
  expect(m.decisions!.map((x) => x.updatedAt)).toEqual([9, 7])
})
