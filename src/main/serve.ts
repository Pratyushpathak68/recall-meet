import { Readable } from 'node:stream'
import { fileSize, readFile } from './audio'
import type { Safe } from './safe'

const STEP = 256 * 1024

/** Opened again for each part, so a file that is being replaced or deleted is never held. */
async function* parts(path: string, safe: Safe, from: number, to: number): AsyncGenerator<Buffer> {
  for (let at = from; at <= to; at += STEP) yield readFile(path, safe, at, Math.min(STEP, to - at + 1))
}

/** Serves a recording with Range support, which the player needs for seeking. */
export function serveAudio(path: string, range: string | null, safe: Safe): Response {
  let size: number
  try {
    size = fileSize(path, safe)
  } catch {
    return new Response(null, { status: 404 })
  }
  const m = /^bytes=(\d+)-(\d*)$/.exec(range ?? '')
  const from = m ? Number(m[1]) : 0
  const to = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (from > to) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  return new Response(Readable.toWeb(Readable.from(parts(path, safe, from, to), { objectMode: false })) as unknown as ReadableStream, {
    status: m ? 206 : 200,
    headers: {
      'Content-Type': path.endsWith('.webm') ? 'audio/webm' : 'audio/wav',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(to - from + 1),
      ...(m ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {})
    }
  })
}
