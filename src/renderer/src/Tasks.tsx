import { useEffect, useState } from 'react'
import type { MeetingRow, MeetingView, TaskView } from '../../shared/types'
import type { Open } from './Ask'
import { clock, time, when } from './hooks'
import { RemindButtons } from './Reminders'

export function TaskItem({ t, play, open, cross, short }: { /** Without the quote and the Change button. */ short?: boolean; t: TaskView; play?: (seconds: number) => void; open: Open; cross?: boolean }) {
  const [edit, setEdit] = useState<{ text: string; owner: string; due: string } | null>(null)
  const change = (c: Parameters<typeof window.recall.changeTask>[2]): void => void window.recall.changeTask(t.meetingId, t.id, c)
  const field = (name: 'text' | 'owner' | 'due', label: string, hint?: string) => (
    <label>{label}<input value={edit![name]} placeholder={hint} maxLength={name === 'text' ? 300 : 80} onChange={(e) => setEdit({ ...edit!, [name]: e.target.value })} /></label>
  )
  const changed = t.text !== t.ai.text || t.owner !== t.ai.owner || t.due !== t.ai.due
  return (
    <li className={`decision task${t.done ? ' done' : ''}`}>
      <label className="check">
        <input type="checkbox" checked={t.done} onChange={(e) => change({ done: e.target.checked })} />
        <b>{t.text}</b>
      </label>
      <div className="task-more">
        <p className="muted">
          Who: {t.owner ?? 'not mentioned'}. By when: {t.due ?? 'not mentioned'}.{changed && ' Changed by you.'}
          {cross && <> <button className="link" onClick={() => open(t.meetingId)}>{t.meetingTitle}</button>, {when(t.startedAt)}</>}
        </p>
        {!short && <p className="quote">
          {play || cross ? <button className="time" title="Play from here" onClick={() => (play ? play(t.evidence.start) : open(t.meetingId, t.evidence.start))}>{clock(t.evidence.start)}</button> : <span className="time">{clock(t.evidence.start)}</span>} "{t.evidence.quote}"
        </p>}
        {short ? null : edit ? (
          <form className="login" onSubmit={(e) => { e.preventDefault(); change({ text: edit.text, owner: edit.owner || null, due: edit.due || null }); setEdit(null) }}>
            {field('text', 'Task')}{field('owner', 'Who', 'Not mentioned')}{field('due', 'By when', 'Not mentioned')}
            <div className="actions"><button className="btn small">Save</button><button type="button" className="btn plain small" onClick={() => setEdit(null)}>Cancel</button></div>
          </form>
        ) : <div className="task-do"><RemindButtons t={t} /><button className="link" onClick={() => setEdit({ text: t.text, owner: t.owner ?? '', due: t.due ?? '' })}>Change</button></div>}
      </div>
    </li>
  )
}

/** The part on a meeting's own page. */
export function MeetingTasks({ meeting: m, textOn, play, open }: { meeting: MeetingView; textOn: boolean; play?: (seconds: number) => void; open: Open }) {
  const [list, setList] = useState<TaskView[]>([])
  useEffect(() => void window.recall.listTasks(m.id).then(setList), [m])
  if (!m.segments.length || m.status !== 'done') return <p className="muted">{m.status === 'done' ? 'Tasks need a transcript first.' : 'Tasks are found after the recording ends.'}</p>
  const job = m.notesJob
  const button = (label: string) => <button className="btn small" disabled={!textOn} onClick={() => void window.recall.findTasks(m.id)}>{label}</button>
  return (
    <section>
      {job?.state === 'working' || job?.state === 'queued' ? <p className="notice" role="status">{job.state === 'working' ? 'Looking for tasks.' : 'Waiting for its turn.'}</p>
        : job?.state === 'waiting' ? <p className="notice" role="status">The service is not available or its limit is reached. This continues by itself at {time(job.until)} if RecallMeet stays open.</p>
        : job?.state === 'stopped' ? <div className="error" role="alert"><p>{job.error}</p>{button('Try again')}</div>
        : m.notesState === 'none' ? <div className="notice"><p>{textOn ? 'Find who has to do what, and by when. The transcript is sent to an online AI service through our server.' : 'Log in under Settings to find tasks.'}</p>{button('Find tasks')}</div>
        : m.notesState === 'old' ? <div className="notice"><p>The transcript or a speaker name changed after this check.</p>{button('Check again')}</div>
        : !list.length && <p className="muted">No task was found in this meeting.</p>}
      <ul className="decisions">{list.map((t) => <TaskItem key={t.id} t={t} play={play} open={open} />)}</ul>
    </section>
  )
}

const SHOW: [string, (t: TaskView) => boolean][] = [
  ['Open', (t) => !t.done], ['Mine', (t) => !t.done && t.owner === 'You'], ['Nobody named', (t) => !t.done && !t.owner], ['Done', (t) => t.done]
]

/** Tasks of all meetings. */
export function TasksPage({ meetings, open }: { meetings: MeetingRow[]; open: Open }) {
  const [list, setList] = useState<TaskView[] | null>(null)
  const [show, setShow] = useState('Open')
  useEffect(() => void window.recall.listTasks().then(setList), [meetings])
  if (!list) return null
  const shown = list.filter(SHOW.find(([n]) => n === show)![1])
  return (
    <>
      <h1>Tasks</h1>
      {!list.length ? <p className="card">No tasks yet. Open a meeting with a transcript and press "Find tasks".</p> : (
        <>
          <div className="filters">
            <label>Show{' '}<select value={show} onChange={(e) => setShow(e.target.value)}>{SHOW.map(([n, f]) => <option key={n} value={n}>{n} ({list.filter(f).length})</option>)}</select></label>
          </div>
          <section className="card">
            {shown.length ? <ul className="decisions first">{shown.map((t) => <TaskItem key={t.id} t={t} open={open} cross />)}</ul> : <p className="muted">Nothing here.</p>}
          </section>
        </>
      )}
    </>
  )
}
