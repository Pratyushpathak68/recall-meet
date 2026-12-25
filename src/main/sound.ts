import { existsSync, renameSync, rmSync } from 'node:fs'
import type { Meeting } from '../shared/types'
import { readWavRange } from './audio'
import type { Store } from './store'

const DAY = 86_400_000
export const KEEP_DAYS = [0, 7, 30, 90]

/** Makes finished recordings small, and removes old ones when the user asked for that. */
export class Sound {
  private current: string | null = null
  private timer: NodeJS.Timeout | undefined
  /** Not tried again until the app starts again. The big file stays. */
  private failed = new Set<string>()

  constructor(
    private store: Store,
    /** A recording or an upload is running. */
    private busy: () => boolean,
    /** Text is still being made from this sound. */
    private inUse: (id: string) => boolean,
    /** Runs in the window, which has the encoder. */
    private compress: (id: string) => Promise<'done' | 'later'>,
    private changed: () => void,
    private removed: (id: string) => void
  ) {}

  private finished(m: Meeting): boolean {
    return m.status === 'done' && !m.pending.length && !m.textUntil && !this.inUse(m.id)
  }

  schedule(ms = 2000): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.next(), ms)
  }

  stop(): void {
    clearTimeout(this.timer)
  }

  async next(): Promise<void> {
    if (this.current) return
    for (const m of this.store.list()) {
      if (this.busy()) break
      if (this.failed.has(m.id) || !this.finished(m)) continue
      try {
        this.store.lockSound(m.id)
      } catch (e) {
        this.failed.add(m.id)
        console.error('Could not encrypt the sound', (e as Error).message)
        continue
      }
      const big = this.store.audioPath(m.id)
      if (!existsSync(big)) continue
      if (existsSync(this.store.smallPath(m.id))) {
        // The app closed just before the big file was removed.
        rmSync(big, { force: true })
        continue
      }
      this.current = m.id
      try {
        if ((await this.compress(m.id)) === 'done') this.changed()
      } catch (e) {
        this.failed.add(m.id)
        console.error('Could not make the sound smaller', (e as Error).message)
      }
      this.current = null
    }
    // Some may have been open in the player.
    this.schedule(60_000)
  }

  /** The next 10 seconds. Empty at the end, null to stop. */
  read(id: string, at: number): ArrayBuffer | null {
    if (id !== this.current || this.busy()) return null
    const b = readWavRange(this.store.audioPath(id), { start: at, end: at + 10 }, this.store.safe)
    return new Uint8Array(b).buffer
  }

  save(id: string, data: ArrayBuffer): void {
    const m = this.store.get(id)
    if (id !== this.current || !m || !this.finished(m) || !data.byteLength) throw new Error('Not expected')
    const path = this.store.smallPath(id)
    const w = this.store.safe.writer(path + '.tmp')
    w.write(Buffer.from(data))
    w.close()
    renameSync(path + '.tmp', path)
    rmSync(this.store.audioPath(id), { force: true })
  }

  /** Recordings older than this many days whose text is complete. Without text, the sound is all there is. */
  old(days: number, now = Date.now()): string[] {
    if (!days) return []
    return this.store
      .list()
      .filter((m) => m.startedAt + m.duration * 1000 < now - days * DAY && m.id !== this.current && this.finished(m))
      .filter((m) => this.store.soundFile(m.id) && this.store.get(m.id)?.segments.length)
      .map((m) => m.id)
  }

  sweep(days: number, now = Date.now()): void {
    const ids = this.old(days, now)
    for (const id of ids) {
      for (const p of [this.store.audioPath(id), this.store.smallPath(id), this.store.micPath(id)]) rmSync(p, { force: true })
      this.store.update(id, (m) => void (m.soundRemovedAt = now))
      this.removed(id)
    }
    if (ids.length) this.changed()
  }
}

