import { createHash, randomBytes } from 'node:crypto'
import { Refused } from './refused.ts'

const MINUTES = 10
const token = (): string => randomBytes(32).toString('base64url')
const APP = 'app.recallmeet.phone://signin'

/** Answers with a jump to another address. */
export class Go {
  readonly to: string
  constructor(to: string) {
    this.to = to
  }
}
export interface Person { sub: string; name: string; email: string }

/**
 * Sign in with Google. The client secret stays here, and Google sends the user back to this server.
 * From here a one-time code goes back to the device that started, and only works with the secret (`verifier`) that this device kept.
 * So a sign-in link sent to someone else gives the sender nothing.
 */
export class Google {
  private started = new Map<string, { challenge: string; nonce: string; back: string; until: number }>()
  private done = new Map<string, { challenge: string; person: Person; until: number }>()
  private id: string
  private secret: string
  private here: string
  private auth: string
  private tokens: string

  /** `site`: the address of this server as the browser sees it. */
  constructor(id: string, secret: string, site: string, standIn?: string) {
    this.id = id
    this.secret = secret
    this.here = `${site.replace(/\/$/, '')}/api/google/done`
    this.auth = standIn ? `${standIn}/google/auth` : 'https://accounts.google.com/o/oauth2/v2/auth'
    this.tokens = standIn ? `${standIn}/google/token` : 'https://oauth2.googleapis.com/token'
  }

  private tidy(): void {
    for (const m of [this.started, this.done] as Map<string, { until: number }>[]) for (const [k, v] of m) if (v.until < Date.now() || m.size > 5000) m.delete(k)
  }

  /** `origin`: from the browser itself, already on our list. `port`: where the laptop app listens. */
  start(challenge: string, origin: string | undefined, port: unknown): { url: string } {
    if (!this.id || !this.secret) throw new Refused(503, 'Google sign-in is not set up on this server yet.')
    if (!/^[0-9a-f]{64}$/.test(challenge)) throw new Refused(400, 'Bad request')
    let back = origin === 'https://localhost' ? APP : origin ? `${origin}/` : ''
    if (!back) {
      if (!Number.isInteger(port) || Number(port) < 1024 || Number(port) > 65_535) throw new Refused(400, 'Bad request')
      back = `http://127.0.0.1:${port}/`
    }
    this.tidy()
    const [state, nonce] = [token(), token()]
    this.started.set(state, { challenge, nonce, back, until: Date.now() + MINUTES * 60_000 })
    return { url: `${this.auth}?${new URLSearchParams({ client_id: this.id, redirect_uri: this.here, response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account' })}` }
  }

  /** Google sent the user's browser here. */
  async back(q: URLSearchParams): Promise<Go> {
    const s = this.started.get(q.get('state') ?? '')
    this.started.delete(q.get('state') ?? '')
    if (!s || s.until < Date.now()) throw new Refused(400, 'This sign-in is too old. Please start again in RecallMeet.')
    const code = q.get('code')
    const person = code ? await this.person(code, s.nonce) : null
    if (!person) return new Go(`${s.back}?google_error=${code ? 'failed' : 'cancelled'}`)
    const once = token()
    this.done.set(once, { challenge: s.challenge, person, until: Date.now() + 2 * 60_000 })
    return new Go(`${s.back}?google=${once}`)
  }

  private async person(code: string, nonce: string): Promise<Person | null> {
    try {
      const res = await fetch(this.tokens, { method: 'POST', body: new URLSearchParams({ code, client_id: this.id, client_secret: this.secret, redirect_uri: this.here, grant_type: 'authorization_code' }), signal: AbortSignal.timeout(20_000) })
      if (!res.ok) {
        console.error('Google refused the sign-in', res.status)
        return null
      }
      // It comes straight from Google over https, so its signature does not need another check (Google's own guide).
      const t = JSON.parse(Buffer.from(String(((await res.json()) as { id_token?: string }).id_token).split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>
      const right = ['https://accounts.google.com', 'accounts.google.com'].includes(String(t.iss)) && t.aud === this.id && t.nonce === nonce && Number(t.exp) * 1000 > Date.now()
      if (!right || t.email_verified !== true || typeof t.sub !== 'string' || typeof t.email !== 'string') return null
      return { sub: t.sub, email: t.email.toLowerCase(), name: (typeof t.name === 'string' && t.name.trim().slice(0, 80)) || t.email.split('@')[0] }
    } catch {
      return null
    }
  }

  finish(code: string, verifier: string): Person {
    const d = this.done.get(code)
    this.done.delete(code)
    if (!d || d.until < Date.now() || createHash('sha256').update(verifier).digest('hex') !== d.challenge) throw new Refused(403, 'This sign-in did not work. Please try again.')
    return d.person
  }
}
