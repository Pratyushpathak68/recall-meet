import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Google } from '../server/google'
import { googleCode } from '../src/main/google'

let claims: Record<string, unknown> = {}
let google: Google
let server: Server
beforeAll(async () => {
  server = createServer((_q, r) => void r.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` })))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  google = new Google('client', 'secret', 'http://localhost:8787/', `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})
afterAll(() => void server.close())
const hash = (v: string): string => createHash('sha256').update(v).digest('hex')
const begin = (verifier = 'v', origin?: string) => {
  const q = new URL(google.start(hash(verifier), origin, 5000).url).searchParams
  claims = { iss: 'https://accounts.google.com', aud: 'client', nonce: q.get('nonce'), exp: Date.now() / 1000 + 60, sub: '1', email: 'A@example.com', email_verified: true, name: 'A' }
  return q.get('state')!
}
const back = async (state: string) => new URL((await google.back(new URLSearchParams({ state, code: 'c' }))).to)

it('a good sign-in works once, and only for the device that started it', async () => {
  const url = await back(begin())
  expect(url.origin).toBe('http://127.0.0.1:5000')
  expect(google.finish(url.searchParams.get('google')!, 'v')).toEqual({ sub: '1', email: 'a@example.com', name: 'A' })
  expect(() => google.finish(url.searchParams.get('google')!, 'v')).toThrow('did not work')
  const other = await back(begin())
  expect(() => google.finish(other.searchParams.get('google')!, 'someone else')).toThrow('did not work')
})
it('the answer goes only where it should', async () => {
  expect((await back(begin('v', 'http://localhost:5199'))).origin).toBe('http://localhost:5199')
  expect((await back(begin('v', 'https://localhost'))).protocol).toBe('app.recallmeet.phone:')
  expect(() => google.start(hash('v'), undefined, 'evil.example')).toThrow('Bad request')
  const state = begin()
  await back(state)
  await expect(back(state)).rejects.toThrow('too old')
})
it.each([['aud', 'other'], ['iss', 'https://evil.example'], ['nonce', 'old'], ['exp', 1], ['email_verified', false], ['sub', undefined]])('refuses a wrong %s', async (k, v) => {
  const state = begin()
  claims[k] = v
  expect((await back(state)).searchParams.get('google_error')).toBe('failed')
})
it('says when it is not set up', () => {
  expect(() => new Google('', '', 'http://x').start(hash('v'), undefined, 5000)).toThrow('not set up')
})
it('the laptop hears the answer, and a stop', async () => {
  expect(await googleCode(async (port) => `http://127.0.0.1:${port}/?google=abc`, async (u) => void (await fetch(u)))).toBe('abc')
  await expect(googleCode(async (port) => `http://127.0.0.1:${port}/?google_error=cancelled`, async (u) => void (await fetch(u)))).rejects.toThrow('You stopped')
})
