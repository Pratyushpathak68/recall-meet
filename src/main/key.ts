import { safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import type { KeyFrom } from '../shared/types'

/** The user's key for one service: encrypted by Windows, or read from .env during development. */
export class KeyFile {
  constructor(private path: string, private envPath: string | null, private name = 'GROQ_API_KEY') {}

  private fromEnv(): string | null {
    const set = process.env[this.name]
    if (set !== undefined) return set.trim() || null
    if (!this.envPath) return null
    try {
      return parseEnv(readFileSync(this.envPath, 'utf8'))[this.name]?.trim() || null
    } catch {
      return null
    }
  }

  get(): string | null {
    try {
      if (existsSync(this.path)) return safeStorage.decryptString(readFileSync(this.path))
    } catch {
      // Saved by another Windows user or damaged: ask for it again.
    }
    return this.fromEnv()
  }

  from(): KeyFrom {
    return existsSync(this.path) ? 'saved' : this.fromEnv() ? 'env' : 'none'
  }

  save(key: string): void {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows could not encrypt the key, so it was not saved.')
    writeFileSync(this.path, safeStorage.encryptString(key))
  }

  remove(): void {
    rmSync(this.path, { force: true })
  }
}
