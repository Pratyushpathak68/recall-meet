// Puts the server's keys from .env on the clipboard as ONE value, for the box RECALL_SETTINGS on AWS.
// It is not encrypted: treat it like a password. It is never shown. Run it: npm run server:keys
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const env = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'))
// The name on the server, and the name in .env where it is another one.
const NEEDED = [['RECALL_DATA_KEY', 'ONLINE_RECALL_DATA_KEY'], ['MONGODB_URI'], ['GROQ_API_KEY'], ['ELEVENLABS_API_KEY'], ['GOOGLE_CLIENT_ID'], ['GOOGLE_CLIENT_SECRET'], ['OWNER_EMAILS']]
const EXTRA = [['RAZORPAY_KEY_ID'], ['RAZORPAY_KEY_SECRET'], ['MAIL_USER'], ['MAIL_PASSWORD'], ['ATTENDEE_API_KEY']]
const missing = NEEDED.filter(([name, from = name]) => !env[from]?.trim()).map(([name, from = name]) => from)
if (missing.length) {
  console.log('Empty in .env:', missing.join(', '))
  process.exit(1)
}
// The other settings of the online server. They are not secret.
const online = readFileSync(new URL('../src/shared/online.ts', import.meta.url), 'utf8').match(/ONLINE[^=]*= '(https:[^']+)'/)[1]
const OPEN = { RECALL_PUBLIC_URL: online, RECALL_ORIGINS: 'https://recall-meet.amplify.app', RECALL_PROXIES: '1', RECALL_DB: 'recallmeet_online' }
const all = Object.assign(OPEN, Object.fromEntries([...NEEDED, ...EXTRA].map(([name, from = name]) => [name, env[from]?.trim()]).filter(([, v]) => v)))
// Through stdin, so that the value is not in the list of running programs.
const r = spawnSync('powershell', ['-NoProfile', '-Command', 'Set-Clipboard -Value ([Console]::In.ReadToEnd())'], { input: Buffer.from(JSON.stringify(all)).toString('base64') })
console.log(r.status === 0 ? 'Copied. On AWS, click the empty box next to RECALL_SETTINGS and press Ctrl+V.' : 'The clipboard did not work.')
process.exit(r.status === 0 ? 0 : 1)
