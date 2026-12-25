import { appendFileSync } from 'node:fs'
import type { Consent, ConsentBasis } from '../shared/types'

/** `services`: who gets the sound or the text. */
export const notice = (services: string[]): string =>
  `Hi everyone, I would like to record this meeting with RecallMeet to make a transcript and notes. The sound is turned into text by online services (${services.join(', ')}). ` +
  'Please reply OK if you agree. If you do not agree, tell me and I will not record.\n' +
  `Namaste, main notes ke liye ye meeting record karna chahta/chahti hoon. Awaaz ko text mein badalne ke liye online services (${services.join(', ')}) use hoti hain. Theek hai to OK likh dijiye. Mana ho to bata dijiye, main record nahi karunga/karungi.`

const STATEMENT: Record<ConsentBasis, string> = {
  everyone: 'The user confirmed that everyone in the meeting was told and agreed.',
  standing: 'The user confirmed earlier that people in their meetings have agreed in advance.',
  solo: 'The user confirmed that this is a video or audio with no other participants.'
}

export function isBasis(v: unknown): v is 'everyone' | 'solo' {
  return v === 'everyone' || v === 'solo'
}

export function makeConsent(basis: ConsentBasis, noticeCopiedAt: number | null, now = Date.now()): Consent {
  return { basis, statement: STATEMENT[basis], confirmedAt: now, noticeCopiedAt }
}

export type StoppedBy = 'window' | 'small box' | 'tray' | 'call ended' | 'objection' | 'error' | 'quit'
export type ConsentEvent = 'confirmed' | 'declined' | 'started' | 'file added' | 'old sound removed' | 'sent to ElevenLabs' | 'stopped' | 'withdrawn' | 'deleted'

/** An append-only record of consent. Holds no names, titles or speech. */
export class ConsentLog {
  constructor(private path: string) {}

  add(event: ConsentEvent, meetingId: string | null, detail: { basis?: ConsentBasis; by?: StoppedBy } = {}): void {
    appendFileSync(this.path, JSON.stringify({ at: new Date().toISOString(), event, meetingId, ...detail }) + '\n')
  }
}
