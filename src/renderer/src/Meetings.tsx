import { ArrowLeft, Mic, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { MeetingRow, MeetingView, Settings } from '../../shared/types'
import { MeetingAsk } from './Ask'
import { MeetingDecisions } from './Decisions'
import { clock, dayName, dayStart, device, duration, here, size, time, when } from './hooks'
import { MeetingTasks } from './Tasks'
import { Transcript } from './Transcript'
import { Voices } from './Voices'

export function Empty({ record }: { record: () => void }) {
  return (
    <section className="card empty">
      <Mic size={28} aria-hidden="true" />
      <h2>Record your first meeting</h2>
      <p>{here() === 'phone' ? 'Record a class with your phone, or add a sound or video file. Meetings from your laptop appear here after you log in.' : 'Join a Meet, Teams or Zoom call and RecallMeet will offer to record it. For a video, press Record.'}</p>
      <button className="btn yellow" onClick={record}>Record</button>
    </section>
  )
}

function statusName(m: MeetingRow): string {
  if (m.status !== 'done') return m.status === 'recording' ? 'Recording' : 'Adding'
  return m.pending.length ? 'No full text' : 'Ready'
}

export function MeetingTable({ meetings, open, withDate }: { meetings: MeetingRow[]; open: (id: string) => void; withDate?: boolean }) {
  return (
    <table>
      <thead><tr><th>Name</th><th>{withDate ? 'Date' : 'Time'}</th><th>From</th><th>Length</th><th>Status</th></tr></thead>
      <tbody>
        {meetings.map((m) => (
          <tr key={m.id} onClick={() => open(m.id)}>
            <td><button className="link" onClick={() => open(m.id)}>{m.title}</button></td>
            <td>{withDate ? when(m.startedAt) : time(m.startedAt)}</td>
            <td>{m.app}</td>
            <td>{m.status === 'done' ? duration(m.duration) : '-'}</td>
            <td><span className={`tag ${m.status === 'done' && m.pending.length ? 'part' : m.status}`}>{statusName(m)}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Meetings({ meetings, query, open, record }: { meetings: MeetingRow[]; query: string; open: (id: string) => void; record: () => void }) {
  const [day, setDay] = useState('')
  const [from, setFrom] = useState('')
  if (!meetings.length) return <><h1>Meetings</h1><Empty record={record} /></>
  const q = query.trim().toLowerCase()
  const picked = day ? new Date(`${day}T00:00`).getTime() : 0
  const shown = meetings.filter(
    (m) => m.title.toLowerCase().includes(q) && (!picked || dayStart(m.startedAt) === picked) && (!from || m.app === from)
  )
  const groups = Map.groupBy(shown, (m) => dayName(m.startedAt))
  return (
    <>
      <h1>Meetings</h1>
      <div className="filters">
        <label>Date <input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
        <label>From{' '}
          <select value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">All apps</option>
            {[...new Set(meetings.map((m) => m.app))].map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
        {(day || from) && <button className="btn plain small" onClick={() => { setDay(''); setFrom('') }}>Clear</button>}
      </div>
      {!shown.length && <p className="card">No meeting matches. Try another name or clear the filters.</p>}
      {[...groups].map(([name, list]) => (
        <section key={name} className="card flush">
          <div className="card-head"><h2>{name}</h2></div>
          <MeetingTable meetings={list} open={open} />
        </section>
      ))}
    </>
  )
}

/** On a phone the sound is unlocked first, and forgotten again when the page closes. */
function useSound(m: MeetingRow | null): string | undefined {
  const phone = window.recall.phone
  const [url, setUrl] = useState<string>()
  const id = m?.id
  const kind = m?.soundFile
  useEffect(() => {
    if (!phone || !id || !kind) return
    let made: string | undefined
    let gone = false
    void phone.soundUrl(id, kind).then((u) => {
      made = u
      if (gone) URL.revokeObjectURL(u.split('#')[0])
      else setUrl(u)
    }, () => {})
    return () => {
      gone = true
      if (made) URL.revokeObjectURL(made.split('#')[0])
    }
  }, [phone, id, kind])
  return phone ? url : id ? `recall://audio/${id}?${kind}` : undefined
}

const TABS = ['Ask', 'Tasks', 'Decisions', 'Details'] as const
type Tab = (typeof TABS)[number]

export function MeetingPage({ meeting: m, settings, textOn, signedIn, at, open, back, openSettings, openPlans, managePrompts, voicesOn }: {
  /** Voices can be told apart, with Pro. */
  voicesOn: boolean
  managePrompts: () => void
  meeting: MeetingRow
  settings: Settings
  /** Text can be made, after a login. */
  textOn: boolean
  signedIn: boolean
  at?: number
  open: (id: string, at?: number) => void
  back: () => void
  openSettings: () => void
  openPlans: () => void
}) {
  const audio = useRef<HTMLAudioElement>(null)
  /** Where the player is. */
  const [now, setNow] = useState(0)
  const [view, setView] = useState<MeetingView | null>(null)
  // The list is read again after every change, so this follows along.
  useEffect(() => void window.recall.getMeeting(m.id).then(setView), [m])
  const play = (seconds: number): void => {
    if (!audio.current) return
    audio.current.currentTime = seconds
    setNow(seconds)
    void audio.current.play()
  }
  useEffect(() => {
    if (at !== undefined) play(at)
  }, [at])
  const [title, setTitle] = useState(m.title)
  const commit = (): void => {
    if (title.trim()) void window.recall.rename(m.id, title)
    else setTitle(m.title)
  }
  const done = m.status === 'done'
  /** The sound stays on the laptop that recorded it. */
  const sound = done && m.duration > 0 && m.soundFile !== null
  const src = useSound(sound ? m : null)
  const [tab, setTab] = useState<Tab>('Ask')
  const playable = sound ? play : undefined
  return (
    <div className="meeting">
      <div className="meeting-top">
        <button className="btn plain small" onClick={back}><ArrowLeft size={15} aria-hidden="true" /> Meetings</button>
        <div>
          <input
            className="title"
            aria-label="Meeting name"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <p className="muted">{when(m.startedAt)}, {m.app}{done && `, ${clock(m.duration)}`}{sound && `, ${size(m.audioBytes)}`}</p>
        </div>
      </div>
      <section className="card pane" aria-label="Recording and transcript">
        {!done && <p className="notice">{m.status === 'recording' ? 'Recording now. You can play it after you stop.' : 'Adding the file.'}</p>}
        {done && (sound ? <audio ref={audio} controls src={src} onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} /> : <p className="muted">{m.soundRemovedAt ? `The old sound was removed on ${when(m.soundRemovedAt)}, as chosen in Settings. The transcript stays.` : m.duration > 0 ? 'The sound is only on the device that recorded this meeting.' : 'No sound was saved.'}</p>)}
        {view && <Voices meeting={view} now={now} voicesOn={voicesOn} textOn={settings.makeText} play={playable} openSettings={openSettings} openPlans={openPlans} />}
        {view && <Transcript meeting={view} settings={settings} textOn={textOn} now={now} play={playable} openSettings={openSettings} />}
      </section>
      <section className="card pane">
        <div className="tabs" role="tablist" aria-label="About this meeting" onKeyDown={(e) => {
          const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
          if (!by) return
          const next = TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length]
          setTab(next)
          document.getElementById(`tab-${next}`)?.focus()
        }}>
          {TABS.map((t) => <button key={t} id={`tab-${t}`} role="tab" aria-selected={tab === t} aria-controls="tab-panel" tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        <div className="tab-panel" id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0}>
          {view && tab === 'Ask' && <MeetingAsk meeting={view} textOn={textOn} play={playable} open={open} managePrompts={managePrompts} />}
          {view && tab === 'Tasks' && <MeetingTasks meeting={view} textOn={textOn} play={playable} open={open} />}
          {view && tab === 'Decisions' && <MeetingDecisions meeting={view} textOn={textOn} play={playable} open={open} />}
          {tab === 'Details' && (
            <>
              <h2><ShieldCheck size={18} aria-hidden="true" /> Consent</h2>
              <p>{m.consent.statement}</p>
              <p className="muted">
                Confirmed {when(m.consent.confirmedAt)}.
                {m.consent.noticeCopiedAt && ` Request message copied ${when(m.consent.noticeCopiedAt)}.`}
                {m.voicesAt && ` The sound was sent to ElevenLabs on ${when(m.voicesAt)} to separate the voices.`}
              </p>
              {done && signedIn && (
                <label className="check">
                  <input type="checkbox" checked={!!m.private} onChange={(e) => void window.recall.setPrivate(m.id, e.target.checked)} />
                  <span><b>Keep only on this {device()}</b><small>This meeting is not saved in your account. If it was saved before, it is removed there and from your other devices.</small></span>
                </label>
              )}
              {done && (
                <button className="btn danger" onClick={() => void window.recall.remove(m.id).then((gone) => gone && back())}>
                  <Trash2 size={15} aria-hidden="true" /> Delete recording
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  )
}
