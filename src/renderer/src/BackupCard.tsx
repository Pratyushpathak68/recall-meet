import { useState } from 'react'
import { plain } from './hooks'

const meetings = (n: number): string => `${n} ${n === 1 ? 'meeting' : 'meetings'}`

export function BackupCard() {
  const [mode, setMode] = useState<'save' | 'restore' | null>(null)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [sound, setSound] = useState(true)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const go = async (): Promise<void> => {
    if (mode === 'save' && password !== again) return setResult({ ok: false, text: 'The two passwords are not the same.' })
    setBusy(true)
    setResult(null)
    try {
      let text = ''
      if (mode === 'save') {
        const n = await window.recall.saveBackup(password, sound)
        if (n !== null) text = `Saved ${meetings(n)}. Keep the file and the password in different places.`
      } else {
        const r = await window.recall.restoreBackup(password)
        if (r) text = `Added ${meetings(r.added)}.${r.already ? ` ${meetings(r.already)} already here did not change.` : ''}`
      }
      if (text) {
        setResult({ ok: true, text })
        setMode(null)
        setPassword('')
        setAgain('')
      }
    } catch (e) {
      setResult({ ok: false, text: plain(e) })
    }
    setBusy(false)
  }
  const open = (m: typeof mode): void => {
    setMode(m)
    setPassword('')
    setAgain('')
    setResult(null)
  }
  return (
    <section className="card">
      <h2>Backup</h2>
      <p className="muted">Your recordings and transcripts are encrypted on this laptop, for your Windows user only. If Windows is installed again or the laptop is lost, only a backup or your online account can bring them back.</p>
      {mode ? (
        <form className="login" onSubmit={(e) => { e.preventDefault(); void go() }}>
          <p>{mode === 'save' ? 'Choose a password for the backup file. Nobody can open it without the password, not even us.' : 'Type the password of the backup, then choose the file. Meetings that are already here do not change.'}</p>
          <label>Password <input type="password" required minLength={mode === 'save' ? 10 : 1} maxLength={200} autoComplete={mode === 'save' ? 'new-password' : 'off'} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          {mode === 'save' && <label>Password again <input type="password" required maxLength={200} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>}
          {mode === 'save' && <label className="check"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /><span>With the sound (about 10 MB for one hour)</span></label>}
          <div className="actions">
            <button className="btn" disabled={busy}>{busy ? 'Please wait' : mode === 'save' ? 'Choose where to save' : 'Choose the file'}</button>
            <button type="button" className="btn plain" disabled={busy} onClick={() => open(null)}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button className="btn small" onClick={() => open('save')}>Save a backup</button>
          <button className="btn plain small" onClick={() => open('restore')}>Restore a backup</button>
        </div>
      )}
      {result && <p className={result.ok ? 'notice' : 'error'} role={result.ok ? 'status' : 'alert'}>{result.text}</p>}
    </section>
  )
}
