import type { Segment, Source } from './types'

/** Who spoke: 'you', 'them' (everyone else together), or 'S1', 'S2'... after the voices were separated. */
export interface Named {
  segments: Segment[]
  speakers?: Record<string, string>
}

export const speakerKey = (s: Segment): string => s.speaker ?? s.source

/** The name shown for a line. null: one mixed sound where nobody was named. */
export function nameOf(m: Named, key: string, known = m.segments.some((s) => s.source === 'you' || s.speaker)): string | null {
  if (key === 'you') return 'You'
  return m.speakers?.[key] ?? (key === 'them' ? (known ? 'Others' : null) : `Speaker ${key.slice(1)}`)
}

/** Works out names once, for going through many lines. */
export function namer(m: Named): (s: { source: Source; start: number; speaker?: string }) => string | null {
  const known = m.segments.some((s) => s.source === 'you' || s.speaker)
  const own = new Map(m.segments.map((s) => [`${s.source}${s.start}`, s.speaker]))
  return (s) => nameOf(m, own.get(`${s.source}${s.start}`) ?? s.source, known)
}

/** All speakers in the order they first spoke, with their seconds. */
export function speakers(m: Named): { key: string; name: string | null; seconds: number }[] {
  const all = new Map<string, number>()
  for (const s of m.segments) all.set(speakerKey(s), (all.get(speakerKey(s)) ?? 0) + s.end - s.start)
  return [...all].map(([key, seconds]) => ({ key, name: nameOf(m, key), seconds }))
}

const SAID = [
  /\b(?:this is|my name is)\s+(\p{Lu}\p{L}+)/u,
  /\b(?:I am|I'm)\s+(\p{Lu}\p{L}+)\s+(?:from|speaking|here)\b/u,
  /\b(?:mera naam|main|mai)\s+(\p{L}+)\s+(?:hai\b|bol r[ah]+[ai]\b)/iu,
  /(?:मेरा नाम|मैं)\s+([\p{L}\p{M}]+)\s+(?:है|बोल रह)/u
]

const HINDI: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', क: 'k', ख: 'kh', ग: 'g', घ: 'gh', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h', 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ृ': 'ri', 'ं': 'n', 'ँ': 'n', '्': '', '़': ''
}

/** रोहन becomes Rohan. Good enough for a suggestion; the user can type it differently. */
function roman(name: string): string {
  const all = [...name.normalize('NFD')]
  return all.map((c, i) => {
    const next = all[i + 1]
    // A consonant carries an "a" unless a vowel sign, a joiner or the end follows.
    return (HINDI[c] ?? c) + (/[क-ह]/.test(c) && next && !/[ा-ौ़्]/.test(next) ? 'a' : '')
  }).join('')
}

/** A name someone gave for themselves. Only a suggestion: the user decides. */
export function saidName(m: Named, key: string): string | null {
  for (const s of m.segments) if (speakerKey(s) === key) for (const r of SAID) {
    const found = r.exec(s.text)?.[1]
    const name = found && roman(found)
    // "main theek hai" is not a name; "main Rahul bol raha hoon" is.
    if (name && !(r === SAID[2] && /^mai/i.test(r.exec(s.text)![0]) && !/bol/i.test(r.exec(s.text)![0]))) return name[0].toUpperCase() + name.slice(1)
  }
  return null
}
