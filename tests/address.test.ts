import { expect, it } from 'vitest'
import { address } from '../server/app'

const req = (seen?: string) => ({ headers: seen === undefined ? {} : { 'x-forwarded-for': seen }, socket: { remoteAddress: '10.0.0.1' } }) as never

it('does not believe the header without a proxy of ours', () => expect(address(req('6.6.6.6'), 0)).toBe('10.0.0.1'))
it('takes what our own proxy saw, not what the user typed', () => {
  expect(address(req('6.6.6.6, 1.2.3.4'), 1)).toBe('1.2.3.4')
  expect(address(req('6.6.6.6, 1.2.3.4, 9.9.9.9'), 2)).toBe('1.2.3.4')
})
it('falls back when the header is missing or too short', () => {
  expect(address(req(), 1)).toBe('10.0.0.1')
  expect(address(req('1.2.3.4'), 2)).toBe('10.0.0.1')
})
