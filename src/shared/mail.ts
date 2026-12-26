/** me: to the user. assign: work for somebody, told at once. plan: the same list every day. */
export type MailKind = 'me' | 'assign' | 'plan'
export interface MailPerson { name: string; email: string }
/** What the user fills in. Nothing is sent before `agreed`. */
export interface MailDraft {
  kind: MailKind
  /** Not used for "me": that always goes to the user's own address. */
  to: MailPerson | null
  tasks: string[]
  note: string
  due: number | null
  /** When to send. For a plan: the first day. */
  at: number[]
  /** The last day of a plan. */
  until: number | null
  /** Meeting and task, so the reminders end when the task is done. */
  task: string | null
  agreed: boolean
}
export interface MailView {
  id: string
  kind: MailKind
  to: MailPerson
  tasks: string[]
  note: string
  due: number | null
  next: number | null
  until: number | null
  task: string | null
  sent: number
  /** stopped: the receiver does not want these emails. */
  state: 'on' | 'done' | 'stopped' | 'failed'
}
export interface MailBox {
  /** The server can send emails. */
  ready: boolean
  /** The user's own address, and if it is proved to be theirs. */
  me: MailPerson
  proved: boolean
  leftToday: number
  list: MailView[]
}

const INDIA = { timeZone: 'Asia/Kolkata' } as const
export const mailDay = (t: number): string => new Date(t).toLocaleString('en-IN', { ...INDIA, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** The words of an email. The app shows the same ones before anything is set. */
export function mailText(m: Pick<MailDraft, 'kind' | 'tasks' | 'note' | 'due'>, from: MailPerson, to: MailPerson, first: boolean): { subject: string; hello: string; intro: string; end: string } {
  const what = m.tasks.length === 1 ? m.tasks[0].slice(0, 80) : `${m.tasks.length} tasks`
  const subject = m.kind === 'plan' ? `Your plan for today: ${what}` : m.kind === 'assign' && first ? `${from.name} gave you work: ${what}` : `Reminder: ${what}`
  const intro = m.kind === 'me' ? 'You asked to be reminded of this:' : m.kind === 'plan' ? `${from.name} made this plan for your day:` : first ? `${from.name} gave you this work:` : `This is a reminder of the work ${from.name} gave you:`
  return { subject, hello: `Hello ${to.name},`, intro, end: m.kind === 'me' ? 'You set this reminder in RecallMeet. You can remove it there under Reminders.' : `Sent by RecallMeet because ${from.name} (${from.email}) asked for it. Answer this email to reach them.` }
}

const DAYS: [RegExp, number][] = [
  [/\b(sun(day)?|itwa?ar|ravi ?wa?ar)\b|रविवार|इतवार|संडे/i, 0], [/\b(mon(day)?|som ?wa?ar)\b|सोमवार|मंडे/i, 1], [/\b(tue(s|sday)?|mangal( ?wa?ar)?)\b|मंगल|ट्यूज़?डे/i, 2],
  [/\b(wed(nesday)?|budh( ?wa?ar)?)\b|बुध|वेडनेसडे/i, 3], [/\b(thu(rs|rsday)?|guru ?wa?ar|brihaspati(wa?ar)?)\b|गुरुवार|थर्सडे/i, 4], [/\b(fri(day)?|shukra( ?wa?ar)?)\b|शुक्र|फ्राइडे/i, 5], [/\b(sat(urday)?|shani( ?wa?ar)?)\b|शनि|सैटरडे/i, 6]
]
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A guess from spoken words such as "Friday tak". Only fills the field: the user checks it. null: nothing was understood. */
export function guessDue(said: string | null, meetingAt: number): number | null {
  if (!said) return null
  const s = said.toLowerCase()
  const day = (add: number): number => { const d = new Date(meetingAt); d.setDate(d.getDate() + add); return d.setHours(18, 0, 0, 0) }
  const m = /\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.exec(s) ?? (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/.exec(s)?.map((x, i, a) => (i === 1 ? a[2] : i === 2 ? a[1] : x)) as string[] | undefined)
  if (m) {
    const d = new Date(meetingAt)
    d.setHours(18, 0, 0, 0)
    d.setMonth(MONTHS.indexOf(m[2]), Number(m[1]))
    if (d.getTime() < meetingAt - 86_400_000) d.setFullYear(d.getFullYear() + 1)
    return Number(m[1]) >= 1 && d.getDate() === Number(m[1]) ? d.getTime() : null
  }
  if (/\b(day after tomorrow|parso(n)?)\b|परसों/.test(s)) return day(2)
  if (/\b(tomorrow|kal)\b|(^|\s)कल/.test(s)) return day(1)
  if (/\b(today|tonight|aaj)\b|आज/.test(s)) return day(0)
  const w = DAYS.find(([r]) => r.test(s))
  if (w) return day(((w[1] - new Date(meetingAt).getDay() + 7) % 7) || 7)
  const n = /\b(\d{1,2})\s*(days?|din)\b/.exec(s)
  if (n) return day(Number(n[1]))
  return /\b(next week|agle hafte)\b/.test(s) ? day(7) : null
}

/** The usual moments before a deadline: the evening before and that morning, if they are still to come. */
export function usualTimes(due: number, now: number): number[] {
  const at = (add: number, hour: number): number => { const d = new Date(due); d.setDate(d.getDate() + add); return d.setHours(hour, 0, 0, 0) }
  const list = [at(-1, 18), at(0, 9)].filter((t) => t > now + 60_000 && t < due)
  return list.length ? list : due - 3_600_000 > now ? [due - 3_600_000] : due > now ? [due] : []
}
