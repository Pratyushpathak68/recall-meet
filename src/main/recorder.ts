import type { MeetingDetail, Source } from '../shared/types'
import { Chunker, chunkTarget, mergeRanges, mix, toPcm, WavWriter, type Chunk } from './audio'
import type { Speech } from './pro'
import type { Store } from './store'

const SOURCES = ['them', 'you'] as const

export class Recorder {
  private wav: WavWriter
  /** The mic alone, kept only until all text is made, so later text still knows who is "You". */
  private mic: WavWriter | null
  private chunkers: Record<Source, Chunker> = { them: new Chunker(), you: new Chunker() }
  private queue: Promise<void> = Promise.resolve()
  private lastLoud = Date.now()
  private discarded = false

  constructor(
    readonly meeting: MeetingDetail,
    private store: Store,
    private ai: Speech,
    withMic: boolean,
    private changed: (id: string, error?: string) => void
  ) {
    this.wav = new WavWriter(store.audioPath(meeting.id), store.safe)
    this.mic = withMic ? new WavWriter(store.micPath(meeting.id), store.safe) : null
    store.update(meeting.id, (m) => void (m.textUntil = { them: 0, ...(withMic ? { you: 0 } : {}) }))
  }

  get seconds(): number {
    return this.wav.seconds
  }

  /** How long the other side has been silent. */
  get quietMs(): number {
    return Date.now() - this.lastLoud
  }

  feed(them: Float32Array, you: Float32Array): void {
    this.wav.write(toPcm(mix(them, you)))
    this.mic?.write(toPcm(you))
    if (them.some((v) => Math.abs(v) > 0.02)) this.lastLoud = Date.now()
    const target = chunkTarget(this.ai.requestsLeft)
    for (const [source, data] of [['them', them], ['you', you]] as const) {
      const c = this.chunkers[source].feed(data, target)
      if (c) this.send(c, source)
    }
  }

  private send(c: Chunk, source: Source): void {
    const id = this.meeting.id
    // One at a time: keeps text in order and stays under the per-minute limit.
    this.queue = this.queue.then(async () => {
      if (this.discarded) return
      let heard = null
      let error: string | undefined
      try {
        heard = await this.ai.transcribe(toPcm(c.samples), c.start, source)
      } catch (e) {
        error = (e as Error).message
      }
      if (this.discarded) return
      this.store.addText(id, heard, (m) => {
        // The audio is safe on disk, so this part can be done later.
        if (error) m.pending = mergeRanges([...m.pending, { start: c.start, end: c.end, source }])
        if (m.textUntil) m.textUntil[source] = c.end
      })
      this.changed(id, error)
    })
  }

  /** Someone objected: what is still waiting is never sent. */
  discard(): void {
    this.discarded = true
  }

  /** Closes the audio at once; the returned promise waits for the last text. */
  stop(): Promise<void> {
    for (const source of SOURCES) {
      const c = this.chunkers[source].flush()
      if (c) this.send(c, source)
    }
    this.wav.close()
    this.mic?.close()
    const id = this.meeting.id
    this.store.update(id, (m) => {
      m.status = 'done'
      m.duration = this.wav.seconds
    })
    this.changed(id)
    return this.queue.then(() => {
      this.store.update(id, (m) => void delete m.textUntil)
      this.store.tidy(id)
    })
  }
}
