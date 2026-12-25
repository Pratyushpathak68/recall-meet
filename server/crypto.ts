import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

/** Text is encrypted before it reaches MongoDB. The key is only on the server, never in the database. */
export class Vault {
  private data: Buffer
  private mail: Buffer

  constructor(hexKey: string) {
    if (!/^[0-9a-f]{64}$/i.test(hexKey)) throw new Error('RECALL_DATA_KEY is missing or wrong. Run: npm run server:key')
    const part = (name: string): Buffer => Buffer.from(hkdfSync('sha256', Buffer.from(hexKey, 'hex'), '', name, 32))
    this.data = part('data')
    this.mail = part('email')
  }

  /** `place` ties the text to its owner, so a record copied to another user cannot be opened. */
  seal(value: unknown, place: string): Buffer {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.data, iv).setAAD(Buffer.from(place))
    const body = Buffer.concat([c.update(gzipSync(JSON.stringify(value))), c.final()])
    return Buffer.concat([iv, c.getAuthTag(), body])
  }

  open(sealed: Buffer, place: string): unknown {
    const d = createDecipheriv('aes-256-gcm', this.data, sealed.subarray(0, 12)).setAAD(Buffer.from(place))
    d.setAuthTag(sealed.subarray(12, 28))
    return JSON.parse(gunzipSync(Buffer.concat([d.update(sealed.subarray(28)), d.final()])).toString('utf8'))
  }

  /** Finds a user without storing the address in readable form. */
  emailId(email: string): string {
    return createHmac('sha256', this.mail).update(email.trim().toLowerCase()).digest('hex')
  }
}

const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 }
const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((ok, fail) => scrypt(password.normalize('NFKC'), salt, 32, COST, (e, k) => (e ? fail(e) : ok(k))))

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`
}

export async function checkPassword(password: string, saved: string): Promise<boolean> {
  const [salt, key] = saved.split(':').map((x) => Buffer.from(x, 'hex'))
  return timingSafeEqual(await derive(password, salt), key)
}

export const newToken = (): string => randomBytes(32).toString('base64url')
/** Only this is stored, so a leaked database does not let anyone in. */
export const tokenId = (token: string): string => createHash('sha256').update(token).digest('hex')
