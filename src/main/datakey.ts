import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'

/**
 * The key for everything saved on this laptop. Windows locks it to this Windows user.
 * `waiting`: the very first start needs up to ten seconds.
 * null: there is a key, but it cannot be opened (another user, or Windows was installed again).
 */
export async function dataKey(folder: string, waiting = () => {}): Promise<Buffer | null> {
  // For our own test scripts, which look into the files. Never in an installed copy.
  if (!app.isPackaged && process.env.RECALL_TEST_KEY) return Buffer.from(process.env.RECALL_TEST_KEY, 'hex')
  const path = join(folder, 'data-key.bin')
  if (existsSync(path)) {
    try {
      const key = Buffer.from(safeStorage.decryptString(readFileSync(path)), 'hex')
      return key.length === 32 ? key : null
    } catch {
      return null
    }
  }
  if (!safeStorage.isEncryptionAvailable()) return null
  const key = randomBytes(32)
  const locked = safeStorage.encryptString(key.toString('hex'))
  // Windows' part of the lock is in "Local State", written a moment later. Without it our key could never be opened again.
  for (let i = 0; !ready(folder); i++) {
    if (i === 0) waiting()
    if (i >= 150) throw new Error('Windows did not save its part of the encryption key.')
    await new Promise((r) => setTimeout(r, 100))
  }
  writeFileSync(path + '.tmp', locked, { flush: true })
  renameSync(path + '.tmp', path)
  return key
}

function ready(folder: string): boolean {
  try {
    return !!(JSON.parse(readFileSync(join(folder, 'Local State'), 'utf8')) as { os_crypt?: { encrypted_key?: string } }).os_crypt?.encrypted_key
  } catch {
    return false
  }
}

/** Puts what cannot be opened aside. Nothing is deleted. */
export function setAside(folder: string, now = Date.now()): void {
  for (const n of readdirSync(folder)) if (['data-key.bin', 'meetings', 'prompts.json'].includes(n)) renameSync(join(folder, n), join(folder, `locked-${now}-${n}`))
}
