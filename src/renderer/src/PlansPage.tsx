import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Account, Plan, Settings } from '../../shared/types'
import { DAYS, FREE_DAY, needsPlan, OFFERS, TRIAL_DAYS } from '../../shared/tiers'
import { here, plain } from './hooks'

const day = (t: number): string => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
const rupees = (paise: number): string => `₹${(paise / 100).toLocaleString('en-IN')}`
const WHY = {
  trial: [`Your ${TRIAL_DAYS} free days are over`, 'Recording still works, and everything you made stays here. For new text, decisions, tasks and questions, choose a plan.'],
  today: ['Your free limit for today is used up', 'It is new at midnight. To go on now, choose a plan. Recording still works.'],
  plan: ['Your plan is used up', 'To go on, add more days or take the bigger plan. Recording still works.'],
  off: ['Your paid plan is not switched on here', 'Tick the box below, and new text and AI use it on this device.']
}
const FREE = ['Records calls, videos and files', 'Text, decisions, tasks and questions', `For ${TRIAL_DAYS} days, up to ${FREE_DAY.seconds / 60} minutes of speech and ${FREE_DAY.requests} AI requests a day, shared limits`, 'Recordings are saved encrypted on your device']

export function PlansPage({ account, plan, settings: s, save, openSettings, buying, getApp }: { account: Account | null; plan: Plan | null; settings: Settings; save: (p: Partial<Settings>) => void; openSettings: () => void; /** A payment page was opened. What to do after the payment is decided outside this page. */ buying: () => void; /** Only on the website. */ getApp?: () => void }) {
  const [waiting, setWaiting] = useState<{ id: string; before: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const now = JSON.stringify([plan?.pro?.until, plan?.pro?.seconds])
  useEffect(() => void window.recall.getPlan(true).catch(() => {}), [])
  // The payment happens in the browser, so the server is asked until it is there.
  useEffect(() => {
    if (!waiting) return
    if (waiting.before !== now) return setWaiting(null)
    const t = setInterval(() => void window.recall.getPlan(true).catch(() => {}), 5000)
    const stop = setTimeout(() => setWaiting(null), 60 * 60_000)
    return () => {
      clearInterval(t)
      clearTimeout(stop)
    }
  }, [waiting, now])
  const buy = async (id: string): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.recall.buyPlan(id)
      buying()
      setWaiting({ id, before: now })
    } catch (e) {
      setError(plain(e))
    }
    setBusy(false)
  }
  const pro = plan?.pro
  const loggedOut = !!account?.available && !account.user
  // The phone app may not sell plans. The website may.
  const need = account?.user ? needsPlan(plan, s.usePro) : null
  const freeUntil = plan?.free?.until
  const phone = here() === 'phone' && !getApp
  return (
    <>
      <h1>Plans</h1>
      {need && <div className="notice" role="status"><b>{WHY[need][0]}</b><p>{phone && need !== 'off' ? 'Recording still works, and everything you made stays here.' : WHY[need][1]}</p></div>}
      {pro && (
        <section className="card">
          <h2>You have {pro.name} until {day(pro.until)}</h2>
          <div className="usage">
            <label>Speech left: {(pro.secondsLeft / 3600).toFixed(1)} of {Math.round(pro.seconds / 3600)} hours <progress max={pro.seconds} value={pro.secondsLeft} /></label>
            <label>AI requests left: {pro.requestsLeft} of {pro.requests} <progress max={pro.requests} value={pro.requestsLeft} /></label>
          </div>
          {getApp && <p className="notice">Your plan also works in the Windows app, with the same login. <button className="btn plain small" onClick={getApp}>Get the app</button></p>}
          <label className="check">
            <input type="checkbox" checked={s.usePro} onChange={(e) => save({ usePro: e.target.checked })} />
            <span><b>Use {pro.name} for speech and AI</b><small>Sound and text then go through our server to {plan.services.join(' and ')}. Our server does not keep the sound. ElevenLabs may keep it for a time. "Copy message" names these services, so people in your meetings know.</small></span>
          </label>
        </section>
      )}
      {!pro && plan?.free && need !== 'trial' && (
        <section className="card">
          <h2>Free, left for today</h2>
          <div className="usage">
            <label>Speech: {Math.floor(plan.free.secondsLeft / 60)} of {Math.round(plan.free.seconds / 60)} minutes <progress max={plan.free.seconds} value={plan.free.secondsLeft} /></label>
            <label>AI requests: {plan.free.requestsLeft} of {plan.free.requests} <progress max={plan.free.requests} value={plan.free.requestsLeft} /></label>
          </div>
          <p className="muted">{freeUntil ? `Free until ${day(freeUntil)}. ` : ''}New every day at midnight. All free users share one service, so it can be full earlier.</p>
        </section>
      )}
      {!phone && <><div className="plans">
        <section className="card plan">
          <h2>Free</h2>
          <p className="price"><b>₹0</b></p>
          <ul>{FREE.map((x) => <li key={x}><Check size={17} aria-hidden="true" />{x}</li>)}</ul>
          {!pro && <p className="muted">{need === 'trial' ? 'Your free days are over.' : 'You use this now.'}</p>}
        </section>
        {(plan?.tiers ?? OFFERS).map((t) => (
          <section key={t.id} className="card plan">
            <h2>{t.name}</h2>
            <p className="price"><b>{rupees(t.price)}</b> per month</p>
            <ul>
              {[`${t.hours} hours of speech to text, better with Hinglish`, `${t.questions.toLocaleString('en-IN')} AI requests`, `${t.bot} hours of notetaker for calls on your phone`, 'Tells the voices in a meeting apart'].map((x) => <li key={x}><Check size={17} aria-hidden="true" />{x}</li>)}
            </ul>
            <button className="btn yellow" disabled={!loggedOut && (!plan?.canBuy || busy || !!waiting)} onClick={() => (loggedOut ? openSettings() : void buy(t.id))}>{waiting?.id === t.id ? 'Waiting for the payment' : pro?.name === t.name ? `Add ${plan!.days} days` : loggedOut ? `Log in to get ${t.name}` : `Get ${t.name}`}</button>
          </section>
        ))}
      </div>
      {waiting && <p className="notice" role="status">Pay on the Razorpay page in your browser. This page changes by itself a few seconds later. <button className="btn plain small" onClick={() => setWaiting(null)}>Stop waiting</button></p>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted">
        One month is {plan?.days ?? DAYS} days. It does not renew by itself, so nothing is taken again without you. The same plan again is added at the end; a bigger plan starts at once.
        {' '}With a paid plan, sound and text go through our server to {(plan?.services ?? ['ElevenLabs', 'Groq']).join(' and ')}. Buying switches this on; you can switch it off here.
        {plan && !plan.canBuy ? ' Payment is not set up on this server yet.' : plan?.test ? ' Test mode: no real money is taken.' : ''}
      </p></>}
      {phone && !pro && <p className="card">{loggedOut ? `Log in under Settings. Text and AI are then free for ${TRIAL_DAYS} days, up to a daily limit.` : need === 'trial' ? 'A plan of your account works on this phone too.' : 'You use the free version. A plan of your account works on this phone too.'}</p>}
      {plan || loggedOut ? null : !account?.available ? <p className="notice">Paid plans are not available in this version yet.</p>
        : <p className="notice">The plans could not be read from the server. Check your internet connection.</p>}
    </>
  )
}
