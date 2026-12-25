// Adds a random RECALL_DATA_KEY to .env, once. It is never shown. Losing it makes saved meetings unreadable.
import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const path = new URL('../.env', import.meta.url)
const old = readFileSync(path, 'utf8')
if (parseEnv(old).RECALL_DATA_KEY) console.log('The key is already there. Nothing was changed.')
else {
  appendFileSync(path, `${old.endsWith('\n') ? '' : '\n'}\n# Made by "npm run server:key". Encrypts meetings in MongoDB. Keep a safe copy: without it they cannot be read.\nRECALL_DATA_KEY=${randomBytes(32).toString('hex')}\n`)
  console.log('A new key was added to .env. Keep a safe copy of it.')
}
