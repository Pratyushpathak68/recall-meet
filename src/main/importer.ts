import type { MeetingDetail } from '../shared/types'
import { toPcm, WavWriter } from './audio'
import type { Store } from './store'

/** Receives the sound of an uploaded file from the window, piece by piece. */
export class Importer {
  private open: { meeting: MeetingDetail; wav: WavWriter } | null = null

  constructor(private store: Store) {}

  get id(): string | null {
    return this.open?.meeting.id ?? null
  }

  begin(meeting: MeetingDetail): void {
    if (this.open) throw new Error('Another file is still being added.')
    this.open = { meeting, wav: new WavWriter(this.store.audioPath(meeting.id), this.store.safe) }
  }

  write(id: string, data: ArrayBuffer): void {
    if (this.open?.meeting.id !== id) throw new Error('This file is no longer being added.')
    this.open.wav.write(toPcm(new Float32Array(data)))
  }

  /** The whole file is waiting for text at first. */
  finish(id: string): void {
    if (this.open?.meeting.id !== id) throw new Error('This file is no longer being added.')
    const { wav } = this.open
    this.open = null
    wav.close()
    this.store.update(id, (m) => {
      m.status = 'done'
      m.duration = wav.seconds
      m.pending = wav.seconds > 0 ? [{ start: 0, end: wav.seconds }] : []
    })
  }

  cancel(): void {
    if (!this.open) return
    const { meeting, wav } = this.open
    this.open = null
    wav.close()
    this.store.remove(meeting.id)
  }
}
