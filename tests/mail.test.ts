import { expect, it } from 'vitest'
import { guessDue, mailText, usualTimes } from '../src/shared/mail'

// A Saturday.
const met = new Date(2026, 11, 26, 11).getTime()
const day = (s: string | null) => { const t = guessDue(s, met); return t === null ? null : new Date(t).toDateString() }

it('guesses a day from spoken words, or says nothing', () => {
  expect(day('Friday tak')).toBe('Fri Jan 01 2027')
  expect(day('शुक्रवार तक')).toBe('Fri Jan 01 2027')
  expect(day('Saturday')).toBe('Sat Jan 02 2027')
  expect(day('kal subah')).toBe('Sun Dec 27 2026')
  expect(day('parson tak')).toBe('Mon Dec 28 2026')
  expect(day('aaj')).toBe('Sat Dec 26 2026')
  expect(day('14 March ko')).toBe('Sun Mar 14 2027')
  expect(day('March 14')).toBe('Sun Mar 14 2027')
  expect(day('31st december')).toBe('Thu Dec 31 2026')
  expect(day('in 3 days')).toBe('Tue Dec 29 2026')
  expect(day('31 Feb')).toBeNull()
  expect(day('jaldi se')).toBeNull()
  expect(day(null)).toBeNull()
})

it('reminds the evening before and that morning, never in the past', () => {
  const due = guessDue('Friday', met)!
  expect(usualTimes(due, met).map((t) => new Date(t).toString().slice(0, 21))).toEqual(['Thu Dec 31 2026 18:00', 'Fri Jan 01 2027 09:00'])
  expect(usualTimes(due, due - 2 * 3_600_000)).toEqual([due - 3_600_000])
  expect(usualTimes(due, due - 60_000)).toEqual([due])
  expect(usualTimes(due, due + 1)).toEqual([])
})

it('says who sent it', () => {
  const t = mailText({ kind: 'assign', tasks: ['A', 'B'], note: '', due: null }, { name: 'Asha', email: 'a@example.com' }, { name: 'Riya', email: 'r@example.com' }, true)
  expect(t.subject).toBe('Asha gave you work: 2 tasks')
  expect(t.end).toContain('a@example.com')
})
