import { Buffer } from 'buffer/'
import type { PhoneBox } from './disk'
import { native } from './native'

interface Saved { by: 'keystore' | 'browser'; data: string | Uint8Array; key?: CryptoKey; iv?: Uint8Array<ArrayBuffer> }

/** The key for everything RecallMeet saves on this phone. null: it was locked by another phone or an old install. */
export async function dataKey(box: PhoneBox): Promise<Uint8Array | null> {
  const saved = await box.small<Saved>('key')
  if (saved) {
    try {
      if (saved.by === 'keystore') return Buffer.from((await native!.unlock({ data: saved.data as string })).data, 'base64')
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv! }, saved.key!, saved.data as Uint8Array<ArrayBuffer>))
    } catch {
      return null
    }
  }
  const secret = crypto.getRandomValues(new Uint8Array(32))
  if (native) await box.setSmall('key', { by: 'keystore', data: (await native.lock({ data: Buffer.from(secret).toString('base64') })).data } satisfies Saved)
  else {
    // A browser has no Keystore. This key cannot be read by a page, only used.
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    await box.setSmall('key', { by: 'browser', key, iv, data: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, secret)) } satisfies Saved)
  }
  return secret
}
