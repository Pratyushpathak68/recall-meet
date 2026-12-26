import { Copy, Pencil, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { namer, speakerKey, speakers } from '../../shared/speakers'
import { TRIAL_DAYS } from '../../shared/tiers'
import type { MeetingView, Segment, Settings } from '../../shared/types'
import { clock, duration, time } from './hooks'


export function Transcript({ meeting: m, settings, textOn, now, play, openSettings }: {
  /** Where the player is, 0 when it was not started. */
  now: number
  meeting: MeetingView
  settings: Settings
  textOn: boolean
  /** Missing while recording: there is nothing to play yet. */
  play?: (seconds: number) => void
  openSettings: () => void
}) {
  const [copied, setCopied] = useState(false)
  const box = useRef<HTMLOListElement>(null)
  const follow = useRef(true)
  const [find, setFind] = useState('')
  const live = m.status === 'recording'
  const who = namer(m)
  const all = speakers(m)
  const people = all.filter((p) => p.name).map((p) => ({ key: p.key, name: p.name! }))
  const shown = find.trim() ? m.segments.filter((s) => s.text.toLowerCase().includes(find.trim().toLowerCase())) : m.segments
  const at = now ? shown.findLastIndex((s) => s.start <= now + 0.1) : -1
  // Follows the player, without moving the rest of the page.
  useEffect(() => {
    const b = box.current
    const l = b?.children[at] as HTMLElement | undefined
    if (b && l && (l.offsetTop < b.scrollTop || l.offsetTop + l.offsetHeight > b.scrollTop + b.clientHeight)) b.scrollTop = l.offsetTop - 60
  }, [at])
  // While recording, stay at the newest line unless the user scrolled up to read.
  useEffect(() => {
    if (live && follow.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [live, m.segments.length])
  return (
    <section className="transcript">
      <div className="card-top">
        <h2>Transcript</h2>
        {m.segments.length > 0 && <label className="search"><Search size={15} aria-hidden="true" /><input type="search" placeholder="Find in transcript" aria-label="Find in transcript" value={find} onChange={(e) => setFind(e.target.value)} /></label>}
        {m.segments.length > 0 && (
          <button className="btn plain small" onClick={() => void window.recall.copyText(m.id).then(() => setCopied(true))}>
            <Copy size={14} aria-hidden="true" /> {copied ? 'Copied' : 'Copy all'}
          </button>
        )}
      </div>
      <Status meeting={m} settings={settings} textOn={textOn} openSettings={openSettings} />
      {m.segments.length > 0 && (
        <ol
          className="lines"
          ref={box}
          tabIndex={0}
          aria-label="Transcript lines"
          onScroll={(e) => {
            const b = e.currentTarget
            follow.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60
          }}
        >
          {shown.map((s, i) => <Line key={`${s.source}${s.start}`} id={m.id} segment={s} who={who(s)} tone={all.findIndex((p) => p.key === speakerKey(s)) % 6} people={people} now={i === at} play={play} />)}
        </ol>
      )}
      {!shown.length && m.segments.length > 0 && <p className="muted">No line has these words.</p>}
    </section>
  )
}

function Line({ id, segment: s, who, tone, people, now, play }: { id: string; segment: Segment; who: string | null; tone: number; people: { key: string; name: string }[]; now: boolean; play?: (seconds: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const save = (): void => {
    if (text?.trim()) void window.recall.correct(id, s.source, s.start, text)
    setText(null)
  }
  return (
    <li className={now ? 'now' : undefined} aria-current={now || undefined}>
      {play ? (
        <button className="time" title="Play from here" onClick={() => play(s.start)}>{clock(s.start)}</button>
      ) : (
        <span className="time">{clock(s.start)}</span>
      )}
      <div>
        {who && (
          <span className="who">
            <i className={`v${tone}`} />
            <select aria-label={`Who said the line at ${clock(s.start)}`} title="Someone else said this?" value={speakerKey(s)} onChange={(e) => void window.recall.setSpeaker(id, s.source, s.start, e.target.value)}>
              {people.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
              <option value="new">Someone else</option>
            </select>
          </span>
        )}
        {text === null ? (
          <p>{s.text}{s.original !== undefined && <small title={`Before: ${s.original}`}> (corrected)</small>}</p>
        ) : (
          <>
            <textarea
              autoFocus
              aria-label="Correct this line"
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setText(null)
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  save()
                }
              }}
            />
            <div className="actions">
              <button className="btn small" onClick={save}>Save</button>
              <button className="btn plain small" onClick={() => setText(null)}>Cancel</button>
            </div>
          </>
        )}
      </div>
      {text === null && (
        <button className="edit" aria-label={`Correct the line at ${clock(s.start)}`} title="Correct this line" onClick={() => setText(s.text)}>
          <Pencil size={15} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

function Status({ meeting: m, settings, textOn, openSettings }: { meeting: MeetingView; settings: Settings; textOn: boolean; openSettings: () => void }) {
  const left = m.pending.reduce((t, p) => t + p.end - p.start, 0)
  const live = m.status === 'recording'
  if (!textOn) {
    if (!live && !left) return m.segments.length ? null : <p className="muted">No speech was heard in this recording.</p>
    return (
      <div className="notice">
        <p>{settings.makeText ? `Log in under Settings to turn speech into text. ${TRIAL_DAYS} days are free.` : 'Text is switched off, so the sound stays here.'}</p>
        <button className="btn plain small" onClick={openSettings}>Open settings</button>
      </div>
    )
  }
  if (m.job?.state === 'working') return <p className="notice" role="status">Making text. {duration(left)} of sound left.</p>
  if (m.job?.state === 'queued') return <p className="notice" role="status">Waiting for its turn. Text continues when the current recording or file is done.</p>
  if (m.job?.state === 'waiting') return <p className="notice" role="status">The service is not available or its limit is reached. Text continues by itself at {time(m.job.until)} if RecallMeet stays open.</p>
  if (live) {
    return (
      <>
        {m.job?.state === 'stopped' && <p className="error" role="alert">{m.job.error} The sound is still being recorded, and this part gets its text later.</p>}
        {!m.segments.length && <p className="muted">Text appears a short time after someone speaks.</p>}
      </>
    )
  }
  if (left) {
    return (
      <div className={m.job ? 'error' : 'notice'} role={m.job ? 'alert' : undefined}>
        <p>{m.job?.state === 'stopped' && `${m.job.error} `}{duration(left)} of sound has no text yet.</p>
        <button className="btn small" onClick={() => void window.recall.finishText(m.id)}>{m.segments.length ? 'Finish transcript' : 'Make transcript'}</button>
      </div>
    )
  }
  if (m.textUntil) return <p className="notice" role="status">Making the last lines of text.</p>
  if (!m.segments.length) return <p className="muted">No speech was heard in this recording.</p>
  return m.languages?.length ? <p className="muted">Heard: {m.languages.map((l) => l[0].toUpperCase() + l.slice(1)).join(', ')}. Click a time to hear that line.</p> : null
}
