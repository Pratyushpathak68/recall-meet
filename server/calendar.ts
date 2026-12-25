import ICAL from 'ical.js'
import { meetingLink, type CalendarEvent } from '../src/shared/links.ts'
import { Refused } from './refused.ts'

const DAY = 86_400_000
const MAX = 10 * 1024 * 1024
/** Only the calendars we know, so our server cannot be used to reach other addresses. */
const HOSTS = /^(calendar\.google\.com|outlook\.office365\.com|outlook\.office\.com|outlook\.live\.com)$/

/** Meetings with a Meet, Teams or Zoom link in the next `days` days. */
export function meetingsIn(ics: string, now: number, days = 7): CalendarEvent[] {
  const calendar = new ICAL.Component(ICAL.parse(ics) as unknown[] as never)
  for (const zone of calendar.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone)
  const until = now + days * DAY
  const out: CalendarEvent[] = []
  const all = calendar.getAllSubcomponents('vevent').map((c) => new ICAL.Event(c))
  const single = new Map<string, InstanceType<typeof ICAL.Event>[]>()
  for (const e of all) if (e.isRecurrenceException()) single.set(e.uid, [...(single.get(e.uid) ?? []), e])
  const add = (e: InstanceType<typeof ICAL.Event>, start: number, end: number): void => {
    if (end < now || start > until || e.component.getFirstPropertyValue('status') === 'CANCELLED') return
    const text = ['x-google-conference', 'location', 'url', 'x-microsoft-skypeteamsmeetingurl', 'description'].map((p) => String(e.component.getFirstPropertyValue(p) ?? '')).join(' \n ')
    const link = meetingLink(text)
    if (link) out.push({ ...link, title: (e.summary || 'Meeting').slice(0, 120), start, end })
  }
  for (const e of all) {
    if (e.isRecurrenceException() || !e.startDate) continue
    if (!e.isRecurring()) {
      add(e, e.startDate.toJSDate().getTime(), e.endDate.toJSDate().getTime())
      continue
    }
    for (const x of single.get(e.uid) ?? []) e.relateException(x)
    const walk = e.iterator()
    // A daily meeting for more than ten years is not looked at to the end.
    for (let i = 0, t = walk.next(); t && i < 4000; i++, t = walk.next()) {
      const o = e.getOccurrenceDetails(t)
      if (t.toJSDate().getTime() > until + DAY) break
      add(o.item, o.startDate.toJSDate().getTime(), o.endDate.toJSDate().getTime())
    }
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 50)
}

/** Reads the calendar once. The address is as good as a password, so it is never saved or logged here. */
export async function upcoming(address: string, now = Date.now()): Promise<CalendarEvent[]> {
  let url: URL
  try {
    url = new URL(address.replace(/^webcal:/i, 'https:'))
  } catch {
    throw new Refused(400, 'This is not a calendar address.')
  }
  if (url.protocol !== 'https:' || !HOSTS.test(url.hostname) || url.port) throw new Refused(400, 'Use the secret iCal address from Google Calendar, or the ICS link from Outlook.')
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!res?.ok || !res.body) throw new Refused(502, 'The calendar could not be read. Check the address.')
  const parts: Uint8Array[] = []
  let size = 0
  for await (const p of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += p.length
    if (size > MAX) throw new Refused(413, 'This calendar is too big.')
    parts.push(p)
  }
  try {
    return meetingsIn(Buffer.concat(parts).toString('utf8'), now)
  } catch {
    throw new Refused(502, 'This calendar could not be understood.')
  }
}
