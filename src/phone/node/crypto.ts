import { gcm } from '@noble/ciphers/aes.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { Buffer } from 'buffer/'

/** The few parts of node:crypto that the shared code uses, for a phone. Tests compare each with the real one. */
export const randomBytes = (n: number): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(n)))
export const randomUUID = (): string => crypto.randomUUID()

export function createHash(name: string): { update(text: string): { digest(kind: 'hex'): string } } {
  if (name !== 'sha256') throw new Error('Only sha256')
  return { update: (text) => ({ digest: () => Buffer.from(sha256(new TextEncoder().encode(text))).toString('hex') }) }
}

const TAG = 16

/** The whole result comes from final(), which is where a wrong key or a changed file is noticed. */
class Gcm {
  private about = new Uint8Array()
  private tag = new Uint8Array()
  private parts: Uint8Array[] = []
  constructor(private lock: boolean, private key: Uint8Array, private iv: Uint8Array) {}

  setAAD(about: Uint8Array): this {
    this.about = about.slice()
    return this
  }
  setAuthTag(tag: Uint8Array): void {
    this.tag = tag.slice()
  }
  getAuthTag(): Buffer {
    return Buffer.from(this.tag)
  }
  update(data: Uint8Array): Buffer {
    this.parts.push(data)
    return Buffer.alloc(0)
  }
  final(): Buffer {
    const box = gcm(new Uint8Array(this.key), new Uint8Array(this.iv), this.about)
    const data = Buffer.concat(this.lock ? this.parts : [...this.parts, this.tag])
    const out = this.lock ? box.encrypt(new Uint8Array(data)) : box.decrypt(new Uint8Array(data))
    if (!this.lock) return Buffer.from(out)
    this.tag = out.slice(out.length - TAG)
    return Buffer.from(out.subarray(0, out.length - TAG))
  }
}
const only = (name: string): void => {
  if (name !== 'aes-256-gcm') throw new Error('Only aes-256-gcm')
}
export const createCipheriv = (name: string, key: Uint8Array, iv: Uint8Array): Gcm => (only(name), new Gcm(true, key, iv))
export const createDecipheriv = (name: string, key: Uint8Array, iv: Uint8Array): Gcm => (only(name), new Gcm(false, key, iv))
