// Puts the website and the download files together in release/site.
// node scripts/site.mjs                          the files are next to the page (to try it here)
// node scripts/site.mjs https://.../download/v0.1.0   the files are at that address, such as a GitHub release
import { createHash } from 'node:crypto'
import { cpSync, linkSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const base = process.argv[2]?.replace(/\/$/, '')
const files = { SETUP: `RecallMeet-Setup-${version}.exe`, ZIP: `RecallMeet-${version}.zip` }
const out = 'release/site'
rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/download`, { recursive: true })
cpSync('website', out, { recursive: true })
let html = readFileSync('website/index.html', 'utf8').replaceAll('{{VERSION}}', version)
const size = (f) => `${Math.round(statSync(f).size / 1e6)} MB`
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex').toUpperCase()
for (const [k, f] of Object.entries(files)) {
  html = html.replaceAll(`{{${k}}}`, base ? `${base}/${f}` : `download/${f}`)
    .replaceAll(k === 'ZIP' ? '{{ZIPSIZE}}' : '{{SIZE}}', size(`release/${f}`)).replaceAll(k === 'ZIP' ? '{{ZIPSHA}}' : '{{SHA}}', sha(`release/${f}`))
  if (!base) linkSync(`release/${f}`, `${out}/download/${f}`)
}
if (base) rmSync(`${out}/download`, { recursive: true })
if (html.includes('{{')) throw new Error('A value is missing on the page.')
writeFileSync(`${out}/index.html`, html)
console.log(`${out} is ready, downloads from ${base ?? 'the same folder'}`)
