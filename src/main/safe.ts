import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { basename, dirname } from 'node:path'

/** Sound is locked in pieces of one second, so the player can jump, and a crash loses a second at most. */
const BLOCK = 32_000
const EXTRA = 28
const SOUND = Buffer.from('RMS1')
const TEXT = Buffer.from('RMT1')

/** Ties a file to its meeting: a file moved to another place cannot be opened. */
const place = (path: string): string => `${basename(dirname(path))}/${basename(path).replace(/\.tmp$/, '')}`

export function seal(key: Buffer, data: Buffer, about: string): Buffer {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(about))
  const body = Buffer.concat([c.update(data), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body])
}

export function unseal(key: Buffer, sealed: Buffer, about: string): Buffer {
  if (sealed.length < EXTRA) throw new Error('Damaged data')
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)).setAAD(Buffer.from(about))
  d.setAuthTag(sealed.subarray(12, EXTRA))
  return Buffer.concat([d.update(sealed.subarray(EXTRA)), d.final()])
}

function starts(fd: number, mark: Buffer): boolean {
  const b = Buffer.alloc(mark.length)
  return readSync(fd, b, 0, b.length, 0) === b.length && b.equals(mark)
}

/** Everything about a meeting is encrypted on disk with one key (AES-256-GCM). Files from before are still readable. */
export class Safe {
  private key: Buffer
  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error('Bad key')
    this.key = key
  }

  /** Written next to it and then renamed, so a crash cannot leave half a file. */
  saveText(path: string, value: unknown): void {
    writeFileSync(path + '.tmp', Buffer.concat([TEXT, seal(this.key, Buffer.from(JSON.stringify(value)), place(path))]))
    renameSync(path + '.tmp', path)
  }

  readText(path: string): unknown {
    const b = readFileSync(path)
    return JSON.parse((b.subarray(0, 4).equals(TEXT) ? unseal(this.key, b.subarray(4), place(path)) : b).toString('utf8'))
  }

  /** Encrypts a text file from an older version. */
  lockText(path: string): void {
    if (!readFileSync(path).subarray(0, 4).equals(TEXT)) this.saveText(path, this.readText(path))
  }

  writer(path: string): SoundWriter {
    return new SoundWriter(path, this.key)
  }

  /** Bytes of sound inside the file, or null when the file is not encrypted. */
  soundSize(path: string): number | null {
    const fd = openSync(path, 'r')
    try {
      return starts(fd, SOUND) ? size(fd) : null
    } finally {
      closeSync(fd)
    }
  }

  readSound(path: string, from = 0, length = Infinity): Buffer {
    const fd = openSync(path, 'r')
    try {
      if (!starts(fd, SOUND)) throw new Error('Not encrypted')
      const end = Math.min(size(fd), from + length)
      const out: Buffer[] = []
      for (let n = Math.floor(from / BLOCK); n * BLOCK < end; n++) {
        const b = Buffer.alloc(EXTRA + Math.min(BLOCK, size(fd) - n * BLOCK))
        readSync(fd, b, 0, b.length, SOUND.length + n * (BLOCK + EXTRA))
        out.push(unseal(this.key, b, `${place(path)}/${n}`).subarray(Math.max(0, from - n * BLOCK), end - n * BLOCK))
      }
      return Buffer.concat(out)
    } finally {
      closeSync(fd)
    }
  }

  /**
   * Encrypts a sound file from an older version. `skip` bytes at the start are left out (the WAV header, which is made
   * again when reading). The old file goes only after the new one was read back and is the same.
   */
  lock(path: string, skip: number): boolean {
    if (this.soundSize(path) !== null) return false
    const fd = openSync(path, 'r')
    const w = this.writer(path + '.tmp')
    try {
      const b = Buffer.alloc(BLOCK * 32)
      for (let at = skip, n; (n = readSync(fd, b, 0, b.length, at)) > 0; at += n) w.write(b.subarray(0, n))
      w.close()
      for (let at = 0; at < w.bytes; at += b.length) {
        const n = readSync(fd, b, 0, b.length, skip + at)
        if (!this.readSound(path + '.tmp', at, b.length).equals(b.subarray(0, n))) throw new Error('The encrypted copy is not the same')
      }
    } catch (e) {
      w.close()
      rmSync(path + '.tmp', { force: true })
      throw e
    } finally {
      closeSync(fd)
    }
    renameSync(path + '.tmp', path)
    return true
  }
}

function size(fd: number): number {
  const all = Math.max(0, fstatSync(fd).size - SOUND.length)
  const whole = Math.floor(all / (BLOCK + EXTRA))
  return whole * BLOCK + Math.max(0, all - whole * (BLOCK + EXTRA) - EXTRA)
}

export class SoundWriter {
  /** Bytes given so far. The last second is on disk only after close(). */
  bytes = 0
  private fd: number
  private path: string
  private key: Buffer
  private rest: Buffer = Buffer.alloc(0)
  private n = 0
  private open = true

  constructor(path: string, key: Buffer) {
    this.path = path
    this.key = key
    this.fd = openSync(path, 'w')
    writeSync(this.fd, SOUND)
  }

  write(data: Buffer): void {
    this.bytes += data.length
    this.rest = Buffer.concat([this.rest, data])
    let at = 0
    for (; this.rest.length - at >= BLOCK; at += BLOCK) this.put(this.rest.subarray(at, at + BLOCK))
    this.rest = Buffer.from(this.rest.subarray(at))
  }

  private put(block: Buffer): void {
    const b = seal(this.key, block, `${place(this.path)}/${this.n}`)
    const start = SOUND.length + this.n * (BLOCK + EXTRA)
    for (let at = 0; at < b.length; ) at += writeSync(this.fd, b, at, b.length - at, start + at)
    this.n++
  }

  close(): void {
    if (!this.open) return
    this.open = false
    try {
      if (this.rest.length) this.put(this.rest)
      fsyncSync(this.fd)
    } finally {
      closeSync(this.fd)
    }
  }
}
