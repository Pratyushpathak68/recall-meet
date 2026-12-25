import type { Language, Segment, Source } from '../shared/types'
import { wavHeader } from './audio'

const BASE = 'https://api.groq.com/openai/v1'
// Same free limits as the turbo model, and better with Hinglish (compared 2026-12-25).
const SPEECH_MODEL = 'whisper-large-v3'
const CHAT_MODEL = 'openai/gpt-oss-120b'

export class AiError extends Error {
  /** retryAfter: seconds until it may work again, or null when waiting does not help. */
  constructor(message: string, readonly retryAfter: number | null = null) {
    super(message)
  }
}

export interface Heard {
  segments: Segment[]
  language: string | null
}

export class Groq {
  requestsLeft: number | null = null

  constructor(
    private key: () => string | null,
    private language: () => Language = () => 'auto',
    private sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    private base = BASE
  ) {}

  private async call(path: string, init: () => RequestInit, maxWait: number, key = this.key()): Promise<Response> {
    if (!key) throw new AiError('Log in under Settings first, or add your own Groq key there.')
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await fetch(this.base + path, {
          ...init(),
          headers: { ...(init().headers as Record<string, string>), Authorization: `Bearer ${key}` },
          // Generous, because sound can take a while to go up on a slow connection.
          signal: AbortSignal.timeout(180_000)
        })
      } catch {
        if (attempt < 2) {
          await this.sleep(2000 * (attempt + 1))
          continue
        }
        throw new AiError('Could not reach Groq. Check your internet connection.', 60)
      }
      if (res.ok) return res
      const wait = Number(res.headers.get('retry-after') ?? 5)
      if ((res.status === 429 || res.status >= 500) && attempt < 4 && wait <= maxWait) {
        await this.sleep(wait * 1000 + 500)
        continue
      }
      if (res.status === 401) throw new AiError('Groq did not accept this key. Check it in Settings.')
      if (res.status === 429) throw new AiError('Free limit reached for now. Try again in some time.', wait)
      if (res.status === 413) throw new AiError('This was too long for the free plan.')
      throw new AiError(`Groq returned an error (${res.status}).`, res.status >= 500 ? 120 : null)
    }
  }

  async checkKey(key: string): Promise<void> {
    await this.call('/models', () => ({ method: 'GET' }), 0, key)
  }

  async transcribe(pcm: Buffer, offset: number, source: Source): Promise<Heard> {
    const language = this.language()
    const res = await this.call(
      '/audio/transcriptions',
      () => {
        const form = new FormData()
        form.append('file', new Blob([new Uint8Array(wavHeader(pcm.length)), new Uint8Array(pcm)], { type: 'audio/wav' }), 'audio.wav')
        form.append('model', SPEECH_MODEL)
        form.append('response_format', 'verbose_json')
        form.append('temperature', '0')
        if (language !== 'auto') form.append('language', language)
        return { method: 'POST', body: form }
      },
      60
    )
    const left = res.headers.get('x-ratelimit-remaining-requests')
    if (left !== null) this.requestsLeft = Number(left)
    const data = (await res.json()) as { language?: unknown }
    return { segments: toSegments(data, offset, source), language: typeof data.language === 'string' ? data.language.toLowerCase() : null }
  }

  async chat(system: string, user: string, opts: { json?: boolean; maxTokens?: number; effort?: 'low' | 'medium'; temperature?: number } = {}): Promise<string> {
    const res = await this.call(
      '/chat/completions',
      () => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: CHAT_MODEL,
          reasoning_effort: opts.effort ?? 'low',
          temperature: opts.temperature ?? 0.2,
          max_completion_tokens: opts.maxTokens ?? 1500,
          ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
          ]
        })
      }),
      70
    )
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
    const text = data.choices?.[0]?.message?.content?.trim()
    if (!text) throw new AiError('The AI sent an empty reply. Please try again.')
    return text
  }
}

interface RawSegment {
  start: number
  end: number
  text: string
  no_speech_prob?: number
  avg_logprob?: number
  compression_ratio?: number
}

export function toSegments(data: unknown, offset: number, source: Source): Segment[] {
  const raw = (data as { segments?: RawSegment[] }).segments ?? []
  return raw
    .filter((s) => !((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.7) && (s.compression_ratio ?? 0) < 2.6)
    .map((s) => ({ source, start: offset + s.start, end: offset + s.end, text: s.text.trim() }))
    .filter((s) => s.text)
}
