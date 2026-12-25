import { Copy, Square } from 'lucide-react'
import { useState } from 'react'
import { clock, useElapsed, useLive } from './hooks'

/** The small box that stays above other windows: shows recording, or asks for consent. */
export function Pill() {
  const live = useLive()
  const seconds = useElapsed(live.startedAt)
  const [copied, setCopied] = useState('')
  if (live.recordingId && live.askEnd) {
    return (
      <div className="pill ask" role="alert">
        <b>Is the {live.app} call over?</b>
        <p>Its window is gone, but there is still sound and RecallMeet is still recording.</p>
        <div className="actions">
          <button className="btn yellow small" onClick={() => window.recall.stop('pill')}>Yes, stop</button>
          <button className="btn ghost small" onClick={() => window.recall.keepGoing()}>No, keep recording</button>
        </div>
      </div>
    )
  }
  if (live.recordingId) {
    return (
      <div className="pill" role="status">
        <span className="dot" />
        <button className="pill-link" onClick={() => window.recall.openMain()}>
          {live.startedAt ? <>Recording <b>{clock(seconds)}</b></> : 'Starting...'}
        </button>
        <button className="btn yellow small" onClick={() => window.recall.stop('pill')}><Square size={13} fill="currentColor" /> Stop</button>
      </div>
    )
  }
  if (!live.suggestion) return null
  return (
    <div className="pill ask" role="alert">
      <b>{live.suggestion} call found</b>
      <p>Record only if everyone was told and agreed.</p>
      <button
        className="pill-link copy"
        onClick={() => void window.recall.copyNotice().then(() => setCopied(live.suggestion ?? ''))}
      >
        <Copy size={14} /> {copied === live.suggestion ? 'Copied. Paste it in the meeting chat' : 'Copy a message to ask them'}
      </button>
      <div className="actions">
        <button className="btn yellow small" onClick={() => window.recall.start('everyone')}>Everyone agreed, record</button>
        <button className="btn ghost small" onClick={() => window.recall.dismissSuggestion()}>Do not record</button>
      </div>
    </div>
  )
}
