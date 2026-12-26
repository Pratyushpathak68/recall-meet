import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSmall } from './hooks'

type Offer = Event & { prompt(): Promise<unknown> }
// The browser offers this once, soon after the page opens. So it is caught here, before anyone looks at this page.
let offer: Offer | null = null
const changed = new Set<() => void>()
const keep = (o: Offer | null) => (e: Event): void => {
  if (o === null) offer = null
  else {
    e.preventDefault()
    offer = e as Offer
  }
  changed.forEach((f) => f())
}
addEventListener('beforeinstallprompt', keep({} as Offer))
addEventListener('appinstalled', keep(null))

const List = ({ of }: { of: string[] }) => <ul>{of.map((x) => <li key={x}><Check size={17} aria-hidden="true" />{x}</li>)}</ul>

/** Only on the website. */
export function DownloadPage({ installer, bought }: { installer: string | null; /** The name of the plan that was just paid. */ bought?: string }) {
  const small = useSmall()
  const [, look] = useState(0)
  useEffect(() => {
    const f = (): void => look((n) => n + 1)
    changed.add(f)
    return () => void changed.delete(f)
  }, [])
  const installed = matchMedia('(display-mode: standalone)').matches
  return (
    <>
      <h1>Get the app</h1>
      {bought && <p className="notice" role="status"><b>Your payment arrived. You have {bought} now.</b> It already works on this website. For calls on your laptop, download the Windows app.</p>}
      <div className="plans">
        <section className="card plan">
          <h2>RecallMeet for Windows</h2>
          <p className="for">For calls on your laptop</p>
          <List of={['Notices a Meet, Teams or Zoom call and records it by itself, or asks you first', 'Records the call and your microphone, after everyone agreed', 'Recordings are saved encrypted on your laptop', 'Windows 10 or 11, about 360 MB']} />
          {!installer ? <p className="notice">Coming soon</p>
            : small ? <p className="notice">Open this page on your Windows laptop to download it.</p>
              : <a className="btn yellow" href={installer}>Download for Windows</a>}
        </section>
        <section className="card plan">
          <h2>This website as an app</h2>
          <p className="for">For your phone or any laptop</p>
          <List of={['Its own icon and window, nothing to download', 'Records through the microphone, or takes a file', 'Does not hear a Meet, Teams or Zoom call by itself']} />
          {installed ? <p className="notice">You are using it now.</p>
            : offer ? <button className="btn yellow" onClick={() => void offer?.prompt().finally(() => { offer = null; look((n) => n + 1) })}>Install</button>
              : <p className="notice">In Chrome or Edge, open the browser menu and choose Install or Add to Home screen.</p>}
        </section>
      </div>
      {installer && !small && (
        <section className="card">
          <h2>After the download</h2>
          <p>Open the file. It installs for you only, without an administrator password. Then log in with the same account. A paid plan works there too: switch it on under Plans.</p>
          <details><summary>Windows shows a warning, or blocks it</summary>
            <p>The app is not signed yet, so Windows does not know who made it. If Smart App Control blocks it, please do not turn that protection off for us: use the website until the signed version is ready.</p>
          </details>
        </section>
      )}
    </>
  )
}
