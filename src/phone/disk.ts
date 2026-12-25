/** Files are saved in parts, so a long recording is never written again as a whole. */
export const PART = 256 * 1024
const HEAD = 8
/** Sound is only in memory while it is used: an hour is 115 MB. */
const isSound = (p: string): boolean => /\.(wav|webm)(\.tmp)?$/.test(p)

export interface FileInfo { path: string; id: number; size: number; head: Uint8Array }
export interface Change { put: FileInfo[]; gone: string[]; parts: { id: number; n: number; data: Uint8Array }[]; goneIds: number[] }
/** Where files stay when the app is closed. */
export interface Box {
  files(): Promise<FileInfo[]>
  parts(id: number, from: number, to: number): Promise<Map<number, Uint8Array>>
  /** All of it or nothing. */
  save(c: Change): Promise<void>
}

interface File { id: number; size: number; head: Uint8Array; parts: Map<number, Uint8Array>; dirty: Set<number> }

/**
 * Files for the shared code, which reads and writes without waiting. Everything happens in memory first and is
 * saved a moment later, always complete changes together.
 */
export class Disk {
  private box: Box | null = null
  private all = new Map<string, File>()
  private folders = new Set<string>()
  private changed = new Set<string>()
  private goneIds = new Set<number>()
  private lastId = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private saving: Promise<void> = Promise.resolve()
  private bringing: Promise<void> = Promise.resolve()
  /** Saving failed, for example because the phone is full. */
  failed: (e: Error) => void = () => {}

  async open(box: Box): Promise<void> {
    this.box = box
    this.all.clear()
    for (const f of await box.files()) {
      this.lastId = Math.max(this.lastId, f.id)
      const parts = isSound(f.path) ? new Map<number, Uint8Array>() : await box.parts(f.id, 0, Math.ceil(f.size / PART))
      this.all.set(f.path, { id: f.id, size: f.size, head: f.head, parts, dirty: new Set() })
    }
  }

  has(path: string): boolean {
    if (this.all.has(path) || this.folders.has(path)) return true
    for (const p of this.all.keys()) if (p.startsWith(path + '/')) return true
    return false
  }
  size(path: string): number | null {
    return this.all.get(path)?.size ?? null
  }
  addFolder(path: string): void {
    this.folders.add(path)
  }
  names(folder: string): string[] {
    const out = new Set<string>()
    for (const p of [...this.all.keys(), ...this.folders]) if (p.startsWith(folder + '/')) out.add(p.slice(folder.length + 1).split('/')[0])
    return [...out]
  }

  create(path: string): void {
    const old = this.all.get(path)
    if (old) this.goneIds.add(old.id)
    this.all.set(path, { id: ++this.lastId, size: 0, head: new Uint8Array(HEAD), parts: new Map(), dirty: new Set() })
    this.touch(path)
  }

  remove(path: string): void {
    this.folders.delete(path)
    for (const [p, f] of [...this.all]) {
      if (p !== path && !p.startsWith(path + '/')) continue
      this.goneIds.add(f.id)
      this.all.delete(p)
      this.touch(p)
    }
  }

  rename(from: string, to: string): void {
    const f = this.all.get(from)
    if (!f) throw new Error('No such file: ' + from)
    const old = this.all.get(to)
    if (old) this.goneIds.add(old.id)
    this.all.delete(from)
    this.all.set(to, f)
    this.touch(from)
    this.touch(to)
  }

  write(path: string, at: number, data: Uint8Array): void {
    if (!this.all.has(path)) this.create(path)
    const f = this.all.get(path)!
    if (at > f.size) throw new Error('A gap in a file')
    for (let done = 0; done < data.length; ) {
      const n = Math.floor((at + done) / PART)
      const from = (at + done) % PART
      const count = Math.min(PART - from, data.length - done)
      let part = f.parts.get(n)
      if (!part) {
        if (n * PART < f.size) throw new Error('This part of the file is not in memory')
        f.parts.set(n, (part = new Uint8Array(PART)))
      } else if (part.length < PART) {
        const whole = new Uint8Array(PART)
        whole.set(part)
        f.parts.set(n, (part = whole))
      }
      part.set(data.subarray(done, done + count), from)
      f.dirty.add(n)
      done += count
    }
    for (let i = at; i < HEAD && i - at < data.length; i++) f.head[i] = data[i - at]
    f.size = Math.max(f.size, at + data.length)
    this.touch(path)
  }

  read(path: string, at: number, length: number): Uint8Array {
    const f = this.all.get(path)!
    const end = Math.min(f.size, at + length)
    if (end <= HEAD) return f.head.slice(at, end)
    const out = new Uint8Array(Math.max(0, end - at))
    for (let p = at; p < end; ) {
      const n = Math.floor(p / PART)
      const part = f.parts.get(n)
      if (!part) throw new Error('This part of the file is not in memory')
      const count = Math.min(PART - (p % PART), end - p)
      out.set(part.subarray(p % PART, (p % PART) + count), p - at)
      p += count
    }
    return out
  }

