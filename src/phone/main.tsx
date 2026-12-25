import './globals'
import { createRoot } from 'react-dom/client'
import { App } from '../renderer/src/App'
import { Broken } from '../renderer/src/Broken'
import '../renderer/src/compress'
import '../renderer/src/style.css'
import { disk, PhoneBox } from './disk'
import { ONLINE } from '../shared/online'
import { phoneApi } from './host'
import { dataKey } from './key'

const root = createRoot(document.getElementById('root')!)
const env = import.meta.env as Record<string, string | undefined>

async function begin(): Promise<void> {
  const name = localStorage.getItem('recall-box') ?? 'recall'
  const box = await PhoneBox.open(name)
  void navigator.storage?.persist?.().catch(() => {})
  const secret = await dataKey(box)
  if (!secret) return root.render(<Locked name={name} />)
  await disk.open(box)
  window.recall = phoneApi(secret, { server: env.VITE_RECALL_SERVER || (env.MODE === 'site' ? ONLINE : null), groq: env.VITE_RECALL_GROQ_URL, elevenlabs: env.VITE_RECALL_ELEVENLABS_URL },
    env.MODE === 'site' ? { installer: env.VITE_RECALL_INSTALLER?.startsWith('https://') ? env.VITE_RECALL_INSTALLER : null } : undefined)
  root.render(<Broken><App /></Broken>)
}

/** The old files are kept, not deleted. */
function Locked({ name }: { name: string }) {
  return (
    <main className="stop">
      <h1>Your saved meetings cannot be opened</h1>
      <p>They are locked with a key of another phone or an old install. Transcripts in your account come back after you log in.</p>
      <button className="btn yellow" onClick={() => { localStorage.setItem('recall-box', `${name}-new`); location.reload() }}>Start empty</button>
    </main>
  )
}

begin().catch((e: Error) => root.render(<main className="stop"><h1>RecallMeet could not start</h1><p>{e.message}</p><button className="btn" onClick={() => location.reload()}>Try again</button></main>))
