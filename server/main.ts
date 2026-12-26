// npm run server
import { readFileSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { parseEnv } from 'node:util'
import { createApp } from './app.ts'
import { connect } from './connect.ts'
import { Vault } from './crypto.ts'
import { Bots } from './bots.ts'
import { Google } from './google.ts'
import { Mail, smtp, type Send } from './mail.ts'
import { Pro } from './pro.ts'
import { FREE_DAY } from '../src/shared/tiers.ts'

let file: NodeJS.Dict<string> = {}
try {
  file = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'))
} catch {
  // On a real server the values come from its own settings.
}
// All keys in one value, so that only one has to be pasted on AWS: npm run server:keys
let pasted: NodeJS.Dict<string> = {}
if (process.env.RECALL_SETTINGS?.trim()) {
  try {
    pasted = JSON.parse(Buffer.from(process.env.RECALL_SETTINGS.trim(), 'base64').toString('utf8')) as NodeJS.Dict<string>
  } catch {
    console.error('RECALL_SETTINGS was not pasted completely. Run: npm run server:keys')
    process.exit(1)
  }
}
const setting = (name: string): string => (pasted[name] ?? process.env[name] ?? file[name] ?? '').trim()

try {
  const vault = new Vault(setting('RECALL_DATA_KEY'))
  const uri = setting('MONGODB_URI')
  if (!uri) throw new Error('MONGODB_URI is empty in .env')
  const client = await connect(uri)
  const port = Number(setting('PORT') || 8787)
  const host = setting('HOST') || '127.0.0.1'
  const db = client.db(setting('RECALL_DB') || 'recallmeet')
  const pro = new Pro(db, {
    elevenlabs: setting('ELEVENLABS_API_KEY'), recallAi: setting('ANTHROPIC_API_KEY'), groq: setting('GROQ_API_KEY'),
    razorpayId: setting('RAZORPAY_KEY_ID'), razorpaySecret: setting('RAZORPAY_KEY_SECRET'), live: setting('RAZORPAY_LIVE') === 'yes'
  }, process.env.RECALL_STAND_IN ? { elevenlabs: process.env.RECALL_STAND_IN, recallAi: process.env.RECALL_STAND_IN, groq: process.env.RECALL_STAND_IN, razorpay: process.env.RECALL_STAND_IN } : {}, {
    seconds: (Number(setting('FREE_MINUTES')) || FREE_DAY.seconds / 60) * 60, requests: Number(setting('FREE_REQUESTS')) || FREE_DAY.requests
  })
  const botKey = setting('ATTENDEE_API_KEY')
  const bots = botKey ? new Bots(db, vault, pro, { key: botKey, url: process.env.RECALL_STAND_IN ?? 'https://app.attendee.dev/api/v1', freeSeconds: Math.max(0, Number(setting('BOT_FREE_HOURS')) || 0) * 3600 }) : null
  // The Android app calls from https://localhost. Others, such as a test page, only when named here.
  const origins = ['https://localhost', ...setting('RECALL_ORIGINS').split(',').map((x) => x.trim()).filter(Boolean)]
  // Google sends the browser back to this address, so it must be the same in the Google console.
  const google = new Google(setting('GOOGLE_CLIENT_ID'), setting('GOOGLE_CLIENT_SECRET'), setting('RECALL_PUBLIC_URL') || `http://localhost:${port}`, process.env.RECALL_STAND_IN)
  const mailUser = setting('MAIL_USER')
  // Google shows its app passwords in four parts.
  const mailPassword = setting('MAIL_PASSWORD').replace(/\s/g, '')
  const standIn: Send = async (l) => {
    if (!(await fetch(`${process.env.RECALL_STAND_IN}/mail`, { method: 'POST', body: JSON.stringify(l) })).ok) throw new Error('stand-in')
  }
  const send = process.env.RECALL_STAND_IN ? standIn : mailUser && mailPassword ? smtp({ host: setting('MAIL_HOST') || 'smtp.gmail.com', user: mailUser, password: mailPassword, from: setting('MAIL_FROM') || mailUser }) : null
  const mail = send && new Mail(db, vault, send, setting('RECALL_PUBLIC_URL') || `http://localhost:${port}`)
  const owners = { emails: setting('OWNER_EMAILS').split(',').map((x) => x.trim()).filter(Boolean), local: host === '127.0.0.1' && !setting('RECALL_PUBLIC_URL') }
  // The network can also drop a connection just after the first one. Starting again is harmless.
  const begin = async (tries: number): Promise<RequestListener> => {
    try {
      return await createApp(db, vault, pro, bots, origins, google, owners, Math.max(0, Number(setting('RECALL_PROXIES')) || 0), mail)
    } catch (e) {
      if (tries <= 1 || !/Network|ServerSelection|PoolCleared/.test((e as Error).name)) throw e
      await new Promise((r) => setTimeout(r, 1500))
      return begin(tries - 1)
    }
  }
  const server = createServer(await begin(5)).listen(port, host, () => console.log(`RecallMeet server is ready on http://${host}:${port}`))
  const clock = setInterval(() => void mail?.tick(), 20_000)
  // The host sends this before it starts a new version. Running requests may finish first.
  process.once('SIGTERM', () => {
    clearInterval(clock)
    setTimeout(() => process.exit(0), 20_000).unref()
    server.close(() => void client.close().finally(() => process.exit(0)))
    server.closeIdleConnections()
  })
} catch (e) {
  console.error((e as Error).message)
  process.exit(1)
}
