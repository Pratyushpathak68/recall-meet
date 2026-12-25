import { safeStorage } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { SavedLogin } from './sync'

/** The login, encrypted by Windows. */
export class SessionFile {
  constructor(private path: string) {}

  get(): SavedLogin | null {
    try {
      return JSON.parse(safeStorage.decryptString(readFileSync(this.path))) as SavedLogin
    } catch {
      return null
    }
  }

  set(login: SavedLogin | null): void {
    if (!login) return rmSync(this.path, { force: true })
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows could not encrypt the login, so it was not saved.')
    writeFileSync(this.path, safeStorage.encryptString(JSON.stringify(login)))
  }
}
