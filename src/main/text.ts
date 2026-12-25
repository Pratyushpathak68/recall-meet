import type { Segment } from '../shared/types'

// Whisper writes Hindi in Devanagari, but people type questions in Roman letters
// ("deadline kya thi"). Both are reduced to the same consonant skeleton so that
// "deadline" and "डेडलाइन" match without any network call.

const DEV: Record<string, string> = {
  क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'j', झ: 'j', ञ: 'n',
  ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n', त: 't', थ: 't', द: 'd', ध: 'd', न: 'n',
  प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v',
  श: 's', ष: 's', स: 's', ह: 'h', 'ं': 'n', 'ँ': 'n',
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9'
}
const VOWEL_START = /^[अआइईउऊऋएऐओऔऑaeiou]/

export function skeleton(word: string): string {
  const w = word.normalize('NFD').replace(/\u093c/g, '').toLowerCase()
  const lead = VOWEL_START.test(w) ? 'a' : ''
  let out = ''
  if (/[\u0900-\u097f]/.test(w)) {
    for (const ch of w) out += DEV[ch] ?? ''
  } else {
    out = w
      .replace(/[^a-z0-9]/g, '')
      .replace(/tion/g, 'sn')
      .replace(/ph/g, 'f')
      .replace(/ch/g, 'C')
      .replace(/sh/g, 's')
      .replace(/ck/g, 'k')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/([bdgjkt])h/g, '$1')
      .replace(/[cq]/g, 'k')
      .replace(/x/g, 'ks')
      .replace(/w/g, 'v')
      .replace(/z/g, 'j')
      .replace(/C/g, 'c')
      .replace(/[aeiou]/g, '')
  }
  return lead + out.replace(/(.)\1+/g, (m, c: string) => (/\d/.test(c) ? m : c))
}

export function tokens(text: string): string[] {
  return (text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map(skeleton).filter(Boolean)
}

export const STOP = new Set(
  tokens(
    'kya kaun kab kahan kaise kitna kitne kis kisne ka ki ke ko se me mein par pe hai hain tha thi the ho hua hui aur ya ye yeh wo woh ne bhi to toh ' +
      'what who when where how which why is are was were the a an of to in on for and or did do does said say about tell me meeting batao bola boli bole'
  )
)

/** Rough token count. Devanagari costs far more tokens per letter than English. */
export function estimateTokens(text: string): number {
  let ascii = 0
  let other = 0
  for (const ch of text) ch.charCodeAt(0) < 128 ? ascii++ : other++
  return Math.ceil(ascii / 3.5 + other / 1.5)
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export function line(s: Segment, who: string | null): string {
  return `[${clock(s.start)}] ${who ? `${who}: ` : ''}${s.text}`
}

/** Same word, or the same beginning: deploy and deployment. */
function matches(word: string, wanted: string): boolean {
  return word === wanted || (wanted.length >= 4 && word.startsWith(wanted)) || (word.length >= 4 && wanted.startsWith(word))
}

export function searchWords(text: string): string[] {
  return [...new Set(tokens(text))].filter((t) => !STOP.has(t) && t.length > 1)
}

/**
 * Picks the lines that fit a question best, from one or many meetings, within a token budget.
 * `first` lines go in before all others, `last` ones fill what is left. Returns line numbers per meeting.
 */
export function pickLines(
  meetings: Segment[][], words: string[], budget: number, first: [number, number][] = [], last: [number, number][] = []
): { lines: number[][]; complete: boolean } {
  const cost = meetings.map((m) => m.map((s) => estimateTokens(s.text) + 9))
  if (cost.flat().reduce((a, b) => a + b, 0) <= budget) return { lines: meetings.map((m) => m.map((_, i) => i)), complete: true }
  const docs = meetings.map((m) => m.map((s) => new Set(tokens(s.text))))
  const total = docs.reduce((n, d) => n + d.length, 0)
  const has = (d: Set<string>, w: string): boolean => d.has(w) || [...d].some((t) => matches(t, w))
  const weight = words.map((w) => {
    const n = docs.reduce((c, m) => c + m.filter((d) => has(d, w)).length, 0)
    return n ? Math.log(1 + total / n) : 0
  })
  const own = docs.map((m) => m.map((d) => words.reduce((s, w, i) => (weight[i] && has(d, w) ? s + weight[i] : s), 0)))
  const order: [number, number, number][] = []
  own.forEach((m, k) => m.forEach((v, i) => {
    // Neighbours score too: the answer is often in the line after the keyword.
    let score = v
    for (let n = 1; n <= 4; n++) score += ((m[i - n] ?? 0) * 0.8 + (m[i + n] ?? 0) * 0.5) / n
    if (score > 0) order.push([k, i, score])
  }))
  order.sort((a, b) => b[2] - a[2])
  const picked = meetings.map(() => new Set<number>())
  let used = 0
  for (const [k, i] of [...first, ...order, ...last]) {
    if (picked[k].has(i) || used + cost[k][i] > budget) continue
    picked[k].add(i)
    used += cost[k][i]
  }
  return { lines: picked.map((p) => [...p].sort((a, b) => a - b)), complete: false }
}

/** Without headphones the mic hears the speakers. Drops those repeated lines. */
export function dropEcho(segments: Segment[]): Segment[] {
  const them = segments.filter((s) => s.source === 'them').map((s) => ({ s, t: tokens(s.text) }))
  return segments.filter((s) => {
    if (s.source === 'them' || s.original !== undefined) return true
    const mine = tokens(s.text)
    if (mine.length < 3) return true
    const near = new Set(them.filter((o) => o.s.start < s.end + 3 && o.s.end > s.start - 3).flatMap((o) => o.t))
    return mine.filter((t) => near.has(t)).length / mine.length < 0.7
  })
}