  /** Brings a piece of a sound file into memory and lets go of what was brought before. Read it right after waiting. */
  bring(path: string, from = 0, to = Infinity): Promise<void> {
    const work = async (): Promise<void> => {
      const f = this.all.get(path)
      if (!f) return
      const a = Math.floor(from / PART)
      const b = Math.ceil(Math.min(to, f.size) / PART)
      let missing = false
      for (let n = a; n < b; n++) if (!f.parts.has(n)) missing = true
      const got = missing ? await this.box!.parts(f.id, a, b) : new Map<number, Uint8Array>()
      this.letGo((x, n) => x === f && n >= a && n < b)
      for (const [n, data] of got) if (!f.parts.has(n)) f.parts.set(n, data)
    }
    const done = this.bringing.then(work)
    this.bringing = done.catch(() => {})
    return done
  }

  /** Only what is saved already, and never the part that is still being filled. */
  private letGo(keep: (f: File, n: number) => boolean = () => false): void {
    for (const [p, f] of this.all) if (isSound(p)) for (const n of f.parts.keys()) if (!keep(f, n) && !f.dirty.has(n) && (n + 1) * PART <= f.size) f.parts.delete(n)
  }

  private touch(path: string): void {
    this.changed.add(path)
    this.timer ??= setTimeout(() => void this.flush(), 700)
  }

  /** Saves everything that changed. */
  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    this.saving = this.saving.then(async () => {
      if (!this.box || (!this.changed.size && !this.goneIds.size)) return
      const c: Change = { put: [], gone: [], parts: [], goneIds: [...this.goneIds] }
      const names = [...this.changed]
      const sent: [File, number][] = []
      for (const path of names) {
        const f = this.all.get(path)
        if (!f) {
          c.gone.push(path)
          continue
        }
        c.put.push({ path, id: f.id, size: f.size, head: f.head.slice() })
        for (const n of f.dirty) {
          c.parts.push({ id: f.id, n, data: f.parts.get(n)!.slice(0, Math.min(PART, f.size - n * PART)) })
          sent.push([f, n])
        }
        f.dirty.clear()
      }
      this.changed.clear()
      this.goneIds.clear()
      try {
        await this.box.save(c)
        this.letGo()
      } catch (e) {
        // Kept in memory and tried again with the next change.
        for (const n of names) this.changed.add(n)
        for (const id of c.goneIds) this.goneIds.add(id)
        for (const [f, n] of sent) f.dirty.add(n)
        this.failed(e as Error)
      }
    })
    return this.saving
  }
}

export const disk = new Disk()

const wait = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error ?? new Error('The phone could not read its storage')) })

/** The app's own database on the phone. */
export class PhoneBox implements Box {
  private constructor(private db: IDBDatabase) {}

  static async open(name: string): Promise<PhoneBox> {
    const r = indexedDB.open(name, 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('files', { keyPath: 'path' })
      r.result.createObjectStore('parts')
      r.result.createObjectStore('small')
    }
    return new PhoneBox(await wait(r))
  }

  files(): Promise<FileInfo[]> {
    return wait(this.db.transaction('files').objectStore('files').getAll() as IDBRequest<FileInfo[]>)
  }
  async parts(id: number, from: number, to: number): Promise<Map<number, Uint8Array>> {
    if (to <= from) return new Map()
    const s = this.db.transaction('parts').objectStore('parts')
    const range = IDBKeyRange.bound([id, from], [id, to - 1])
    const [keys, data] = await Promise.all([wait(s.getAllKeys(range)), wait(s.getAll(range) as IDBRequest<Uint8Array[]>)])
    return new Map(keys.map((k, i) => [(k as number[])[1], data[i]]))
  }
  save(c: Change): Promise<void> {
    // strict: only done when it is really on the disk.
    const t = this.db.transaction(['files', 'parts'], 'readwrite', { durability: 'strict' })
    const files = t.objectStore('files')
    const parts = t.objectStore('parts')
    for (const p of c.gone) files.delete(p)
    for (const f of c.put) files.put(f)
    for (const id of c.goneIds) parts.delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]))
    for (const p of c.parts) parts.put(p.data, [p.id, p.n])
    return new Promise((ok, fail) => {
      t.oncomplete = () => ok()
      t.onabort = t.onerror = () => fail(t.error ?? new Error('The phone could not save'))
    })
  }
  small<T>(name: string): Promise<T | undefined> {
    return wait(this.db.transaction('small').objectStore('small').get(name) as IDBRequest<T | undefined>)
  }
  async setSmall(name: string, value: unknown): Promise<void> {
    await wait(this.db.transaction('small', 'readwrite').objectStore('small').put(value, name))
  }
}
