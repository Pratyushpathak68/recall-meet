// npm run server:pay   Asks for the Razorpay TEST keys, checks them with Razorpay and saves them in .env.
import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'

const path = new URL('../.env', import.meta.url)
let hidden = false
const output = new Writable({ write: (d, _e, done) => { if (!hidden) process.stdout.write(d); done() } })
const lines = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY })
const next = lines[Symbol.asyncIterator]()
/** What is pasted is not shown. */
async function ask(question) {
  process.stdout.write(question)
  hidden = true
  const { value } = await next.next()
  hidden = false
  process.stdout.write('\n')
  return (value ?? '').trim()
}
function stop(why) {
  console.log(`${why} Nothing was changed.`)
  process.exit(1)
}

console.log('What you paste is not shown. Press Enter after each one.')
const id = await ask('Key ID (starts with rzp_test_): ')
if (id.startsWith('rzp_live_')) stop('This is a live key, which takes real money. Switch Razorpay to Test mode and make a key there.')
if (!/^rzp_test_\w+$/.test(id)) stop('This is not a Razorpay test key ID.')
const secret = await ask('Key secret: ')
if (!/^\w+$/.test(secret)) stop('This is not a key secret.')
const res = await fetch('https://api.razorpay.com/v1/payment_links?count=1', { headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` }, signal: AbortSignal.timeout(20_000) }).catch(() => null)
if (!res) stop('Razorpay could not be reached. Check the internet connection.')
if (res.status === 401) stop('Razorpay did not accept these keys.')
if (!res.ok) stop(`Razorpay answered with ${res.status}.`)
let text = readFileSync(path, 'utf8')
for (const [name, value] of [['RAZORPAY_KEY_ID', id], ['RAZORPAY_KEY_SECRET', secret]]) {
  const line = new RegExp(`^${name}=.*$`, 'm')
  text = line.test(text) ? text.replace(line, () => `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`
}
writeFileSync(path, text)
console.log('Razorpay accepted the keys. They are saved in .env.')
process.exit(0)
