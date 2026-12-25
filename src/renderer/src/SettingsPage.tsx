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
          <span><b>Turn speech into text</b><small>Speech goes through our server to Groq, an online service, to make the text. The text of a call is then sent there again to find decisions and tasks. When you ask something, the lines that fit your question are sent too. Silence is not sent. When this is off, no sound and no text is sent for this.</small></span>
        </label>
        <label className="field">
          <span><b>Language</b><small>Keep "Find by itself" for Hinglish. Choose English only if nobody speaks Hindi: it can turn "not confirmed" into "confirmed".</small></span>
          <select value={s.language} onChange={(e) => save({ language: e.target.value as Language })}>
            <option value="auto">Find by itself</option>
            <option value="hi">Hindi</option>
            <option value="en">English</option>
          </select>
        </label>
        {keyFrom === 'saved' && <SavedKey service="groq" changed={keyChanged} />}
        {voiceKey === 'saved' && <SavedKey service="elevenlabs" changed={keyChanged} />}
      </fieldset>
      {!phone && <><BackupCard />
      <p className="muted">Closing the window keeps RecallMeet running near the clock. To close it fully, right-click its icon there and choose Quit.</p></>}
    </>
  )
}

/** Old versions asked for keys. Nobody has to add one now, but one saved then can still be removed. */
function SavedKey({ service, changed }: { service: Service; changed: () => void }) {
  return (
    <div className="field">
      <span><b>{service === 'groq' ? 'Groq key' : 'ElevenLabs key'}</b><small>Saved by an older version, encrypted. It is no longer needed after you log in.</small></span>
      <button className="btn plain small" onClick={() => void window.recall.removeKey(service).then(changed)}>Remove key</button>
    </div>
  )
}
