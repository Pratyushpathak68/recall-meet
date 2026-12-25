export type Service = 'Google Meet' | 'Microsoft Teams' | 'Zoom'
export interface MeetingLink { url: string; service: Service }

const RULES: [Service, RegExp, RegExp][] = [
  ['Google Meet', /^meet\.google\.com$/, /^\/([a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[\w-]+)\/?$/i],
  ['Microsoft Teams', /^teams\.(microsoft|live)\.com$/, /^\/(l\/meetup-join\/.+|meet\/.+)/i],
  ['Zoom', /^([\w-]+\.)*zoom\.(us|com)$/, /^\/(j|w|s|my)\/[\w.-]+/i]
]

/** The first Meet, Teams or Zoom link in a text, for example an invitation. Nothing else is accepted. */
export function meetingLink(text: string): MeetingLink | null {
  for (const [found] of text.slice(0, 50_000).matchAll(/(?:https?:\/\/)?(?:[\w-]+\.)+(?:com|us)\/[^\s<>"'\\]+/gi)) {
    let u: URL
    try {
      u = new URL(/^https?:/i.test(found) ? found : `https://${found}`)
    } catch {
      continue
    }
    if (u.username || u.port) continue
    u.protocol = 'https:'
    const hit = RULES.find(([, host, path]) => host.test(u.hostname) && path.test(u.pathname))
    if (hit) return { service: hit[0], url: hit[0] === 'Google Meet' ? u.origin + u.pathname.replace(/\/$/, '').toLowerCase() : u.href.replace(/[).,;]+$/, '') }
  }
  return null
}

/** The user may choose the name, but nobody may take the bot for a person. */
export function botName(name: string): string {
  const clean = name.replace(/[^\p{L}\p{M}\p{N} .'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return /\bnotetaker\b/i.test(clean) ? clean : `${clean.slice(0, 48)} Notetaker`.trim()
}
export const defaultBotName = (user: string): string => botName(`${user} ka Notetaker`)

/** What the phone shows about one bot. */
export interface BotView {
  id: string
  service: Service
  title: string
  name: string
  /** When it goes, or went, to the meeting. */
  at: number
  state: 'planned' | 'joining' | 'recording' | 'saving' | 'ready' | 'refused' | 'failed' | 'laptop' | 'cancelled'
  /** Why there is no recording. */
  why: string | null
}
export interface CalendarEvent extends MeetingLink { title: string; start: number; end: number }
