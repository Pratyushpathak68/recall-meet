import type { TextJob } from '../shared/types'
import { AiError } from './groq'

/** Runs one meeting at a time, and waits by itself when the free limit is reached. */
export abstract class Jobs {
  private jobs = new Map<string, TextJob>()
  private timers = new Map<string, NodeJS.Timeout>()
  private running = false

  constructor(
    /** Live text comes first while something is being recorded. */
    protected busy: () => boolean,
    protected changed: () => void
  ) {}

  /** Returns true when finished, false to be called again later. Must stop when active() is false. */
  protected abstract work(id: string): Promise<boolean>

  job(id: string): TextJob | null {
    return this.jobs.get(id) ?? null
  }

  protected active(id: string): boolean {
    return this.jobs.has(id)
  }

  private set(id: string, job: TextJob | null): void {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    if (job) this.jobs.set(id, job)
    else this.jobs.delete(id)
    this.changed()
  }

  fail(id: string, error: string): void {
    this.set(id, { state: 'stopped', error })
  }

  forget(id: string): void {
    this.set(id, null)
  }

  /** Used when the key or the switch changes, so nothing goes out later by surprise. */
  stopAll(): void {
    for (const id of [...this.jobs.keys()]) this.forget(id)
  }

  add(id: string): void {
    const state = this.jobs.get(id)?.state
    if (state === 'working' || state === 'queued') return
    this.set(id, { state: 'queued' })
    void this.next()
  }

  /** Work that waited or stopped at a limit starts again, after a plan was bought or switched on. */
  retry(): void {
    for (const [id, j] of [...this.jobs]) if (j.state === 'waiting' || j.state === 'stopped') this.add(id)
  }

  /** Starts the next queued meeting. Also called when a recording ends. */
  async next(): Promise<void> {
    if (this.running || this.busy()) return
    const id = [...this.jobs].find(([, j]) => j.state === 'queued')?.[0]
    if (!id) return
    this.running = true
    this.set(id, { state: 'working' })
    try {
      const finished = await this.work(id)
      if (this.active(id)) this.set(id, finished ? null : { state: 'queued' })
    } catch (e) {
      if (this.active(id)) this.pause(id, e as Error)
    }
    this.running = false
    void this.next()
  }

  private pause(id: string, e: Error): void {
    const seconds = e instanceof AiError ? e.retryAfter : null
    if (seconds === null) return this.fail(id, e.message)
    const ms = Math.max(60, seconds + 5) * 1000
    this.set(id, { state: 'waiting', until: Date.now() + ms })
    this.timers.set(id, setTimeout(() => this.add(id), ms))
  }
}
