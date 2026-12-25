import { Copy, Eye, Hand, Lock, Mic, Trash2, Users, Video, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { device, here } from './hooks'
import mark from './assets/mark.png'
import name from './assets/name.png'
import { Wave } from './Wave'

export function Welcome({ onAccept }: { onAccept: (auto: boolean) => void }) {
  const phone = here() === 'phone'
  // Nothing is chosen for the user: recording by itself is also a promise that everyone agreed.
  const [auto, setAuto] = useState<boolean | null>(phone ? false : null)
  const rules = [
    [Users, 'Ask everyone first', "Recording people without their agreement can be against the law and your company's rules."],
    [Eye, 'You always see it', phone ? 'The top of the app shows that it records, with a Stop button.' : 'A small box stays on screen while recording, with a Stop button.'],
    [Trash2, 'If someone says no', 'Press "Someone objected". It stops and deletes the recording.'],
    [Lock, `Recordings are saved on this ${device()}`, `They are encrypted here. If you log in, the speech goes through our server to Groq, an online service, to make text and find decisions, and transcripts are saved on our server. Our server does not keep the sound.`]
  ] as const
  return (
    <div className="welcome">
      <div className="welcome-brand">
        <div className="welcome-logo"><img src={mark} alt="" /><img src={name} alt="RecallMeet" /></div>
        <div className="welcome-say">
          <h1>Remember every meeting</h1>
          <p>RecallMeet records your meetings, classes and videos, so you can go back to what was really said.</p>
        </div>
        <Wave />
      </div>
      <div className="welcome-text">
        <h2>Before you record</h2>
        <ul>{rules.map(([Icon, title, why]) => <li key={title}><span><Icon size={20} aria-hidden="true" /></span><div><b>{title}</b><p>{why}</p></div></li>)}</ul>
        {!phone && <>
          <h2 id="auto-title">When a Meet, Teams or Zoom call starts</h2>
          <div className="kinds" role="radiogroup" aria-labelledby="auto-title">
            <label className="kind">
              <input type="radio" name="auto" checked={auto === true} onChange={() => setAuto(true)} />
              <Zap size={20} aria-hidden="true" />
              <span><b>Record by itself</b><small>Starts and stops with the call. I confirm that everyone in my meetings has agreed to this.</small></span>
            </label>
            <label className="kind">
              <input type="radio" name="auto" checked={auto === false} onChange={() => setAuto(false)} />
              <Hand size={20} aria-hidden="true" />
              <span><b>Ask me each time</b><small>A small box appears. One click records.</small></span>
            </label>
          </div>
          <p className="muted">RecallMeet then starts with the laptop and waits near the clock. You can change both in Settings.</p>
        </>}
        <button className="btn yellow" disabled={auto === null} onClick={() => onAccept(auto === true)}>I understand, continue</button>
      </div>
    </div>
  )
}

export function ConsentDialog({ app, close }: { app: string | null; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [kind, setKind] = useState<'everyone' | 'solo'>('everyone')
  const [agreed, setAgreed] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => ref.current?.showModal(), [])
  const phone = here() === 'phone'
  const ready = kind === 'solo' || agreed
  return (
    <dialog ref={ref} onClose={close} aria-labelledby="consent-title">
      <h2 id="consent-title">What are you recording?</h2>
      <div className="kinds" role="radiogroup" aria-labelledby="consent-title">
        <label className="kind">
          <input type="radio" name="kind" checked={kind === 'everyone'} onChange={() => setKind('everyone')} />
          <Users size={20} aria-hidden="true" />
          <span><b>{app ? `${app} meeting` : phone ? 'A class or meeting' : 'A meeting or class'}</b><small>Other people are speaking</small></span>
        </label>
        <label className="kind">
          <input type="radio" name="kind" checked={kind === 'solo'} onChange={() => setKind('solo')} />
          {phone ? <Mic size={20} aria-hidden="true" /> : <Video size={20} aria-hidden="true" />}
          <span>{phone ? <><b>Only my voice</b><small>A voice note</small></> : <><b>A video</b><small>YouTube, a lecture. Your mic stays off</small></>}</span>
        </label>
      </div>
      {kind === 'everyone' && (
        <div className="consent">
          <p>{phone ? 'Ask everyone in the room before you start. A class may need the teacher\'s and the school\'s permission.' : 'Ask in the meeting chat, and wait for the replies.'}</p>
          <button className="btn plain" onClick={() => void window.recall.copyNotice().then(() => setCopied(true))}>
            <Copy size={15} aria-hidden="true" /> {copied ? phone ? 'Copied. Paste it in your group' : 'Copied. Paste it in the meeting chat' : 'Copy message'}
          </button>
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>I told everyone, and everyone agreed to be recorded.</span>
          </label>
        </div>
      )}
      {phone && <p className="muted">This records the room through the microphone. Phones do not let an app hear a Meet, Zoom or WhatsApp call; use "Link" at the top for those. Keep RecallMeet open while it records.</p>}
      <div className="actions end">
        <button className="btn plain" onClick={close}>Cancel</button>
        <button className="btn yellow" disabled={!ready} onClick={() => void window.recall.start(kind).finally(close)}>Start recording</button>
      </div>
    </dialog>
  )
}
