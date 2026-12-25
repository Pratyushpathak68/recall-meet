import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DECISION_STATUS, type DecisionAnswer, type DecisionStatus, type DecisionView, type MeetingRow, type MeetingView } from '../../shared/types'
import { clock, errorText, time, when } from './hooks'

const NAME: Record<DecisionStatus, string> = {
  FINAL_DECISION: 'Final decision', ACCEPTED: 'Accepted', REJECTED: 'Rejected', DEFERRED: 'Deferred',
  UNRESOLVED: 'Unresolved', UNDER_DISCUSSION: 'Under discussion', IDEA_PROPOSED: 'Idea'
}
const GROUPS: [string, (d: DecisionView) => boolean][] = [
  ['Final decisions', (d) => d.status === 'FINAL_DECISION' && !d.replacedBy],
  ['Accepted proposals', (d) => d.status === 'ACCEPTED'],
  ['Rejected proposals', (d) => d.status === 'REJECTED'],
  ['Deferred decisions', (d) => d.status === 'DEFERRED'],
  ['Ideas and discussions', (d) => d.status === 'IDEA_PROPOSED' || d.status === 'UNDER_DISCUSSION'],
  ['Unresolved decisions', (d) => d.status === 'UNRESOLVED'],
  ['Replaced decisions', (d) => d.status === 'FINAL_DECISION' && !!d.replacedBy]
]
const RELATION = { replaces: 'Changes', same: 'Repeats', discusses: 'Talks about' }
type Open = (meetingId: string, seconds?: number) => void

function Item({ d, open, play, cross, changed }: { d: DecisionView; open: Open; play?: (seconds: number) => void; cross?: boolean; changed?: () => void }) {
  const jump = (t: number): void => (play ? play(t) : open(d.meetingId, t))
  const set = (status: string): void => void window.recall.correctDecision(d.meetingId, d.id, status as DecisionStatus).then(changed)
  const said = d.outcome && d.outcome.start !== d.proposal.start ? [d.proposal, d.outcome] : [d.proposal]
  return (
    <li className="decision">
      <div className="decision-top">
        <b>{d.text}</b>
        <span className={`tag s-${d.replacedBy ? 'REPLACED' : d.status}`}>{d.replacedBy ? 'Replaced' : NAME[d.status]}</span>
      </div>
      <p className="muted">
        {cross && <><button className="link" onClick={() => open(d.meetingId)}>{d.meetingTitle}</button>, {when(d.startedAt)}. </>}
        {d.speaker && `Raised by ${d.speaker}. `}
        {d.verifiedAt ? 'Checked by you.' : `${d.ai.explicit ? 'Said clearly' : 'Not said clearly'}, AI is ${Math.round(d.ai.confidence * 100)}% sure.`}
      </p>
      {said.map((e) => (
        <p className="quote" key={e.start}>
          <button className="time" title="Play from here" onClick={() => jump(e.start)}>{clock(e.start)}</button> "{e.quote}"
        </p>
      ))}
      {d.replacedBy && <p>Replaced by: <button className="link" onClick={() => open(d.replacedBy!.meetingId)}>{d.replacedBy.text}</button> ({when(d.replacedBy.startedAt)})</p>}
      {d.previous && (
        <p>
          {RELATION[d.previous.relation]} an earlier decision: <button className="link" onClick={() => open(d.previous!.meetingId)}>{d.previous.text}</button> ({when(d.previous.startedAt)})
        </p>
      )}
      <details>
        <summary>Check or correct</summary>
        <p>{d.ai.reason}{d.ai.lowered && ` The AI first said "${NAME[d.ai.lowered]}", but the words are not clear enough for that.`}</p>
        <ul className="around">
          {d.around.map((s) => (
            <li key={`${s.source}${s.start}`}><button className="time" onClick={() => jump(s.start)}>{clock(s.start)}</button> {s.who && <b>{s.who}: </b>}{s.text}</li>
          ))}
        </ul>
        <div className="actions">
          <label>Status{' '}
            <select value={d.status} onChange={(e) => set(e.target.value)}>
              {DECISION_STATUS.map((s) => <option key={s} value={s}>{NAME[s]}</option>)}
            </select>
          </label>
          {!d.verifiedAt && <button className="btn plain small" onClick={() => set(d.status)}>This is right</button>}
          {d.previous && <button className="btn plain small" onClick={() => void window.recall.unlinkDecision(d.meetingId, d.id).then(changed)}>Not related to the earlier decision</button>}
        </div>
        {d.corrections.length > 0 && (
          <ul className="around">
            <li>AI: {NAME[d.ai.status]}, {when(d.createdAt)}</li>
            {d.corrections.map((c) => <li key={c.at}>You: {NAME[c.from]} to {NAME[c.to]}, {when(c.at)}</li>)}
          </ul>
        )}
      </details>
    </li>
  )
}

