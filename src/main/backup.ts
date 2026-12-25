import { randomBytes, scrypt } from 'node:crypto'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { open, rename, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { MeetingDetail, Prompt } from '../shared/types'
import { fileSize, HEADER, readFile } from './audio'
import { mergePrompts, type Prompts } from './prompts'
import { seal, unseal, type SoundWriter } from './safe'
import type { Store } from './store'

const MARK = Buffer.from('RMB1')
const PIECE = 1_000_000
export const MIN_PASSWORD = 10

type Entry =
  | { type: 'prompts'; list: Prompt[] }
  | { type: 'meeting'; meeting: MeetingDetail }
  | { type: 'sound'; kind: 'wav' | 'webm' }
  /** Always the last one, so a file that was cut off is noticed. */
  | { type: 'end'; meetings: number }

const keyFrom = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((ok, fail) => scrypt(password.normalize('NFKC'), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 }, (e, k) => (e ? fail(e) : ok(k))))

/**
 * One file with the user's meetings, locked with their own password, so it also opens on another laptop.
 * It is a row of encrypted pieces: 1 + JSON, or 2 + sound. Keys and the login are never in it.
 */
export async function saveBackup(path: string, password: string, store: Store, prompts: Prompts, withSound: boolean): Promise<number> {
  if (password.length < MIN_PASSWORD) throw new Error(`Use a password with at least ${MIN_PASSWORD} letters or numbers.`)
  const salt = randomBytes(16)
  const key = await keyFrom(password, salt)
  const file = await open(path + '.tmp', 'w')
  let n = 0
  const put = async (kind: 1 | 2, data: Buffer): Promise<void> => {
    const b = seal(key, Buffer.concat([Buffer.from([kind]), data]), String(n++))
    const size = Buffer.alloc(4)
    size.writeUInt32LE(b.length)
    await file.writeFile(Buffer.concat([size, b]))
  }
  const entry = (e: Entry): Promise<void> => put(1, Buffer.from(JSON.stringify(e)))
  try {
    await file.writeFile(Buffer.concat([MARK, salt]))
    await entry({ type: 'prompts', list: prompts.list() })
    let meetings = 0
    for (const { id } of store.list()) {
      const m = store.get(id)
      if (m?.status !== 'done') continue
      await entry({ type: 'meeting', meeting: m })
      meetings++
      const kind = withSound ? store.soundFile(id) : null
      if (!kind) continue
      const sound = kind === 'webm' ? store.smallPath(id) : store.audioPath(id)
      await entry({ type: 'sound', kind })
      for (let at = kind === 'wav' ? HEADER : 0; at < fileSize(sound, store.safe); at += PIECE) await put(2, readFile(sound, store.safe, at, PIECE))
    }
    await entry({ type: 'end', meetings })
    await file.sync()
    await file.close()
    await rename(path + '.tmp', path)
    return meetings
  } catch (e) {
    await file.close().catch(() => {})
    await rm(path + '.tmp', { force: true })
    throw e
  }
}

async function* pieces(file: FileHandle, password: string): AsyncGenerator<Buffer> {
  const take = async (n: number): Promise<Buffer> => {
    const b = Buffer.alloc(n)
    let at = 0
    for (let got = 1; at < n && got; at += got) got = (await file.read(b, at, n - at)).bytesRead
    return b.subarray(0, at)
  }
  const head = await take(20)
  if (!head.subarray(0, 4).equals(MARK)) throw new Error('This is not a RecallMeet backup.')
  const key = await keyFrom(password, head.subarray(4))
  for (let n = 0; ; n++) {
    const size = await take(4)
    if (size.length < 4) return
    const length = size.readUInt32LE()
    if (length > 300_000_000) throw new Error('This backup is damaged. Nothing was changed.')
    try {
      yield unseal(key, await take(length), String(n))
    } catch {
      throw new Error(n ? 'This backup is damaged. Nothing was changed.' : 'The password is wrong.')
    }
  }
}

/** Adds what is missing here. Meetings that are already here are not touched. */
export async function restoreBackup(path: string, password: string, store: Store, prompts: Prompts, temp: string): Promise<{ added: number; already: number }> {
  rmSync(temp, { recursive: true, force: true })
  const file = await open(path, 'r')
  const ready: string[] = []
  let list: Prompt[] = []
  let already = 0
  let whole = false
  let skip = false
  let sound: SoundWriter | null = null
  const owner = store.owner
  try {
    for await (const p of pieces(file, password)) {
      if (p[0] === 2) {
        if (!skip) sound?.write(p.subarray(1))
        continue
      }
      const e = JSON.parse(p.subarray(1).toString('utf8')) as Entry
      sound?.close()
      sound = null
      if (e.type === 'prompts') list = e.list
      else if (e.type === 'end') whole = true
      else if (e.type === 'meeting') {
        const { ownerId: _o, ...m } = e.meeting
        // Checks the id too.
        skip = store.exists(m.id)
        if (skip) {
          already++
          continue
        }
        mkdirSync(join(temp, m.id), { recursive: true })
        store.safe.saveText(join(temp, m.id, 'meeting.json'), owner ? { ...m, ownerId: owner } : m)
        ready.push(m.id)
      } else if (!skip && ready.length) sound = store.safe.writer(join(temp, ready.at(-1)!, e.kind === 'webm' ? 'audio.webm' : 'audio.wav'))
    }
    if (!whole) throw new Error('This backup is not complete. Nothing was changed.')
    if (store.owner !== owner) throw new Error('The account changed. Please try again.')
    let added = 0
    for (const id of ready) {
      if (store.exists(id)) continue
      renameSync(join(temp, id), store.folder(id))
      added++
    }
    prompts.replace(mergePrompts(list, prompts.all()))
    return { added, already }
  } finally {
    sound?.close()
    await file.close()
    rmSync(temp, { recursive: true, force: true })
  }
}
