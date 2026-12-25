import { randomUUID } from 'node:crypto'
import { MAX_PROMPTS } from '../shared/buttons'
import type { Prompt } from '../shared/types'
import type { Safe } from './safe'

/** The newest version of each prompt wins. Deleted ones stay as a mark, so they do not come back. */
export function mergePrompts(a: Prompt[], b: Prompt[]): Prompt[] {
  const all = new Map<string, Prompt>()
  for (const p of [...a, ...b]) if (p.updatedAt >= (all.get(p.id)?.updatedAt ?? 0)) all.set(p.id, p)
  return [...all.values()].sort((x, y) => x.order - y.order || x.id.localeCompare(y.id))
}

/** The user's own saved prompts, one list per account on this laptop. */
export class Prompts {
  private lists: Record<string, Prompt[]> = {}

  constructor(private path: string, private owner: () => string | null, private changed: () => void, private safe: Safe) {
    try {
      this.lists = safe.readText(path) as Record<string, Prompt[]>
      safe.lockText(path)
    } catch {
      // First use.
    }
  }

  /** With deleted ones, for saving online. */
  all(): Prompt[] {
    return this.lists[this.owner() ?? ''] ?? []
  }

  list(): Prompt[] {
    return this.all().filter((p) => !p.deleted)
  }

  replace(list: Prompt[]): void {
    this.lists[this.owner() ?? ''] = list
    this.safe.saveText(this.path, this.lists)
  }

  /** Prompts made before the login move into the account. */
  adopt(): void {
    const loose = this.lists['']
    if (!this.owner() || !loose?.length) return
    delete this.lists['']
    this.replace(mergePrompts(this.all(), loose))
  }

  save(v: unknown): Prompt {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const name = String(o.name ?? '').trim().slice(0, 40)
    const text = String(o.text ?? '').trim().slice(0, 1000)
    if (!name || !text) throw new Error('Type a name and what to ask.')
    const old = this.list().find((p) => p.id === o.id)
    if (!old && this.list().length >= MAX_PROMPTS) throw new Error(`You can save up to ${MAX_PROMPTS} prompts. Delete one first.`)
    const p: Prompt = { id: old?.id ?? randomUUID(), name, text, order: old?.order ?? Math.max(0, ...this.all().map((x) => x.order)) + 1, updatedAt: Date.now() }
    this.replace(mergePrompts(this.all(), [p]))
    this.changed()
    return p
  }

  remove(id: string): void {
    const p = this.list().find((x) => x.id === id)
    if (!p) return
    this.replace(mergePrompts(this.all(), [{ id, name: '', text: '', order: p.order, updatedAt: Date.now(), deleted: true }]))
    this.changed()
  }

  move(id: string, by: number): void {
    const list = this.list()
    const i = list.findIndex((p) => p.id === id)
    const other = list[i + by]
    if (i < 0 || !other) return
    const now = Date.now()
    this.replace(mergePrompts(this.all(), [{ ...list[i], order: other.order, updatedAt: now }, { ...other, order: list[i].order, updatedAt: now }]))
    this.changed()
  }
}