function Groups({ list, ...rest }: { list: DecisionView[]; open: Open; play?: (seconds: number) => void; cross?: boolean }) {
  return GROUPS.map(([name, fits]) => {
    const items = list.filter(fits)
    return items.length > 0 && (
      <section key={name} aria-label={name}>
        <h3>{name} <span className="muted">{items.length}</span></h3>
        <ul className="decisions">{items.map((d) => <Item key={d.id} d={d} {...rest} />)}</ul>
      </section>
    )
  })
}

/** The part on a meeting's own page. */
export function MeetingDecisions({ meeting: m, textOn, play, open }: { meeting: MeetingView; textOn: boolean; play?: (seconds: number) => void; open: Open }) {
  const [list, setList] = useState<DecisionView[]>([])
  useEffect(() => void window.recall.listDecisions(m.id).then(setList), [m])
  if (!m.segments.length || m.status !== 'done') return <p className="muted">{m.status === 'done' ? 'Decisions need a transcript first.' : 'Decisions are found after the recording ends.'}</p>
  const job = m.decisionJob
  const button = (label: string) => <button className="btn small" disabled={!textOn} onClick={() => void window.recall.findDecisions(m.id)}>{label}</button>
  return (
    <section>
      {job?.state === 'working' || job?.state === 'queued' ? <p className="notice" role="status">{job.state === 'working' ? 'Looking for decisions.' : 'Waiting for its turn.'}</p>
        : job?.state === 'waiting' ? <p className="notice" role="status">The service is not available or its limit is reached. This continues by itself at {time(job.until)} if RecallMeet stays open.</p>
        : job?.state === 'stopped' ? <div className="error" role="alert"><p>{job.error}</p>{button('Try again')}</div>
        : m.decisionState === 'none' ? <div className="notice"><p>{textOn ? 'Find what was decided, rejected or left open. The transcript is sent to the AI service chosen in Settings (Groq in Free).' : 'Log in under Settings to find decisions.'}</p>{button('Find decisions')}</div>
        : m.decisionState === 'old' ? <div className="notice"><p>The transcript changed after this check.</p>{button('Check again')}</div>
        : !list.length && <p className="muted">No decision or proposal was found in this meeting.</p>}
      <Groups list={list} play={play} open={open} />
    </section>
  )
}

/** All meetings together, with questions. */
export function DecisionsPage({ meetings, textOn, open }: { meetings: MeetingRow[]; textOn: boolean; open: Open }) {
  const [list, setList] = useState<DecisionView[] | null>(null)
  const [group, setGroup] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<DecisionAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = (): void => void window.recall.listDecisions().then(setList)
  useEffect(load, [meetings])
  const ask = async (): Promise<void> => {
    setBusy(true)
    setError('')
    setAnswer(null)
    try {
      setAnswer(await window.recall.askDecisions(question))
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(false)
  }
  if (!list) return null
  // A correction must show in the answer too.
  const found = answer?.items.flatMap((d) => list.find((x) => x.id === d.id) ?? [])
  const fits = GROUPS.find(([n]) => n === group)?.[1]
  return (
    <>
      <h1>Decisions</h1>
      <form className="ask" onSubmit={(e) => { e.preventDefault(); if (question.trim() && !busy) void ask() }}>
        <input aria-label="Ask about decisions" placeholder="Did we finalize the launch date?" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <button className="btn" disabled={!textOn || busy || !question.trim() || !list.length}><Search size={15} aria-hidden="true" /> {busy ? 'Looking...' : 'Ask'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {answer && (
        <section className="card" role="status">
          <h2>Answer</h2>
          <p>{answer.text}</p>
          {answer.unchecked > 0 && <p className="muted">{answer.unchecked} of your meetings {answer.unchecked === 1 ? 'was' : 'were'} not checked for decisions yet, so something may be missing.</p>}
          <ul className="decisions">{found!.map((d) => <Item key={d.id} d={d} open={open} cross changed={load} />)}</ul>
          <button className="btn plain small" onClick={() => setAnswer(null)}>Close answer</button>
        </section>
      )}
      {!list.length ? <p className="card">No decisions yet. Open a meeting with a transcript and press "Find decisions".</p> : !answer && (
        <>
          <div className="filters">
            <label>Show{' '}
              <select value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">Everything</option>
                {GROUPS.map(([n, f]) => <option key={n} value={n}>{n} ({list.filter(f).length})</option>)}
              </select>
            </label>
          </div>
          <section className="card">
            {fits && !list.some(fits) ? <p className="muted">Nothing here.</p> : <Groups list={fits ? list.filter(fits) : list} open={open} cross />}
          </section>
        </>
      )}
    </>
  )
}
