import { BookmarkPlus, Copy, RotateCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { BUTTONS } from '../../shared/buttons'
import type { Answer, ChatTurn, Cite, MeetingRow, MeetingView, Prompt } from '../../shared/types'
import { clock, errorText, when } from './hooks'

export type Open = (meetingId: string, seconds?: number) => void

/** An answer with its places as times that can be played. */
export function AnswerView({ answer: a, here, play, open }: { answer: Answer; here?: string; play?: (seconds: number) => void; open: Open }) {
  const [copied, setCopied] = useState(false)
  const place = (c: Cite, key: string | number) => {
    const label = `${clock(c.start)}`
    if (c.meetingId !== here) return <button key={key} className="time" title={`Open ${c.meetingTitle}`} onClick={() => open(c.meetingId, c.start)}>{label}</button>
    return play ? <button key={key} className="time" title="Play from here" onClick={() => play(c.start)}>{label}</button> : <span key={key} className="time">{label}</span>
  }
  const quotes = a.cites.filter((c) => c.quote)
  return (
    <>
      <p className="answer">
        {a.text.split(/(\[#\d+\])/).map((part, i) => {
          const c = /^\[#\d+\]$/.test(part) ? a.cites[Number(part.slice(2, -1))] : null
          return c ? place(c, i) : part
        })}
      </p>
      {a.warning && <p className="notice">{a.warning}</p>}
      {quotes.map((c) => (
        <p className="quote" key={`${c.meetingId}${c.source}${c.start}`}>
          {place(c, 0)} "{c.quote}"
          {c.meetingId !== here && <><br /><button className="link" onClick={() => open(c.meetingId, c.start)}>{c.meetingTitle}</button> <span className="muted">{when(c.startedAt)}</span></>}
        </p>
      ))}
      {a.found && (
        <button className="btn plain small" onClick={() => void window.recall.copy(a.text.replace(/ ?\[#\d+\]/g, '')).then(() => setCopied(true))}>
          <Copy size={14} aria-hidden="true" /> {copied ? 'Copied' : 'Copy'}
        </button>
      )}
    </>
  )
}

/** Buttons, saved prompts and questions on a meeting's own page. */
export function MeetingAsk({ meeting: m, textOn, play, open, managePrompts }: {
  meeting: MeetingView; textOn: boolean; play?: (seconds: number) => void; open: Open; managePrompts: () => void
}) {
  const [prompts, setPrompts] = useState<Prompt[]>([])
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  /** The minute the user joined, while that question is open. */
  const [joined, setJoined] = useState<string | null>(null)
  useEffect(() => void window.recall.listPrompts().then(setPrompts), [m])
  if (!m.segments.length) return <p className="muted">You can ask as soon as there is text.</p>

  const work = async (label: string, f: () => Promise<ChatTurn>): Promise<boolean> => {
    setBusy(label)
    setError('')
    try {
      await f()
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy('')
    }
  }
  const saveAsPrompt = (text: string): void => {
    setError('')
    window.recall.savePrompt({ name: text.slice(0, 40), text }).then(() => window.recall.listPrompts()).then(setPrompts).catch((e: unknown) => setError(errorText(e)))
  }
  const press = (key: string, label: string, again = false): void => {
    if (key === 'missed') setJoined(String(Math.max(1, Math.round(m.segments.at(-1)!.end / 60))))
    else void work(label, () => window.recall.runPrompt(m.id, key, { again }))
  }
  const keyOf = (label: string | null): string | undefined => BUTTONS.find((b) => b.label === label)?.key ?? prompts.find((p) => p.name === label)?.id
  const free = (key: string): boolean => BUTTONS.some((b) => b.key === key && !b.ask)
  return (
    <section>
      <div className="chips">
        {BUTTONS.map((b) => <button key={b.key} className="btn plain small" disabled={!!busy || (!!b.ask && !textOn)} onClick={() => press(b.key, b.label)}>{b.label}</button>)}
        {prompts.map((p) => <button key={p.id} className="btn plain small own" title={p.text} disabled={!!busy || !textOn} onClick={() => press(p.id, p.name)}>{p.name}</button>)}
        <button className="btn plain small" onClick={managePrompts}>{prompts.length ? 'Edit my prompts' : 'Add my own prompt'}</button>
      </div>
      {joined !== null && (
        <form className="ask short" onSubmit={(e) => {
          e.preventDefault()
          const minute = Number(joined)
          setJoined(null)
          if (minute > 0) void work('What did I miss?', () => window.recall.runPrompt(m.id, 'missed', { before: minute * 60 }))
        }}>
          <label>I came at minute <input type="number" min={1} max={600} required autoFocus value={joined} onChange={(e) => setJoined(e.target.value)} /></label>
          <button className="btn">Tell me what I missed</button>
          <button type="button" className="btn plain" onClick={() => setJoined(null)}>Cancel</button>
        </form>
      )}
      <form className="ask" onSubmit={(e) => {
        e.preventDefault()
        const q = question
        if (q.trim() && !busy) void work('Your question', () => window.recall.askMeeting(m.id, q)).then((ok) => ok && setQuestion(''))
      }}>
        <input aria-label="Ask about this meeting" placeholder="Ask in English or Hinglish" maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <button className="btn" disabled={!textOn || !!busy || !question.trim()}><Search size={15} aria-hidden="true" /> Ask</button>
      </form>
      {!textOn && <p className="muted">Log in under Settings to ask questions.</p>}
      {busy && <p className="notice" role="status">{busy}: reading the meeting...</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {m.chat.toReversed().map((t) => {
        const key = keyOf(t.label)
        return (
          <article className="turn" key={t.id}>
            <div className="decision-top">
              <b>{t.label ?? t.question}{t.label === 'What did I miss?' && ` ${t.question}`}</b>
              <span className="actions">
                {key && key !== 'missed' && !free(key) && <button className="edit" title="Make it again" aria-label={`Make ${t.label} again`} disabled={!!busy || !textOn} onClick={() => press(key, t.label!, true)}><RotateCw size={15} aria-hidden="true" /></button>}
                {!t.label && !prompts.some((p) => p.text === t.question) && <button className="edit" title="Save as my prompt" aria-label={`Save ${t.question} as my prompt`} onClick={() => saveAsPrompt(t.question)}><BookmarkPlus size={16} aria-hidden="true" /></button>}
                <button className="edit" title="Remove this answer" aria-label={`Remove the answer to ${t.label ?? t.question}`} onClick={() => void window.recall.removeTurn(m.id, t.id)}><X size={16} aria-hidden="true" /></button>
              </span>
            </div>
            {t.key !== m.transcriptKey && m.status === 'done' && <p className="muted">The transcript or a speaker name changed after this answer.</p>}
            <AnswerView answer={t} here={m.id} play={play} open={open} />
          </article>
        )
      })}
    </section>
  )
}

const PERIODS = [[0, 'All meetings'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']] as const

/** Questions over all meetings. */
export function AskPage({ meetings, textOn, open, first }: { /** Asked on the home page. */ first?: string; meetings: MeetingRow[]; textOn: boolean; open: Open }) {
  const [question, setQuestion] = useState('')
  const [days, setDays] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [turns, setTurns] = useState<{ question: string; answer: Answer }[]>([])
  const ask = async (q = question.trim()): Promise<void> => {
    setBusy(q)
    setError('')
    try {
      const last = turns[0]
      const answer = await window.recall.askAll(q, days ? Date.now() - days * 86_400_000 : 0, last ? { question: last.question, answer: last.answer.text } : null)
      setTurns([{ question: q, answer }, ...turns])
      setQuestion('')
    } catch (e) {
      setError(errorText(e))
    }
    setBusy('')
  }
  const started = useRef(false)
  useEffect(() => {
    if (!first || started.current) return
    started.current = true
    void ask(first)
  }, [])
  return (
    <>
      <h1>Ask your meetings</h1>
      <p className="muted">Every answer shows the exact words it comes from. Click a time to hear them.</p>
      <form className="ask" onSubmit={(e) => { e.preventDefault(); if (question.trim() && !busy) void ask() }}>
        <input aria-label="Ask all meetings" placeholder="Budget ke baare mein kya baat hui thi?" maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <select aria-label="Which meetings" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {PERIODS.map(([d, n]) => <option key={d} value={d}>{n}</option>)}
        </select>
        <button className="btn" disabled={!textOn || !!busy || !question.trim() || !meetings.length}><Search size={15} aria-hidden="true" /> Ask</button>
      </form>
      {!textOn && <p className="notice">Log in under Settings to ask questions.</p>}
      {busy && <p className="notice" role="status">Looking through your meetings...</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {turns.map((t, i) => (
        <section className="card" key={turns.length - i}>
          <h2>{t.question}</h2>
          <AnswerView answer={t.answer} open={open} />
        </section>
      ))}
      {turns.length > 0 && <button className="btn plain small" onClick={() => setTurns([])}>Start a new topic</button>}
      {!turns.length && !busy && <p className="card">{meetings.length ? 'Ask who said something, when, or what changed between two meetings. These answers are not saved.' : 'Record a meeting or add a file first.'}</p>}
    </>
  )
}
