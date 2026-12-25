import { Buffer } from 'buffer/'
import { disk } from '../disk'

/** The few parts of node:fs that the shared code uses, on the phone's disk. */
export const existsSync = (p: string): boolean => disk.has(p)
export const mkdirSync = (p: string, _o?: unknown): void => disk.addFolder(p)
export const readdirSync = (p: string): string[] => disk.names(p)
export const renameSync = (a: string, b: string): void => disk.rename(a, b)
export const rmSync = (p: string, _o?: unknown): void => disk.remove(p)
export const appendFileSync = (p: string, text: string): void => disk.write(p, disk.size(p) ?? 0, new TextEncoder().encode(text))

export function writeFileSync(p: string, data: string | Uint8Array): void {
  disk.create(p)
  disk.write(p, 0, typeof data === 'string' ? new TextEncoder().encode(data) : data)
}

const missing = (p: string): Error => Object.assign(new Error(`No such file: ${p}`), { code: 'ENOENT' })

export function readFileSync(p: string, encoding?: string): Buffer | string {
  const size = disk.size(p)
  if (size === null) throw missing(p)
  const b = Buffer.from(disk.read(p, 0, size))
  return encoding ? b.toString('utf8') : b
}

export function statSync(p: string, o?: { throwIfNoEntry?: boolean }): { size: number } | undefined {
  const size = disk.size(p)
  if (size !== null) return { size }
  if (o?.throwIfNoEntry === false) return undefined
  throw missing(p)
}

const open = new Map<number, string>()
let last = 0
export function openSync(p: string, mode: string): number {
  if (mode === 'w') disk.create(p)
  else if (disk.size(p) === null) throw missing(p)
  open.set(++last, p)
  return last
}
export const closeSync = (fd: number): void => void open.delete(fd)
/** The disk writes by itself every moment, and at once when the app goes to the background. */
export const fsyncSync = (_fd: number): void => {}
export const fstatSync = (fd: number): { size: number } => ({ size: disk.size(open.get(fd)!) ?? 0 })

export function readSync(fd: number, into: Uint8Array, offset: number, length: number, at: number): number {
  const p = open.get(fd)!
  const n = Math.max(0, Math.min(length, (disk.size(p) ?? 0) - at))
  if (n) into.set(disk.read(p, at, n), offset)
  return n
}
export function writeSync(fd: number, data: Uint8Array, offset = 0, length = data.length - offset, at?: number): number {
  const p = open.get(fd)!
  disk.write(p, at ?? disk.size(p) ?? 0, data.subarray(offset, offset + length))
  return length
}
