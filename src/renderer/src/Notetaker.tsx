import { CalendarDays, Link2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { botName, defaultBotName, meetingLink, type BotView, type CalendarEvent } from '../../shared/links'
import type { Account } from '../../shared/types'
import { plain, when } from './hooks'
import { importFile } from './importFile'

const NAME = 'notetaker-name'
/** Told to the list on the home page, so a new one shows at once. */
const SENT = 'recall-bot-sent'

/** Sends one bot to a Meet, Teams or Zoom call. It never goes without the user saying that everyone agreed. */
export function SendDialog({ link: given = '', title = '', at, account, close, openSettings }: { link?: string; title?: string; at?: number; account: Account | null; close: () => void; openSettings: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState(() => meetingLink(given)?.url ?? given)
  const user = account?.user && account.state !== 'login' ? account.user : null
  const [name, setName] = useState(() => localStorage.getItem(NAME) ?? defaultBotName(user?.name ?? 'Mera'))
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [server, setServer] = useState<{ ready: boolean; secondsLeft: number } | null>(null)
  useEffect(() => ref.current?.showModal(), [])
  useEffect(() => {
    if (user) void window.recall.phone!.bots().then(setServer, (e: unknown) => setError(plain(e)))
  }, [user?.id])
  const link = meetingLink(text)
  const send = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      localStorage.setItem(NAME, botName(name))
      await window.recall.phone!.sendBot({ link: link!.url, name: botName(name), title, agreed, at: at ?? null })
      window.dispatchEvent(new Event(SENT))
      close()
    } catch (e) {
      setError(plain(e))
      setBusy(false)
    }
  }
  const blocked = !user ? 'Log in first. The notetaker runs on our server, not on your phone.'
    : server && !server.ready ? 'The notetaker is not set up on this server yet. You can still record a class or add a file.'
    : server && server.secondsLeft < 600 ? 'You have no notetaker hours left. They come with a paid plan.' : null
  return (
    <dialog ref={ref} onClose={close} aria-labelledby="send-title">
      <h2 id="send-title">{at ? `${title}, ${when(at)}` : 'Send a notetaker to a call'}</h2>
      {blocked ? <p className="notice">{blocked}</p> : (
        <form className="login" id="send" onSubmit={(e) => { e.preventDefault(); void send() }}>
          <p>It joins as a guest under the name below, records the sound, and brings it to this phone.</p>
          <label>Meet, Teams or Zoom link
            <textarea rows={2} required value={text} onChange={(e) => setText(e.target.value)} placeholder="https://meet.google.com/..." />
          </label>
          {text.trim() && <p className={link ? 'muted' : 'error'}>{link ? `${link.service} call` : 'No Google Meet, Microsoft Teams or Zoom link in this text.'}</p>}
          <label>Its name in the call
            <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setName(botName(name))} />
            <small>"Notetaker" always stays in the name, so nobody takes it for a person.</small>
          </label>
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>I told everyone, and everyone agreed to be recorded.</span>
          </label>
          <p className="muted">If the host does not let it in, nothing is recorded and no hours are used.</p>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions end">
        <button className="btn plain" onClick={close}>Cancel</button>
        {!user ? <button className="btn yellow" onClick={openSettings}>Log in</button> : !blocked && <button className="btn yellow" form="send" disabled={!link || !agreed || busy || !server}>{busy ? 'Sending' : at ? 'Plan it' : 'Send now'}</button>}
      </div>
    </dialog>
  )
}

const STATE: Record<BotView['state'], string> = { planned: 'Planned', joining: 'Waiting to be let in', recording: 'Recording', saving: 'Saving', ready: 'Coming to this phone', refused: 'Not let in', failed: 'Not recorded', laptop: 'Laptop recorded it', cancelled: 'Cancelled' }
const ACTIVE: BotView['state'][] = ['planned', 'joining', 'recording', 'saving', 'ready']
/** One is fetched at a time, also when this is drawn twice. */
let fetching: string | null = null
const failed = new Set<string>()

/** Notetakers on their way and calls from the calendar. A finished recording is fetched by itself, then deleted at the service. */
export function Waiting({ add }: { add: (link?: string, title?: string, at?: number) => void }) {
  const phone = window.recall.phone!
  const [bots, setBots] = useState<BotView[]>([])
  const [problem, setProblem] = useState('')
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [calendar, setCalendar] = useState(false)
  const [asking, setAsking] = useState(false)
  const [loggedIn, setLoggedIn] = useState(false)

  const look = useCallback(async (): Promise<void> => {
    const a = await window.recall.getAccount()
    setLoggedIn(!!a.user && a.state !== 'login')
    if (!a.user || a.state === 'login') return setBots([])
    const { bots: list } = await phone.bots()
    setBots(list)
    const ready = list.find((b) => b.state === 'ready' && !failed.has(b.id))
    if (!ready || fetching) return
    fetching = ready.id
    try {
      const file = await phone.botSound(ready.id, ready.title)
      await importFile(file, 'everyone', () => {}, () => false, { app: ready.service, startedAt: ready.at })
      // Only now: it is safe on this phone.
      await phone.removeBot(ready.id)
      setProblem('')
    } catch (e) {
      failed.add(ready.id)
      setProblem(plain(e))
    }
    fetching = null
    setBots((await phone.bots()).bots)
  }, [phone])
  const loadCalendar = useCallback(() => void phone.calendar().then((c) => { setCalendar(c.set); setEvents(c.events) }, () => {}), [phone])
  useEffect(() => {
    const go = (): void => {
      if (document.visibilityState === 'visible') void look().catch(() => {})
    }
    go()
    loadCalendar()
    const t = setInterval(go, 20_000)
    const off = window.recall.onMeetings(() => void window.recall.getAccount().then((a) => setLoggedIn(!!a.user && a.state !== 'login')))
    window.addEventListener(SENT, go)
    document.addEventListener('visibilitychange', go)
    return () => {
      clearInterval(t)
      off()
      window.removeEventListener(SENT, go)
      document.removeEventListener('visibilitychange', go)
    }
  }, [look, loadCalendar, loggedIn])

  if (!loggedIn) return null
  const going = new Set(bots.filter((b) => ACTIVE.includes(b.state)).map((b) => `${b.service}${b.title}${b.at}`))
  const free = events.filter((e) => !going.has(`${e.service}${e.title}${e.start}`)).slice(0, 5)
  return (
    <section className="card waiting">
      <div className="card-top">
        <h2><CalendarDays size={17} aria-hidden="true" /> Calls</h2>
        <button className="btn plain small" onClick={() => setAsking(true)}>{calendar ? 'Calendar' : 'Add calendar'}</button>
      </div>
      {!bots.length && !free.length && <p className="muted">{calendar ? 'No calls with a link in the next 7 days.' : 'Send a notetaker with a link, or add your calendar to see your next calls here.'}</p>}
      <ul className="decisions first">
        {bots.map((b) => (
          <li key={b.id} className="decision">
            <div className="decision-top"><b>{b.title}</b><span className={`tag ${b.state === 'recording' ? 'recording' : ACTIVE.includes(b.state) ? 'part' : 's-REJECTED'}`}>{b.state === 'ready' && failed.has(b.id) ? 'Not fetched yet' : STATE[b.state]}</span></div>
            <p className="muted">{b.service}, {when(b.at)}, as {b.name}</p>
            {b.why && <p>{b.why}</p>}
            <div className="actions">
              {b.state === 'ready' && failed.has(b.id) && <button className="btn small" onClick={() => { failed.delete(b.id); void look() }}>Fetch again</button>}
              {b.state !== 'saving' && b.state !== 'ready' && <button className="btn plain small" onClick={() => void phone.removeBot(b.id).then(look, (e: unknown) => setProblem(plain(e)))}>{b.state === 'planned' || b.state === 'joining' ? 'Cancel it' : b.state === 'recording' ? 'Stop and save' : 'Remove from list'}</button>}
            </div>
          </li>
        ))}
        {free.map((e) => (
          <li key={`${e.url}${e.start}`} className="decision">
            <div className="decision-top"><b>{e.title}</b><button className="btn small" onClick={() => add(e.url, e.title, e.start)}><Link2 size={14} aria-hidden="true" /> Send</button></div>
            <p className="muted">{e.service}, {when(e.start)}</p>
          </li>
        ))}
      </ul>
      {problem && <p className="error" role="alert">{problem}</p>}
      {asking && <CalendarDialog set={calendar} close={() => { setAsking(false); loadCalendar() }} />}
    </section>
  )
}

function CalendarDialog({ set, close }: { set: boolean; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => ref.current?.showModal(), [])
  const save = async (value: string | null): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.recall.phone!.setCalendar(value)
      close()
    } catch (e) {
      setError(plain(e))
    }
    setBusy(false)
  }
  return (
    <dialog ref={ref} onClose={close} aria-labelledby="calendar-title">
      <h2 id="calendar-title">Your calendar</h2>
      <form className="login" id="calendar" onSubmit={(e) => { e.preventDefault(); void save(address.trim()) }}>
        <p>In Google Calendar on a computer: Settings, your calendar, "Secret address in iCal format". In Outlook: Shared calendars, Publish, ICS link.</p>
        <label>Secret address <input type="password" autoComplete="off" required value={address} onChange={(e) => setAddress(e.target.value)} /></label>
        <p className="muted">Anyone with this address can read your calendar. It is kept encrypted on this phone. Our server uses it to read the calendar and does not save it. A notetaker goes only to calls you choose.</p>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions end">
        {set && <button className="btn danger" disabled={busy} onClick={() => void save(null)}>Remove</button>}
        <button className="btn plain" onClick={close}>Cancel</button>
        <button className="btn yellow" form="calendar" disabled={busy || !address.trim()}>{busy ? 'Checking' : 'Save'}</button>
      </div>
    </dialog>
  )
}
