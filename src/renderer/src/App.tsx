import { Bell, Bookmark, Circle, Crown, Download, Ellipsis, LayoutDashboard, Link2, ListChecks, ListVideo, MessageCircleQuestion, Scale, Search, Settings as Gear, Square, Upload } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import mark from './assets/mark.png'
import name from './assets/name.png'
import { needsPlan } from '../../shared/tiers'
import type { Account, KeyFrom, MeetingRow, Plan, Settings, TaskView } from '../../shared/types'
import { AskPage } from './Ask'
import { ConsentDialog, Welcome } from './Consent'
import { Dashboard } from './Dashboard'
import { DecisionsPage } from './Decisions'
import { DownloadPage } from './DownloadPage'
import { clock, useElapsed, useLive, useSmall } from './hooks'
import { MeetingPage, Meetings } from './Meetings'
import { AfterMeeting, Remind, RemindDialog, RemindersPage, type Ask } from './Reminders'
import { TasksPage } from './Tasks'
import { useDrop } from './useDrop'
import { UploadDialog } from './UploadDialog'
import { SendDialog } from './Notetaker'
import { PlansPage } from './PlansPage'
import { PromptsPage } from './PromptsPage'
import { SettingsPage } from './SettingsPage'

type Page = 'dashboard' | 'meetings' | 'ask' | 'tasks' | 'reminders' | 'decisions' | 'prompts' | 'plans' | 'download' | 'settings'
const NAV = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['meetings', 'Meetings', ListVideo],
  ['ask', 'Ask', MessageCircleQuestion],
  ['tasks', 'Tasks', ListChecks],
  ['reminders', 'Reminders', Bell],
  ['decisions', 'Decisions', Scale],
  ['prompts', 'My prompts', Bookmark],
  ['plans', 'Plans', Crown],
  ['download', 'Get the app', Download],
  ['settings', 'Settings', Gear]
] as const

/** Remembers an opened payment page, so the payment is noticed on any page and after a reload. */
const BUYING = 'recall-buying'
const period = (p: Plan | null): string => JSON.stringify([p?.pro?.until ?? 0, p?.pro?.seconds ?? 0])

