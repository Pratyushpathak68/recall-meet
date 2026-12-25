import { useState } from 'react'
import type { Account } from '../../shared/types'
import { device, plain, time } from './hooks'

export function AccountCard({ account: a }: { account: Account }) {
  const [mode, setMode] = useState<'login' | 'register' | 'delete'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async (act: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await act()
      setPassword('')
      setMode('login')
    } catch (e) {
      setError(plain(e))
    }
    setBusy(false)
  }
  const signedIn = a.user && a.state !== 'login'
  const passwordField = (label: string, kind: string) => (
    <label>{label} <input type="password" required autoComplete={kind} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
  )
  return (
    <section className="card">
      <h2>Account</h2>
      {!a.available ? <p className="muted">Login is not available in this version yet. Everything works without it, on this {device()} only.</p> : signedIn ? (
        <>
          <p><b>{a.user!.name}</b>, {a.user!.email}</p>
          <p className={a.state === 'error' ? 'error' : 'muted'} role="status">
            {a.state === 'saving' ? 'Saving your transcripts online.'
              : a.state === 'offline' ? 'The server cannot be reached. Everything is safe here and goes up later by itself.'
              : a.state === 'error' ? a.error
              : a.savedAt ? `Transcripts were saved online at ${time(a.savedAt)}.` : 'Waiting to save.'}
            {' '}Sound stays on the device that recorded it.
          </p>
          {mode === 'delete' ? (
            <form className="login" onSubmit={(e) => { e.preventDefault(); void go(() => window.recall.deleteAccount(password)) }}>
              <p>This deletes your account and all transcripts saved online. Meetings on this {device()} stay. Pro days that are left are lost. {a.user!.google ? 'Type your email to confirm.' : 'Type your password to confirm.'}</p>
              {a.user!.google ? <label>Email <input required autoComplete="off" maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} /></label> : passwordField('Password', 'current-password')}
              <div className="actions">
                <button className="btn danger" disabled={busy}>Delete my account</button>
                <button type="button" className="btn plain" onClick={() => { setMode('login'); setPassword(''); setError('') }}>Cancel</button>
              </div>
            </form>
          ) : (
            <div className="actions">
              <button className="btn small" disabled={a.state === 'saving'} onClick={() => void window.recall.syncNow()}>Save now</button>
              <button className="btn plain small" disabled={busy} onClick={() => void go(() => window.recall.logout())}>Log out</button>
              <button className="btn danger small" onClick={() => setMode('delete')}>Delete account</button>
            </div>
          )}
        </>
      ) : (
        <form
          className="login"
          onSubmit={(e) => {
            e.preventDefault()
            void go(() => (mode === 'register' ? window.recall.register(name, email, password) : window.recall.login(email, password)))
          }}
        >
          <p>{a.user ? 'Please log in again to keep saving online.' : `Log in to open your transcripts on your laptop and your phone. Transcripts already on this ${device()} are then saved to your account too, encrypted, except those marked "Keep only on this ${device()}".`}</p>
          <button type="button" className="btn plain google" disabled={busy} onClick={() => void go(() => window.recall.signInGoogle())}><GoogleMark /> {busy ? 'Please wait' : 'Continue with Google'}</button>
          <p className="or"><span>or with email</span></p>
          {mode === 'register' && <label>Name <input required autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>}
          <label>Email <input type="email" required autoComplete="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          {passwordField(mode === 'register' ? 'Password (10 or more)' : 'Password', mode === 'register' ? 'new-password' : 'current-password')}
          {mode === 'register' && <p className="muted">Keep your password safe. There is no reset by email yet.</p>}
          <div className="actions">
            <button className="btn" disabled={busy}>{busy ? 'Please wait' : mode === 'register' ? 'Create account' : 'Log in'}</button>
            <button type="button" className="btn plain" onClick={() => { setMode(mode === 'register' ? 'login' : 'register'); setError('') }}>{mode === 'register' ? 'I have an account' : 'New here'}</button>
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}

/** Google's own mark, in its own colours, as Google asks for. */
const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
)
