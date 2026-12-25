// Puts the server's keys from .env on the clipboard, one after the other, for the form on AWS.
// It never shows a value. Run it in a terminal: npm run server:keys
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { parseEnv } from 'node:util'

const env = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'))
// The name in the form, and the name in .env where it is another one.
const KEYS = [['RECALL_DATA_KEY', 'ONLINE_RECALL_DATA_KEY'], ['MONGODB_URI'], ['GROQ_API_KEY'], ['ELEVENLABS_API_KEY'], ['GOOGLE_CLIENT_ID'], ['GOOGLE_CLIENT_SECRET'], ['OWNER_EMAILS']]
const missing = KEYS.filter(([name, from = name]) => !env[from]?.trim())
if (missing.length) {
  console.log('Empty in .env:', missing.map(([name, from = name]) => from).join(', '))
  process.exit(1)
}
const copy = (text) => {
  // Through stdin, so that the value is not in the list of running programs.
  const r = spawnSync('powershell', ['-NoProfile', '-Command', '$t = [Console]::In.ReadToEnd(); if ($t) { Set-Clipboard -Value $t } else { Set-Clipboard -Value " " }'], { input: text })
  if (r.status !== 0) throw new Error('The clipboard did not work.')
}
const ask = createInterface({ input: process.stdin, output: process.stdout })
try {
  for (const [i, [name, from = name]] of KEYS.entries()) {
    copy(env[from].trim())
    await ask.question(`\n${i + 1}/${KEYS.length}  ${name} is copied. Click its empty box on AWS, press Ctrl+V, then come back and press Enter. `)
  }
  console.log('\nAll done. Now press "Save and deploy" on AWS.')
} finally {
  copy('')
  ask.close()
}
