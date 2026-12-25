import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs'
import type { Pending, Range } from '../shared/types'
import type { Safe, SoundWriter } from './safe'

export const RATE = 16_000
export const HEADER = 44

export function wavHeader(dataBytes: number): Buffer {
  const b = Buffer.alloc(HEADER)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + dataBytes, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(RATE, 24)
  b.writeUInt32LE(RATE * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(dataBytes, 40)
  return b
}

export function toPcm(f: Float32Array): Buffer {
  const b = Buffer.alloc(f.length * 2)
  for (let i = 0; i < f.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, f[i])) * 32767), i * 2)
  return b
}

export function toFloat(pcm: Buffer): Float32Array {
  const f = new Float32Array(pcm.length >> 1)
  for (let i = 0; i < f.length; i++) f[i] = pcm.readInt16LE(i * 2) / 32767
  return f
}

export function mix(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(Math.max(a.length, b.length))
  for (let i = 0; i < out.length; i++) out[i] = (a[i] ?? 0) + (b[i] ?? 0)
  return out
}

/** Writes straight to disk, encrypted, so a crash loses a second and not the meeting. */
export class WavWriter {
  private out: SoundWriter

  constructor(path: string, safe: Safe) {
    this.out = safe.writer(path)
  }

  get seconds(): number {
    return this.out.bytes / 2 / RATE
  }

  write(pcm: Buffer): void {
    this.out.write(pcm)
  }

  close(): void {
    this.out.close()
  }
}

export function wavSeconds(path: string, safe: Safe): number {
  return Math.max(0, safe.soundSize(path) ?? statSync(path).size - HEADER) / 2 / RATE
}

export function readWavRange(path: string, r: Range, safe: Safe): Buffer {
  const from = Math.floor(r.start * RATE) * 2
  const size = Math.ceil((r.end - r.start) * RATE) * 2
  return safe.soundSize(path) === null ? readPlain(path, HEADER + from, size) : safe.readSound(path, from, size)
}

function readPlain(path: string, from: number, length: number): Buffer {
  const fd = openSync(path, 'r')
  try {
    const b = Buffer.alloc(Math.max(0, Math.min(fstatSync(fd).size - from, length)))
    readSync(fd, b, 0, b.length, from)
    return b
  } finally {
    closeSync(fd)
  }
}

/** The bytes of a whole WAV or WebM file, as a player or a speech service expects them. */
export function fileSize(path: string, safe: Safe): number {
  const sealed = safe.soundSize(path)
  return sealed === null ? statSync(path).size : sealed + (path.endsWith('.wav') ? HEADER : 0)
}

export function readFile(path: string, safe: Safe, from = 0, length = Infinity): Buffer {
  const sealed = safe.soundSize(path)
  if (sealed === null) return readPlain(path, from, length)
  if (!path.endsWith('.wav')) return safe.readSound(path, from, length)
  const head = wavHeader(sealed).subarray(from, from + length)
  const rest = length - head.length
  return rest > 0 ? Buffer.concat([head, safe.readSound(path, Math.max(0, from - HEADER), rest)]) : head
}

export interface Chunk extends Range {
  samples: Float32Array
}

const LOUD = 0.006

/**
 * Cuts audio at pauses. Silence is never sent, because the free plan allows a
 * limited number of requests and Whisper invents text when it hears nothing.
 */
export class Chunker {
  private frames: Float32Array[] = []
  private length = 0
  private start = 0
  private loud = 0
  private quiet = 0

  /** A pause this long always ends a piece. */
  constructor(private pause = 4) {}

  feed(frame: Float32Array, target: number): Chunk | null {
    let sum = 0
    for (const v of frame) sum += v * v
    const isLoud = Math.sqrt(sum / (frame.length || 1)) > LOUD
    this.frames.push(frame)
    this.length += frame.length
    if (isLoud) {
      this.loud += frame.length
      this.quiet = 0
    } else this.quiet += frame.length

    if (!this.loud) {
      // Keep half a second before speech so the first word is not clipped.
      while (this.frames.length > 1 && this.length - this.frames[0].length >= RATE / 2) this.dropFirst()
      return null
    }
    const sec = this.length / RATE
    const quiet = this.quiet / RATE
    if ((sec >= target && quiet >= 0.4) || sec >= target * 1.5 || (sec >= 10 && quiet >= this.pause)) return this.flush()
    return null
  }

  flush(): Chunk | null {
    const start = this.start / RATE
    const total = this.length
    const speech = this.loud
    const samples = new Float32Array(total)
    let at = 0
    for (const f of this.frames) {
      samples.set(f, at)
      at += f.length
    }
    this.start += total
    this.frames = []
    this.length = this.loud = this.quiet = 0
    return speech >= RATE * 0.3 ? { start, end: start + total / RATE, samples } : null
  }

  private dropFirst(): void {
    const f = this.frames.shift()!
    this.length -= f.length
    this.start += f.length
  }
}

/** Sends often while quota is plentiful, then stretches chunks to last the day. */
export function chunkTarget(requestsLeft: number | null): number {
  if (requestsLeft === null || requestsLeft > 60) return 20
  return requestsLeft > 30 ? 45 : 90
}

/** Joins parts that touch, separately for each source. */
export function mergeRanges(ranges: Pending[]): Pending[] {
  const out: Pending[] = []
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = out.findLast((o) => o.source === r.source)
    if (last && r.start <= last.end + 0.001) last.end = Math.max(last.end, r.end)
    else out.push({ ...r })
  }
  return out
}
