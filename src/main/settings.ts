import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Settings } from '../shared/types'
import { KEEP_DAYS } from './sound'

const DEFAULTS: Settings = { autoMode: 'ask', language: 'auto', recordMic: true, makeText: true, openAtLogin: false, consentAccepted: false, standingConsentAt: null, keepSoundDays: 0, usePro: false }

export class SettingsFile {
  value: Settings

  constructor(private path: string) {
    let saved: unknown = {}
    try {
      saved = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      // First run, or an unreadable file: start from the defaults.
    }
    this.value = { ...DEFAULTS, ...pick(saved) }
  }

  save(patch: unknown): Settings {
    this.value = { ...this.value, ...pick(patch) }
    // Recording by itself is only possible while the advance agreement stands.
    if (this.value.autoMode !== 'auto') this.value.standingConsentAt = null
    else if (!this.value.standingConsentAt) this.value.autoMode = 'ask'
    writeFileSync(this.path + '.tmp', JSON.stringify(this.value, null, 2))
    renameSync(this.path + '.tmp', this.path)
    return this.value
  }
}

/** Keeps only known settings with valid values. */
function pick(v: unknown): Partial<Settings> {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const out: Partial<Settings> = {}
  if (o.autoMode === 'auto' || o.autoMode === 'ask' || o.autoMode === 'off') out.autoMode = o.autoMode
  if (o.language === 'auto' || o.language === 'hi' || o.language === 'en') out.language = o.language
  for (const k of ['recordMic', 'makeText', 'openAtLogin', 'consentAccepted', 'usePro'] as const) {
    const x = o[k]
    if (typeof x === 'boolean') out[k] = x
  }
  if (o.standingConsentAt === null || typeof o.standingConsentAt === 'number') out.standingConsentAt = o.standingConsentAt
  if (typeof o.keepSoundDays === 'number' && KEEP_DAYS.includes(o.keepSoundDays)) out.keepSoundDays = o.keepSoundDays
  return out
}