export function App() {
  const live = useLive()
  const small = useSmall()
  useEffect(() => void document.body.classList.toggle('phone', small), [small])
  const seconds = useElapsed(live.startedAt)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [meetings, setMeetings] = useState<MeetingRow[] | null>(null)
  const [page, setPage] = useState<Page>('dashboard')
  const [openId, setOpenId] = useState<string | null>(null)
  /** Where to start playing when a source is opened from another page. */
  const [openAt, setOpenAt] = useState<number | undefined>()
  const [query, setQuery] = useState('')
  const [asking, setAsking] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [keyFrom, setKeyFrom] = useState<KeyFrom>('none')
  const [voiceKey, setVoiceKey] = useState<KeyFrom>('none')
  const [firstQuestion, setFirstQuestion] = useState<string | undefined>()
  const [plan, setPlan] = useState<Plan | null>(null)
  const [ready, setReady] = useState({ text: false, voices: false })
  /** Only on a phone. */
  const [more, setMore] = useState(false)
  const [given, setGiven] = useState<File | null>(null)
  // The dialog takes files itself while it is open.
  const dropping = useDrop(settings?.consentAccepted && !uploading && !asking && !live.recordingId ? (file) => { setGiven(file); setUploading(true) } : null)
  const [sending, setSending] = useState<{ link?: string; title?: string; at?: number } | null>(null)
  const [account, setAccount] = useState<Account | null>(null)

  const refresh = useCallback(() => {
    void window.recall.list().then(setMeetings)
    void window.recall.keyFrom().then(setKeyFrom)
    void window.recall.keyFrom('elevenlabs').then(setVoiceKey)
    void window.recall.getAccount().then(setAccount)
    void window.recall.getPlan().then(setPlan)
    void window.recall.textReady().then(setReady)
  }, [])
  useEffect(() => {
    void window.recall.getSettings().then(setSettings)
    refresh()
    const off = [window.recall.onMeetings(refresh), window.recall.onAskConsent(() => setAsking(true))]
    if (window.recall.phone) off.push(window.recall.phone.onShared(({ file, text }) => {
      if (file) {
        setGiven(file)
        setUploading(true)
      } else if (text) setSending({ link: text })
    }))
    return () => off.forEach((f) => f())
  }, [refresh])

  const me = account?.user?.id
  const site = window.recall.phone?.site
  /** The reason for which the plans already opened. */
  const told = useRef<string | null>(null)
  /** Changes when a payment page is opened. */
  const [buying, setBuying] = useState(0)
  const [bought, setBought] = useState<string | undefined>()
  const show = (p: Page): void => {
    setPage(p)
    setOpenId(null)
    setMore(false)
  }
  // Not in the middle of something.
  const [remind, setRemind] = useState<Ask | null>(null)
  const [mails, setMails] = useState(0)
  /** A meeting that just ended, and then the tasks that were found in it. */
  const [ended, setEnded] = useState<string | null>(null)
  const [after, setAfter] = useState<{ id: string; title: string; tasks: TaskView[] } | null>(null)
  const occupied = !settings?.consentAccepted || !!live.recordingId || asking || uploading || !!sending || !!remind || !!after
  useEffect(() => {
    if (live.recordingId) setEnded(live.recordingId)
  }, [live.recordingId])
  // When its text and tasks are ready, they open by themselves, once.
  useEffect(() => {
    if (!ended || occupied) return
    void window.recall.getMeeting(ended).then(async (m) => {
      if (!m || m.notesJob?.state === 'stopped') return setEnded(null)
      if (m.status !== 'done' || m.pending.length || m.notesState !== 'ready' || m.notesJob) return
      const tasks = (await window.recall.listTasks(ended)).filter((t) => !t.done)
      setEnded(null)
      if (tasks.length) setAfter({ id: ended, title: m.title, tasks })
    })
  }, [ended, occupied, meetings])
  // After a payment: the plan is switched on, as said next to the button, and the website goes to the download.
  const paid = plan?.pro ? period(plan) : null
  useEffect(() => {
    if (!me || occupied) return
    const b = JSON.parse(localStorage.getItem(BUYING) ?? 'null') as { me: string; before: string; at: number } | null
    if (!b || b.me !== me) return
    if (Date.now() - b.at > 86_400_000) return localStorage.removeItem(BUYING)
    if (paid && paid !== b.before) {
      localStorage.removeItem(BUYING)
      // Until the switch is saved, the plan counts as off. That must not open the plans.
      told.current = 'off'
      void window.recall.saveSettings({ usePro: true }).then(setSettings)
      setBought(plan?.pro?.name)
      show(site ? 'download' : 'plans')
      return
    }
    const look = (): void => void window.recall.getPlan(true).catch(() => {})
    addEventListener('focus', look)
    return () => removeEventListener('focus', look)
  }, [me, paid, occupied, buying])
  // When the free limit or the plan ends, the plans open by themselves: once for each reason.
  const need = me && settings?.makeText && keyFrom === 'none' ? needsPlan(plan, settings.usePro) : null
  useEffect(() => {
    if (!need) told.current = null
    if (!need || occupied || told.current === need || localStorage.getItem(BUYING)) return
    told.current = need
    show('plans')
  }, [need, occupied])

  if (!settings || !meetings) return <p className="loading">Opening your meetings...</p>
  const save = (patch: Partial<Settings>): void => void window.recall.saveSettings(patch).then(setSettings)
  if (!settings.consentAccepted) return <Welcome onAccept={(auto) => save({ consentAccepted: true, openAtLogin: true, ...(auto && { autoMode: 'auto', standingConsentAt: Date.now() }) })} />

  const go = (p: Page): void => {
    setPage(p)
    setMore(false)
    setOpenId(null)
    setFirstQuestion(undefined)
  }
  const open = (id: string, at?: number): void => {
    setPage('meetings')
    setOpenId(id)
    setOpenAt(at)
  }
  const meeting = meetings.find((m) => m.id === openId)
  const phone = !!window.recall.phone
  const nav = NAV.filter(([id]) => id !== 'download' || site)
  const first = small ? nav.slice(0, 4) : nav
  const rest = nav.slice(4)
  return (
    <Remind.Provider value={me ? setRemind : null}>
    <div className="app" data-page={meeting ? 'meeting' : page}>
      <aside>
        <div className="brand"><img className="brand-mark" src={mark} alt="" /><img className="brand-name" src={name} alt="RecallMeet" /></div>
        <nav aria-label="Main">
          {first.map(([id, label, Icon]) => (
            <button key={id} className="nav" aria-current={page === id ? 'page' : undefined} aria-label={label} title={label} onClick={() => go(id)}>
              <Icon size={19} aria-hidden="true" /><span>{small && id === 'dashboard' ? 'Home' : label}</span>
            </button>
          ))}
          {small && (
            <button className="nav" aria-expanded={more} aria-current={rest.some(([id]) => id === page) ? 'page' : undefined} onClick={() => setMore(!more)}>
              <Ellipsis size={19} aria-hidden="true" /><span>More</span>
            </button>
          )}
        </nav>
        {more && (
          <div className="more" onClick={() => setMore(false)}>
            {rest.map(([id, label, Icon]) => <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={20} aria-hidden="true" /> {label}</button>)}
          </div>
        )}
      </aside>
      <header>
        {small && <img className="brand-mark" src={mark} alt="RecallMeet" />}
        <label className="search">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search meetings by name"
            aria-label="Search meetings by name"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              go('meetings')
            }}
          />
        </label>
        {live.recordingId ? (
          <div className="live" role="status">
            <span className="dot" /> {live.startedAt ? <button className="link" title="Open the live text" onClick={() => open(live.recordingId!)}>Recording <b>{clock(seconds)}</b></button> : <span>Starting...</span>}
            <button className="btn" onClick={() => window.recall.stop('window')}><Square size={14} fill="currentColor" /> Stop</button>
            <button className="btn danger" onClick={() => window.recall.withdraw()}>Someone objected</button>
          </div>
        ) : (
          <div className="actions">
            {phone && <button className="btn plain" onClick={() => setSending({})}><Link2 size={16} aria-hidden="true" /> Link</button>}
            <button className="btn plain" onClick={() => setUploading(true)}><Upload size={16} aria-hidden="true" /> {small ? 'File' : 'Add a file'}</button>
            <button className="btn yellow" onClick={() => setAsking(true)}><Circle size={14} fill="currentColor" /> Record</button>
          </div>
        )}
      </header>
      <main>
        {live.error && <p className="error" role="alert">{live.error}</p>}
        {page === 'dashboard' && <Dashboard mails={mails} meetings={meetings} textOn={ready.text} needLogin={!!account?.available && !account.user} open={open} go={go} ask={(q) => { go('ask'); setFirstQuestion(q) }} record={() => setAsking(true)} addFile={() => setUploading(true)} addLink={phone ? (link, title, at) => setSending({ link, title, at }) : undefined} />}
        {page === 'meetings' && !meeting && <Meetings meetings={meetings} query={query} open={open} record={() => setAsking(true)} />}
        {page === 'meetings' && meeting && <MeetingPage key={meeting.id} meeting={meeting} settings={settings} textOn={ready.text} signedIn={!!account?.user} at={openAt} open={open} back={() => setOpenId(null)} openSettings={() => go('settings')} managePrompts={() => go('prompts')} voicesOn={ready.voices} openPlans={() => go('plans')} />}
        {page === 'ask' && <AskPage first={firstQuestion} meetings={meetings} textOn={ready.text} open={open} />}
        {page === 'tasks' && <TasksPage meetings={meetings} open={open} />}
        {page === 'reminders' && <RemindersPage version={mails} openSettings={() => go('settings')} />}
        {page === 'prompts' && <PromptsPage meetings={meetings} />}
        {page === 'decisions' && <DecisionsPage meetings={meetings} textOn={ready.text} open={open} />}
        {page === 'plans' && <PlansPage account={account} plan={plan} settings={settings} save={save} openSettings={() => go('settings')} buying={() => { localStorage.setItem(BUYING, JSON.stringify({ me, before: period(plan), at: Date.now() })); setBuying(Date.now()) }} getApp={site && (() => go('download'))} />}
        {page === 'download' && site && <DownloadPage installer={site.installer} bought={bought} />}
        {page === 'settings' && <SettingsPage settings={settings} save={save} setKeep={(days) => void window.recall.setKeepSound(days).then(setSettings)} keyFrom={keyFrom} voiceKey={voiceKey} keyChanged={refresh} account={account} />}
      </main>
      {dropping && <div className="drop"><p><Upload size={30} aria-hidden="true" />Drop the audio or video file here</p></div>}
      {asking && !live.recordingId && <ConsentDialog app={live.suggestion} close={() => setAsking(false)} />}
      {uploading && <UploadDialog key={given?.name} given={given} close={() => { setUploading(false); setGiven(null) }} open={(id) => { setEnded(id); open(id) }} />}
      {sending && <SendDialog key={sending.link} {...sending} account={account} close={() => setSending(null)} openSettings={() => { setSending(null); go('settings') }} />}
      {after && !remind && <AfterMeeting title={after.title} tasks={after.tasks} close={() => setAfter(null)} open={() => { open(after.id); setAfter(null) }} />}
      {remind && <RemindDialog ask={remind} close={() => setRemind(null)} changed={() => setMails((n) => n + 1)} />}
    </div>
    </Remind.Provider>
  )
}
