import { Check, Clock, ListChecks, ListVideo, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TRIAL_DAYS } from '../../shared/tiers'
import type { MeetingRow, Prompt, TaskView } from '../../shared/types'
import type { Open } from './Ask'
import { dayStart, device, duration, here, size } from './hooks'
import { Waiting } from './Notetaker'
import { Empty, MeetingTable } from './Meetings'
import { NextReminder } from './Reminders'
import { TaskItem } from './Tasks'
import { Wave } from './Wave'

const DAYS = 14

export function Dashboard({ mails, meetings, textOn, needLogin, open, go, ask, record, addFile, addLink }: {
  /** Changes when a reminder was added. */ mails: number; meetings: MeetingRow[]; textOn: boolean; /** A login gives free text. */ needLogin: boolean; open: Open; go: (page: 'meetings' | 'tasks' | 'reminders' | 'prompts' | 'settings') => void; ask: (question: string) => void; record: () => void; addFile: () => void
  /** Only on a phone: send the notetaker to a meeting. */
  addLink?: (link?: string, title?: string, at?: number) => void
}) {
  const [tasks, setTasks] = useState<TaskView[]>([])
  const [prompts, setPrompts] = useState<Prompt[] | null>(null)
  const [question, setQuestion] = useState('')
  useEffect(() => {
    void window.recall.listTasks().then((l) => setTasks(l.filter((t) => !t.done)))
    void window.recall.listPrompts().then(setPrompts)
  }, [meetings])
  const hour = new Date().getHours()
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const today = dayStart(Date.now())
  const sum = (list: MeetingRow[], f: (m: MeetingRow) => number): number => list.reduce((t, m) => t + f(m), 0)
  const week = meetings.filter((m) => m.startedAt > today - 6 * 86_400_000)
  const latest = meetings.find((m) => m.status === 'done')
  const steps: [string, string, boolean, (() => void) | undefined][] = [
    ['Log in', needLogin ? `${TRIAL_DAYS} days free. It turns speech into text.` : 'Login opens soon. You can already record and add files.', textOn, needLogin ? () => go('settings') : undefined],
    [here() === 'phone' ? 'Record a class or add a file' : 'Record a call or add a file', 'A short video is a good first try.', meetings.length > 0, addFile],
    ['Open it and press Brief', 'You get the main points with times.', meetings.some((m) => m.answers > 0), latest && (() => open(latest.id))],
    ['Save a prompt of your own', 'It becomes a button on every meeting.', !!prompts?.length, () => go('prompts')]
  ]
  // The user's own tasks first, then those nobody was named for.
  const mine = [...tasks.filter((t) => t.owner === 'You'), ...tasks.filter((t) => t.owner === null)]
  return (
    <>
      <section className="hero">
        <Wave />
        <h1>{hello}</h1>
        <p>What do you want to remember from your meetings?</p>
        <form className="ask" onSubmit={(e) => { e.preventDefault(); if (question.trim()) ask(question) }}>
          <input aria-label="Ask all meetings" placeholder="Budget ke baare mein kya baat hui thi?" maxLength={1000} disabled={!textOn || !meetings.length} value={question} onChange={(e) => setQuestion(e.target.value)} />
          <button className="btn yellow" disabled={!textOn || !question.trim()}><Search size={15} aria-hidden="true" /> Ask</button>
        </form>
      </section>
      <section className="tiles" aria-label="At a glance">
        <button className="tile" onClick={() => go('tasks')}><ListChecks size={18} aria-hidden="true" /><small>Open tasks</small><b>{tasks.length}</b><span>{tasks.filter((t) => t.owner === 'You').length} for you</span></button>
        <NextReminder version={mails} go={() => go('reminders')} />
        <button className="tile" onClick={() => go('meetings')}><ListVideo size={18} aria-hidden="true" /><small>Last 7 days</small><b>{week.length}</b><span>{week.length === 1 ? 'meeting' : 'meetings'}</span></button>
        <button className="tile" onClick={() => go('meetings')}><Clock size={18} aria-hidden="true" /><small>Recorded in total</small><b>{duration(sum(meetings, (m) => m.duration))}</b><span>{meetings.length} {meetings.length === 1 ? 'recording' : 'recordings'}</span></button>
      </section>
      {addLink && <Waiting add={addLink} />}
      {prompts && steps.some(([, , done]) => !done) && (
        <section className="card">
          <h2>First steps</h2>
          <ol className="steps">
            {steps.map(([name, why, done, act], i) => {
              const now = !done && steps.findIndex((s) => !s[2]) === i
              return (
                <li key={name} className={done ? 'done' : now ? 'now' : undefined}>
                  <span className="step-mark" aria-hidden="true">{done ? <Check size={15} /> : i + 1}</span>
                  <span><b>{name}</b><small>{done ? 'Done' : why}</small></span>
                  {now && act && <button className="btn small" onClick={act}>{['Log in', 'Add a file', 'Open meeting', 'New prompt'][i]}</button>}
                </li>
              )
            })}
          </ol>
        </section>
      )}
      {meetings.length === 0 ? <Empty record={record} /> : (
        <>
          <div className="home">
            <section className="card flush">
              <div className="card-head"><h2>Recent meetings</h2><button className="btn plain small" onClick={() => go('meetings')}>See all</button></div>
              <MeetingTable meetings={meetings.slice(0, 6)} open={open} withDate />
            </section>
            <section className="card">
              <div className="card-top"><h2>Your open tasks</h2>{tasks.length > 0 && <button className="btn plain small" onClick={() => go('tasks')}>See all</button>}</div>
              {mine.length ? <ul className="decisions first">{mine.slice(0, 5).map((t) => <TaskItem key={`${t.meetingId}${t.id}`} t={t} open={open} cross short />)}</ul>
                : <p className="muted">{tasks.length ? 'Nothing for you. Others have open tasks.' : 'Tasks from your calls appear here.'}</p>}
            </section>
          </div>
          <Chart meetings={meetings} today={today} />
          <p className="muted">
            {meetings.length} {meetings.length === 1 ? 'recording' : 'recordings'}, {duration(sum(meetings, (m) => m.duration))} in total, {size(sum(meetings, (m) => m.audioBytes))} on this {device()}.
          </p>
        </>
      )}
    </>
  )
}

function Chart({ meetings, today }: { meetings: MeetingRow[]; today: number }) {
  const days = Array.from({ length: DAYS }, (_, i) => {
    const d = new Date(today)
    d.setDate(d.getDate() - (DAYS - 1 - i))
    const list = meetings.filter((m) => dayStart(m.startedAt) === d.getTime())
    return { date: d, seconds: list.reduce((t, m) => t + m.duration, 0) }
  })
  const max = Math.max(...days.map((d) => d.seconds))
  if (!max) return null
  return (
    <section className="card">
      <h2>Time recorded each day</h2>
      <p className="muted">Last {DAYS} days. The tallest bar is {duration(max)}.</p>
      <ol className="chart">
        {days.map(({ date, seconds }) => {
          const label = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
          return (
            <li key={label} title={`${label}: ${duration(seconds)}`} aria-label={`${label}: ${duration(seconds)}`}>
              <span className="bar" style={{ height: `${(seconds / max) * 100}%` }} />
              <small aria-hidden="true">{date.getDate()}</small>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
