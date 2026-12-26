import { Bell, CalendarDays, Send, UserPlus } from 'lucide-react'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { guessDue, mailDay, mailText, usualTimes, type MailBox, type MailDraft, type MailKind, type MailView } from '../../shared/mail'
import type { TaskView } from '../../shared/types'
import { plain } from './hooks'

export interface Ask { kind: MailKind; tasks: string[]; due?: number | null; task?: string | null; name?: string }
/** Opens the reminder window from any page. null: nobody is logged in. */
export const Remind = createContext<((a: Ask) => void) | null>(null)

const pad = (n: number): string => String(n).padStart(2, '0')
/** For a date field, in the time of this device. */
const field = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` }
const time = (s: string): number | null => (s && Number.isFinite(new Date(s).getTime()) ? new Date(s).getTime() : null)
const from = (t: TaskView): Omit<Ask, 'kind'> => ({ tasks: [t.text], due: guessDue(t.due, t.startedAt), task: `${t.meetingId}/${t.id}`, name: t.owner && !/^(you|others|speaker \d+)$/i.test(t.owner) ? t.owner : undefined })

/** The two buttons of a task. */
export function RemindButtons({ t }: { t: TaskView }) {
  const remind = useContext(Remind)
  if (!remind || t.done) return null
  return (
    <span className="remind">
      <button className="btn plain small" onClick={() => remind({ kind: 'me', ...from(t) })}><Bell size={14} aria-hidden="true" /> Remind me</button>
      <button className="btn plain small" onClick={() => remind({ kind: 'assign', ...from(t) })}><UserPlus size={14} aria-hidden="true" /> Assign</button>
    </span>
  )
}

const KINDS: [MailKind, string, string][] = [['me', 'Remind me', 'To your own email'], ['assign', 'Give to someone', 'They get it now, and reminders later'], ['plan', 'Daily plan', 'The same list every day']]

/** Fill in, then check the email, then it is set. Nothing is sent before the last button. */
export function RemindDialog({ ask, close, changed }: { ask: Ask; close: () => void; changed: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [box, setBox] = useState<MailBox | null>(null)
  const [kind, setKind] = useState(ask.kind)
  const [tasks, setTasks] = useState(ask.tasks.join('\n'))
  const [name, setName] = useState(ask.name ?? '')
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [due, setDue] = useState(ask.due && ask.due > Date.now() ? field(ask.due) : '')
  const [times, setTimes] = useState<string[]>(ask.due ? usualTimes(ask.due, Date.now()).map(field) : [])
  const morning = new Date(new Date().setHours(9, 0, 0, 0) + (new Date().getHours() >= 9 ? 86_400_000 : 0)).getTime()
  const [first, setFirst] = useState(field(morning))
  const [last, setLast] = useState(field(morning + 6 * 86_400_000).slice(0, 10))
  const [ready, setReady] = useState<MailDraft | null>(null)
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const load = (): Promise<void> => window.recall.mailBox().then(setBox, (e) => setError(plain(e)))
  useEffect(() => {
    ref.current?.showModal()
    void load()
  }, [])
  const run = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError(plain(e))
    }
    setBusy(false)
  }
  // People who got something before.
  const people = [...new Map((box?.list ?? []).filter((r) => r.kind !== 'me').map((r) => [r.to.email, r.to])).values()]
  const pickDue = (v: string): void => {
    setDue(v)
    const t = time(v)
    if (t) setTimes(usualTimes(t, Date.now()).map(field))
  }
  const check = (): void => {
    const list = tasks.split('\n').map((t) => t.replace(/^[-*\d.)\s]+(?=\D)/, '').trim()).filter(Boolean)
    const at = (kind === 'plan' ? [time(first)] : times.map(time)).filter((t): t is number => t !== null)
    const lastDay = time(`${last}T23:59`)
    const say = !list.length ? 'Type at least one task.' : kind !== 'me' && !name.trim() ? 'Type the name.' : kind !== 'me' && !/^\S+@\S+\.\S+$/.test(email.trim()) ? 'This email address does not look right.'
      : kind === 'me' && !at.length ? 'Choose when to remind you.' : at.some((t) => t < Date.now()) ? 'A time is already over. Choose a later one.' : kind === 'plan' && (!at.length || !lastDay || lastDay < at[0]) ? 'The last day is before the first one.' : ''
    setError(say)
    if (!say) setReady({ kind, to: kind === 'me' ? null : { name: name.trim(), email: email.trim() }, tasks: list, note: note.trim(), due: kind === 'plan' ? null : time(due), at: at.sort((a, b) => a - b), until: kind === 'plan' ? lastDay : null, task: ask.task ?? null, agreed: false })
  }
  const words = ready && box && mailText(ready, box.me, ready.to ?? box.me, true)
  const when = !ready ? [] : ready.kind === 'plan' ? [`Every day at ${new Date(ready.at[0]).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}, from ${mailDay(ready.at[0])} to ${new Date(ready.until!).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`]
    : [...(ready.kind === 'assign' ? ['Now, as soon as you confirm'] : []), ...ready.at.map((t) => mailDay(t))]
  return (
    <dialog ref={ref} className="remind-box" aria-labelledby="remind-title" onClose={close}>
      <h2 id="remind-title">{done ? 'It is set' : ready ? 'Check it before it is set' : 'Reminder or work by email'}</h2>
      {done && ready ? (
        <>
          <p role="status">{ready.kind === 'assign' ? `The work goes to ${ready.to!.name} now.` : ready.kind === 'plan' ? 'The plan is on.' : 'You get an email at the time you chose.'} You find it under Reminders, and can remove it there.</p>
          <div className="actions end"><button className="btn" onClick={close}>Done</button></div>
        </>
      ) : !box ? <p className="muted">{error ? '' : 'One moment...'}</p>
        : !box.ready ? <p className="notice">Emails are not set up on this server yet.</p>
        : !box.proved ? (
          <form className="login" onSubmit={(e) => { e.preventDefault(); void run(async () => { await window.recall.proveMail(code ?? ''); await load() }) }}>
            <p>First, one time only: we send a code to <b>{box.me.email}</b>, to be sure that this address is yours.</p>
            {code !== null && <label>Code from the email<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>}
            <div className="actions">
              {code !== null && <button className="btn" disabled={busy || code.length !== 6}>Confirm</button>}
              <button type="button" className={code === null ? 'btn' : 'btn plain'} disabled={busy} onClick={() => void run(async () => { await window.recall.mailCode(); setCode('') })}>{code === null ? 'Send the code' : 'Send again'}</button>
            </div>
          </form>
        ) : ready && words ? (
          <>
            <div className="letter">
              <p><small>To</small> <b>{(ready.to ?? box.me).name}</b>, {(ready.to ?? box.me).email}</p>
              <p><small>Subject</small> <b>{words.subject}</b></p>
              <hr />
              <p>{words.hello}</p><p>{words.intro}</p>
              <ul>{ready.tasks.map((t, i) => <li key={i}>{t}</li>)}</ul>
              {ready.due && <p><b>By {mailDay(ready.due)}</b></p>}
              {ready.note && <p>{ready.note}</p>}
              <p><small>{words.end}</small></p>
            </div>
            <p><b>When it is sent</b></p>
            <ul className="times">{when.map((t) => <li key={t}>{t}</li>)}</ul>
            <p className="muted">It goes out from RecallMeet's own email address. {box.leftToday} emails are left for you today.</p>
            <div className="actions end">
              <button className="btn plain" disabled={busy} onClick={() => setReady(null)}>Back</button>
              <button className="btn" disabled={busy} onClick={() => void run(async () => { await window.recall.addMail({ ...ready, agreed: true }); setDone(true); changed() })}><Send size={15} aria-hidden="true" /> {ready.kind === 'assign' ? 'Confirm and send' : 'Confirm'}</button>
            </div>
          </>
        ) : (
          <form className="login" noValidate onSubmit={(e) => { e.preventDefault(); check() }}>
            <div className="choose" role="radiogroup" aria-label="What to set">
              {KINDS.map(([k, label, why]) => <label key={k} className="kind"><input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} /><span><b>{label}</b><small>{why}</small></span></label>)}
            </div>
            <label>{kind === 'plan' ? 'Tasks for the day, one in each line' : 'Task'}<textarea rows={kind === 'plan' ? 5 : Math.min(5, tasks.split('\n').length + 1)} maxLength={5000} value={tasks} onChange={(e) => setTasks(e.target.value)} /></label>
            {kind !== 'me' && (
              <div className="two">
                <label>Name<input maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
                <label>Email<input type="email" list="people" maxLength={200} value={email} onChange={(e) => { setEmail(e.target.value); const p = people.find((x) => x.email === e.target.value); if (p) setName(p.name) }} /></label>
                <datalist id="people">{people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</datalist>
              </div>
            )}
            {kind === 'plan' ? (
              <div className="two">
                <label>First email<input type="datetime-local" value={first} onChange={(e) => setFirst(e.target.value)} /></label>
                <label>Last day<input type="date" value={last} onChange={(e) => setLast(e.target.value)} /></label>
              </div>
            ) : (
              <>
                <label>Deadline<input type="datetime-local" value={due} onChange={(e) => pickDue(e.target.value)} /></label>
                {ask.due && due === field(ask.due) ? <small>Understood from the meeting. Please check the day.</small> : null}
                <fieldset className="plain">
                  <legend>Remind at</legend>
                  {times.map((t, i) => (
                    <div className="at" key={i}><input type="datetime-local" aria-label={`Reminder ${i + 1}`} value={t} onChange={(e) => setTimes(times.map((x, n) => (n === i ? e.target.value : x)))} /><button type="button" className="link" onClick={() => setTimes(times.filter((_, n) => n !== i))}>Remove</button></div>
                  ))}
                  {times.length < 5 && <button type="button" className="btn plain small" onClick={() => setTimes([...times, field(times.length ? (time(times.at(-1)!) ?? Date.now()) + 86_400_000 : morning)])}>Add a time</button>}
                </fieldset>
              </>
            )}
            <label>Note<input maxLength={500} placeholder="Not needed" value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <div className="actions end"><button type="button" className="btn plain" onClick={close}>Cancel</button><button className="btn">Check the email</button></div>
          </form>
        )}
      {error && <p className="error" role="alert">{error}</p>}
      {!done && box && (!box.ready || !box.proved) && <div className="actions end"><button className="btn plain" onClick={close}>Close</button></div>}
      {!box && error && <div className="actions end"><button className="btn plain" onClick={close}>Close</button></div>}
    </dialog>
  )
}

/** Opens by itself after a meeting, with what was found. */
export function AfterMeeting({ title, tasks, close, open }: { title: string; tasks: TaskView[]; close: () => void; open: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const remind = useContext(Remind)
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog ref={ref} className="remind-box" aria-labelledby="after-title" onClose={close}>
      <h2 id="after-title">{tasks.length === 1 ? '1 task' : `${tasks.length} tasks`} from "{title}"</h2>
      <ul className="decisions first">
        {tasks.map((t) => (
          <li key={t.id} className="decision">
            <b>{t.text}</b>
            <p className="muted">Who: {t.owner ?? 'not mentioned'}. By when: {t.due ?? 'not mentioned'}.</p>
            <RemindButtons t={t} />
          </li>
        ))}
      </ul>
      <div className="actions end">
        {remind && tasks.length > 1 && <button className="btn plain" onClick={() => remind({ kind: 'plan', tasks: tasks.map((t) => t.text) })}><CalendarDays size={15} aria-hidden="true" /> Make a daily plan</button>}
        <button className="btn plain" onClick={open}>Open the meeting</button>
        <button className="btn" onClick={close}>Close</button>
      </div>
    </dialog>
  )
}

const STATE = { on: '', done: 'Finished', stopped: 'They stopped these emails', failed: 'Could not be sent' }
const LABEL = { me: 'For you', assign: 'Given to', plan: 'Daily plan for' }

export function RemindersPage({ version, openSettings }: { /** Changes when one was added. */ version: number; openSettings: () => void }) {
  const remind = useContext(Remind)
  const [box, setBox] = useState<MailBox | null>(null)
  const [error, setError] = useState('')
  const load = (): void => void window.recall.mailBox().then((b) => { setBox(b); setError('') }, (e) => setError(plain(e)))
  useEffect(() => {
    if (!remind) return
    load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [version, !remind])
  const row = (r: MailView) => (
    <li key={r.id} className="decision">
      <div className="decision-top"><b>{r.tasks.length === 1 ? r.tasks[0] : `${r.tasks.length} tasks: ${r.tasks.join(', ')}`}</b>{r.state !== 'on' && <span className={`tag ${r.state === 'done' ? '' : 'recording'}`}>{STATE[r.state]}</span>}</div>
      <p className="muted">
        {LABEL[r.kind]}{r.kind === 'me' ? '' : ` ${r.to.name} (${r.to.email})`}.{r.due ? ` By ${mailDay(r.due)}.` : ''}{r.next ? ` Next email: ${mailDay(r.next)}.` : ''}{r.until && r.state === 'on' ? ` Last day: ${new Date(r.until).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.` : ''} {r.sent === 1 ? '1 email sent.' : `${r.sent} emails sent.`}
      </p>
      <button className="link" onClick={() => void window.recall.removeMail(r.id).then(load, (e) => setError(plain(e)))}>{r.state === 'on' ? 'Cancel this' : 'Remove from the list'}</button>
    </li>
  )
  const on = box?.list.filter((r) => r.state === 'on').sort((a, b) => (a.next ?? 0) - (b.next ?? 0)) ?? []
  const off = box?.list.filter((r) => r.state !== 'on') ?? []
  return (
    <>
      <h1>Reminders</h1>
      {!remind ? <div className="notice"><p>Log in to get reminders by email, and to give work to other people.</p><button className="btn small" onClick={openSettings}>Log in</button></div> : (
        <>
          <div className="actions wrap">
            <button className="btn" onClick={() => remind({ kind: 'me', tasks: [] })}><Bell size={15} aria-hidden="true" /> Remind me</button>
            <button className="btn plain" onClick={() => remind({ kind: 'assign', tasks: [] })}><UserPlus size={15} aria-hidden="true" /> Give work</button>
            <button className="btn plain" onClick={() => remind({ kind: 'plan', tasks: [] })}><CalendarDays size={15} aria-hidden="true" /> Daily plan</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {box && !box.ready && <p className="notice">Emails are not set up on this server yet.</p>}
          {box?.ready && <section className="card"><h2>Still to come</h2>{on.length ? <ul className="decisions first">{on.map(row)}</ul> : <p className="muted">Nothing is set. Emails also go out while your laptop is off.</p>}</section>}
          {off.length > 0 && <section className="card"><h2>Earlier</h2><ul className="decisions first">{off.map(row)}</ul></section>}
        </>
      )}
    </>
  )
}

/** A small glass tile on the dashboard. */
export function NextReminder({ version, go }: { version: number; go: () => void }) {
  const on = !!useContext(Remind)
  const [next, setNext] = useState<MailView | null | undefined>()
  useEffect(() => {
    if (on) void window.recall.mailBox().then((b) => setNext(b.list.filter((r) => r.next).sort((a, b2) => a.next! - b2.next!)[0] ?? null), () => setNext(null))
    else setNext(null)
  }, [on, version])
  return <button className="tile dark" onClick={go}><Bell size={18} aria-hidden="true" /><small>Next reminder</small><b>{next ? mailDay(next.next!) : next === null ? 'None' : '...'}</b><span>{next?.tasks[0] ?? (next === null ? 'Set one for a task' : 'One moment')}</span></button>
}
