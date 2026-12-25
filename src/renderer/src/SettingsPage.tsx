import { useState } from 'react'
import { AccountCard } from './AccountCard'
import { here } from './hooks'
import { BackupCard } from './BackupCard'
import type { Account, KeyFrom, Language, Service, Settings } from '../../shared/types'

export function SettingsPage({ settings: s, save, keyFrom, voiceKey, keyChanged, account, setKeep }: { voiceKey: KeyFrom; setKeep: (days: number) => void; settings: Settings; save: (p: Partial<Settings>) => void; keyFrom: KeyFrom; keyChanged: () => void; account: Account | null }) {
  const phone = here() === 'phone'
  return (
    <>
      <h1>Settings</h1>
      {account && <AccountCard account={account} />}
      {!phone && <fieldset className="card">
        <legend>When a Meet, Teams or Zoom call starts</legend>
        <label className="check">
          <input type="radio" name="mode" checked={s.autoMode === 'ask'} onChange={() => save({ autoMode: 'ask' })} />
          <span><b>Ask me each time</b><small>One click to record, after everyone has agreed. Best for most people.</small></span>
        </label>
        <label className="check">
          <input type="radio" name="mode" checked={s.autoMode === 'auto'} onChange={() => save({ autoMode: 'auto', standingConsentAt: Date.now() })} />
          <span><b>Record by itself</b><small>Choose this only if everyone in your meetings has already agreed, for example through a company policy. By choosing it, you confirm this.</small></span>
        </label>
        <label className="check">
          <input type="radio" name="mode" checked={s.autoMode === 'off'} onChange={() => save({ autoMode: 'off' })} />
          <span><b>Do nothing</b><small>You press Record yourself.</small></span>
        </label>
      </fieldset>}
      <fieldset className="card">
        <legend>Recording</legend>
        {!phone && <>
        <label className="check">
          <input type="checkbox" checked={s.recordMic} onChange={(e) => save({ recordMic: e.target.checked })} />
          <span><b>Record my voice in meetings</b><small>Used from the next recording. Your voice is never recorded for videos.</small></span>
        </label>
        <label className="check">
          <input type="checkbox" checked={s.openAtLogin} onChange={(e) => save({ openAtLogin: e.target.checked })} />
          <span><b>Start with the laptop</b><small>Works once the app is installed. It waits near the clock.</small></span>
        </label>
        </>}
        <label className="field">
          <span><b>Remove old sound</b><small>Only the sound, and only when the meeting has a complete transcript. Transcripts and decisions stay. Sound is also made about 10 times smaller by itself once the text is ready.</small></span>
          <select value={s.keepSoundDays} onChange={(e) => setKeep(Number(e.target.value))}>
            <option value={0}>Never</option>
            <option value={7}>After 7 days</option>
            <option value={30}>After 30 days</option>
            <option value={90}>After 90 days</option>
          </select>
        </label>
      </fieldset>
      <fieldset className="card">
        <legend>Text</legend>
        <label className="check">
          <input type="checkbox" checked={s.makeText} onChange={(e) => save({ makeText: e.target.checked })} />
          <span><b>Turn speech into text</b><small>Speech goes through our server to Groq, an online service, to make the text. With your own key it goes to Groq directly. The text of a call is then sent there again to find decisions and tasks. When you ask something, the lines that fit your question are sent too. Silence is not sent. When this is off, no sound and no text is sent for this.</small></span>
        </label>
        <label className="field">
          <span><b>Language</b><small>Keep "Find by itself" for Hinglish. Choose English only if nobody speaks Hindi: it can turn "not confirmed" into "confirmed".</small></span>
          <select value={s.language} onChange={(e) => save({ language: e.target.value as Language })}>
            <option value="auto">Find by itself</option>
            <option value="hi">Hindi</option>
            <option value="en">English</option>
          </select>
        </label>
        <details open={keyFrom === 'saved' || !account?.available}>
          <summary>Use my own Groq key</summary>
          <p className="muted">Not needed when you are logged in. With your own free key you do not share the daily limit with others.</p>
          <KeyField service="groq" from={keyFrom} changed={keyChanged} />
        </details>
      </fieldset>
      <fieldset className="card">
        <legend>Voices</legend>
        <p className="muted">Optional. Tells several people on the other side apart. Nothing is sent until you press "Separate" on a meeting.</p>
        <KeyField service="elevenlabs" from={voiceKey} changed={keyChanged} />
      </fieldset>
      {!phone && <><BackupCard />
      <p className="muted">Closing the window keeps RecallMeet running near the clock. To close it fully, right-click its icon there and choose Quit.</p></>}
    </>
  )
}

const KEY = { groq: ['Groq key', 'console.groq.com'], elevenlabs: ['ElevenLabs key', 'elevenlabs.io (it needs only Speech to Text)'] } as const

function KeyField({ service, from, changed }: { service: Service; from: KeyFrom; changed: () => void }) {
  const [name, site] = KEY[service]
  const id = `${service}-key`
  const [value, setValue] = useState('')
  const [state, setState] = useState<'idle' | 'checking' | { error: string }>('idle')
  const save = async (): Promise<void> => {
    setState('checking')
    try {
      await window.recall.saveKey(value, service)
      setValue('')
      setState('idle')
      changed()
    } catch (e) {
      // Electron puts its own words before the message.
      setState({ error: (e as Error).message.replace(/^.*?Error: /, '') })
    }
  }
  if (from === 'saved') {
    return (
      <div className="field">
        <span><b>{name}</b><small>Saved on this {here()}, encrypted.</small></span>
        <button className="btn plain small" onClick={() => void window.recall.removeKey(service).then(changed)}>Remove key</button>
      </div>
    )
  }
  return (
    <form
      className="field"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <label htmlFor={id}>
        <b>{name}</b>
        <small>{from === 'env' ? 'Using the key from the .env file. You can save another one here.' : `Get a free key at ${site}, then paste it here. It is stored encrypted on this ${here()}.`}</small>
      </label>
      <div className="actions">
        <input id={id} type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} />
        <button className="btn small" disabled={!value.trim() || state === 'checking'}>{state === 'checking' ? 'Checking' : 'Save key'}</button>
      </div>
      {typeof state === 'object' && <p className="error" role="alert">{state.error}</p>}
    </form>
  )
}
