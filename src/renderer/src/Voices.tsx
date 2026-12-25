import { Pencil, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { saidName, speakerKey, speakers } from '../../shared/speakers'
import type { MeetingView } from '../../shared/types'
import { errorText, time } from './hooks'

/** Who spoke and when: one lane for each person. A click on a lane plays from there. */
export function Voices({ meeting: m, now, voicesOn, textOn, play, openSettings, openPlans }: {
  meeting: MeetingView; now: number; voicesOn: boolean; textOn: boolean; play?: (seconds: number) => void; openSettings: () => void; openPlans: () => void
}) {
  const [edit, setEdit] = useState<{ key: string; name: string } | null>(null)
  const [asking, setAsking] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [refused, setRefused] = useState<string[]>([])
  const [error, setError] = useState('')
  const list = useMemo(() => speakers(m), [m])
  const length = m.duration || m.segments.at(-1)?.end || 1
  const total = list.reduce((t, s) => t + s.seconds, 0) || 1
  if (!m.segments.length) return null
  const save = (key: string, name: string): void => {
    setEdit(null)
    void window.recall.nameSpeaker(m.id, key, name)
  }
  const solo = m.consent.basis === 'solo'
  const job = m.voicesJob
  const canSplit = m.status === 'done' && !m.pending.length && !m.voicesAt && m.segments.some((s) => s.source === 'them' && !s.speaker)
  return (
    <div className="voices">
      <ul>
        {list.map(({ key, name, seconds }, i) => {
          const guess = key !== 'you' && !m.speakers?.[key] && !refused.includes(key) ? saidName(m, key) : null
          return (
            <li key={key}>
              {edit?.key === key ? (
                <form onSubmit={(e) => { e.preventDefault(); save(key, edit.name) }}>
                  <input autoFocus aria-label={`Name of ${name ?? 'the speaker'}`} placeholder="Name" maxLength={40} value={edit.name} onChange={(e) => setEdit({ key, name: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && setEdit(null)} />
                  <button className="btn small">Save</button>
                </form>
              ) : key === 'you' ? <span className="voice-name"><i className={`v${i % 6}`} />You</span> : (
                <button className="voice-name" title="Give this speaker a name" aria-label={`Name ${name ?? 'the speaker'}`} onClick={() => setEdit({ key, name: m.speakers?.[key] ?? '' })}>
                  <i className={`v${i % 6}`} /><span>{name ?? 'Add a name'}</span><Pencil size={13} aria-hidden="true" />
                </button>
              )}
              <div
                className={`lane${play ? ' on' : ''}`}
                aria-hidden="true"
                onClick={(e) => {
                  const b = e.currentTarget.getBoundingClientRect()
                  play?.(((e.clientX - b.left) / b.width) * length)
                }}
              >
                {m.segments.filter((s) => speakerKey(s) === key).map((s) => (
                  <span key={`${s.source}${s.start}`} className={`v${i % 6}`} style={{ left: `${(s.start / length) * 100}%`, width: `${((s.end - s.start) / length) * 100}%` }} />
                ))}
                {now > 0 && <b style={{ left: `${Math.min(100, (now / length) * 100)}%` }} />}
              </div>
              <small>{Math.round((seconds / total) * 100)}%</small>
              {guess && !edit && (
                <p className="guess">
                  They said "{guess}". Is this {guess}? <button className="link" onClick={() => save(key, guess)}>Yes, use it</button> <button className="link" onClick={() => setRefused([...refused, key])}>No</button>
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {job?.state === 'working' || job?.state === 'queued' ? <p className="notice" role="status">Separating the voices. You can keep working.</p>
        : job?.state === 'waiting' ? <p className="notice" role="status">ElevenLabs is not available. This continues by itself at {time(job.until)} if RecallMeet stays open.</p>
        : canSplit && play && !asking && (
          <>
            {job?.state === 'stopped' && <p className="error" role="alert">{job.error}</p>}
            <button className="btn plain small" onClick={() => setAsking(true)}><Users size={15} aria-hidden="true" /> {solo ? 'Separate the voices' : 'Separate the other voices'}</button>
          </>
        )}
      {asking && canSplit && !job?.state.match(/working|queued|waiting/) && (
        <div className="notice tall">
          {!voicesOn || !textOn ? (
            <>
              <p>{textOn ? 'Telling voices apart comes with a paid plan. You can also choose the speaker of each line by hand, for free.' : 'Turn on text in Settings first.'}</p>
              <div className="actions"><button className="btn small" onClick={textOn ? openPlans : openSettings}>{textOn ? 'See plans' : 'Open settings'}</button><button className="btn plain small" onClick={() => setAsking(false)}>Close</button></div>
            </>
          ) : (
            <>
              <p><b>The sound of this recording goes to ElevenLabs.</b> It finds out which lines belong to the same person. On its free plan ElevenLabs may keep the sound, so do not use this for confidential meetings.</p>
              {!solo && <label className="check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>Everyone in this meeting agreed to that</span></label>}
              {error && <p className="error" role="alert">{error}</p>}
              <div className="actions">
                <button className="btn small" disabled={!solo && !agreed} onClick={() => window.recall.separateVoices(m.id, true).then(() => setAsking(false), (e: unknown) => setError(errorText(e)))}>Send and separate</button>
                <button className="btn plain small" onClick={() => setAsking(false)}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
