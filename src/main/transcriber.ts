import { existsSync } from 'node:fs'
import { Chunker, RATE, readWavRange, toFloat, toPcm, type Chunk } from './audio'
import type { Speech } from './pro'
import { Jobs } from './jobs'
import type { Store } from './store'

/**
 * Long pieces, because the free plan counts requests (100 a day) as well as minutes
 * (2 hours a day), but short enough for a slow upload: 80 s is 2.6 MB.
 */
const TARGET = 80
const FRAME = RATE / 10
const BLOCK = 10

/**
 * Makes text from audio that is already on disk: uploaded files, and parts that
 * failed while recording. Progress is saved after every piece, so nothing is
 * paid for twice, and it waits by itself when the free limit is reached.
 */
export class Transcriber extends Jobs {
  constructor(
    private store: Store,
    private ai: Speech,
    busy: () => boolean,
    changed: () => void,
    /** All text of this meeting is there. */
    private complete: (id: string) => void = () => {}
  ) {
    super(busy, changed)
  }

  protected async work(id: string): Promise<boolean> {
    for (;;) {
      const m = this.store.get(id)
      if (!m || !this.active(id)) return true
      const part = m.pending[0]
      if (!part) {
        this.store.tidy(id)
        this.complete(id)
        return true
      }
      const mix = this.store.audioPath(id)
      const you = this.store.micPath(id)
      // Old recordings have only the mixed sound.
      const split = part.source !== undefined && existsSync(you)
      const chunker = new Chunker(15)
      let chunk: Chunk | null = null
      let at = part.start
      while (!chunk && at < part.end) {
        const r = { start: at, end: Math.min(part.end, at + BLOCK) }
        for (const p of split ? [mix, you] : [mix]) await this.store.bring(p, r.start, r.end)
        let block = toFloat(readWavRange(split && part.source === 'you' ? you : mix, r, this.store.safe))
        if (split && part.source === 'them') {
          const mine = toFloat(readWavRange(you, r, this.store.safe))
          block = block.map((v, i) => v - (mine[i] ?? 0))
        }
        if (!block.length) break
        for (let i = 0; i < block.length && !chunk; i += FRAME) {
          chunk = chunker.feed(block.subarray(i, i + FRAME), TARGET)
          at = r.start + Math.min(i + FRAME, block.length) / RATE
        }
      }
      chunk ??= chunker.flush()
      const done = chunk && at < part.end - 0.05 ? at : part.end
      const heard = chunk
        ? await this.ai.transcribe(toPcm(chunk.samples), part.start + chunk.start, part.source ?? 'them')
        : null
      if (!this.active(id)) return true
      this.store.addText(id, heard, (now) => {
        now.pending = now.pending.flatMap((p) =>
          p.source === part.source && p.start === part.start ? (done < p.end ? [{ ...p, start: done }] : []) : [p]
        )
      })
      this.changed()
      // Goes on after the recording.
      if (this.busy()) return false
    }
  }
}
