// Eleven questions and one saved prompt with the real Groq (about 16 requests, 3 to 5 minutes because of the free limit).
// Run: npx vitest run --config tests/real.config.ts ask
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { expect, it } from 'vitest'
import { ask, run } from '../src/main/ask'
import { Groq } from '../src/main/groq'
import { readNotes } from '../src/main/notes'
import type { MeetingDetail, Source } from '../src/shared/types'

const ai = new Groq(() => parseEnv(readFileSync('.env', 'utf8')).GROQ_API_KEY ?? '')
const make = (title: string, date: string, text: string, video = false): MeetingDetail => ({
  id: date, title, app: 'Google Meet', startedAt: Date.parse(date), duration: 60, status: 'done', pending: [], chat: [],
  consent: { basis: 'everyone', statement: '', confirmedAt: 0, noticeCopiedAt: null },
  segments: text.trim().split('\n').map((l, i) => {
    const [who, ...rest] = l.trim().split(': ')
    return { source: (!video && who === 'Y' ? 'you' : 'them') as Source, start: i * 6, end: i * 6 + 5, text: rest.join(': ') }
  })
}) as unknown as MeetingDetail

const MEETINGS = [
  make('Website planning', '2026-06-01', `
O: Chaliye website ka kaam shuru karte hain.
Y: Homepage ka design main Wednesday tak bana dunga.
O: Budget 40 hazaar se upar nahi jaana chahiye.
Y: Theek hai. Hosting kahan lenge?
O: Abhi pakka nahi hai, do options dekh rahe hain.
O: Neha content likhegi, usko maine bol diya hai.
Y: Client ko Hindi version bhi chahiye.
O: Haan, dono language mein banega, ye final hai.`),
  make('Website review', '2026-06-10', `
O: The homepage looks good, but the photos load slowly.
Y: I will compress the photos tomorrow.
O: Client ne budget badha diya hai, ab 60 hazaar tak ja sakte hain.
Y: Great. So the launch is on 25 June?
O: Yes, 25 June is confirmed.
O: The payment page still fails on old phones.
Y: Arjun is checking that.`),
  make('Biology lecture', '2026-06-12', `
O: Today we look at how plants make food.
O: Photosynthesis happens in the chloroplast.
O: Isme sunlight, paani aur carbon dioxide lagta hai.
O: The plant gives out oxygen and makes glucose.
O: Raat mein ye process ruk jaata hai kyunki light nahi hoti.
O: Exam mein chloroplast ka diagram zaroor aayega.`, true)
]
// A long meeting without any answer in it, so the right lines have to be searched for.
const LONG = make('Long sync', '2026-06-15', Array.from({ length: 260 }, (_, i) => `O: Item ${i + 1}: the team went through the open support tickets and nothing special came up there.`).join('\n'))
LONG.segments[171].text = 'Office shifting ka kaam agle mahine Sector 18 mein hoga, lease sign ho gayi hai.'

const QUESTIONS: [string, RegExp | null, RegExp?][] = [
  ['Homepage ka design kaun banayega aur kab tak?', /wednesday|budh/i],
  ['What is the website budget now?', /60/],
  ['Content kaun likh raha hai?', /neha/i],
  ['When is the launch?', /25/],
  ['Who is looking at the payment page problem?', /arjun/i],
  ['Photosynthesis kahan hota hai?', /chloroplast/i],
  ['What will come in the exam?', /diagram|chloroplast/i],
  ['Where is the office moving to?', /sector ?18/i],
  ['Which logo colour did we choose?', null],
  ['Kya hosting company final ho gayi?', /nahi|not|pakka/i],
  ['Has the payment page been fixed?', /not|no|still|checking/i]
]

it('answers the questions', async () => {
  const rows: string[] = []
  let right = 0
  // ASK=budget asks only the questions with that word.
  const asked = QUESTIONS.filter(([q]) => q.includes(process.env.ASK ?? ''))
  for (const [q, want] of asked) {
    const long = q.includes('office')
    const a = await ask(ai, long ? [...MEETINGS, LONG] : MEETINGS, [], q)
    const ok = want ? a.found && want.test(a.text) : !a.found
    if (ok) right++
    rows.push(`${ok ? 'RIGHT' : 'WRONG'} ${q} -> ${a.text} {${a.cites.map((c) => c.quote).join(' | ')}}`)
  }
  console.log(rows.join('\n') + `\n${right} of ${asked.length}`)
  expect(right).toBeGreaterThanOrEqual(asked.length - 2)
}, 540000)

it('finds tasks, and runs one saved prompt on three meetings', async () => {
  const n = await readNotes(ai, MEETINGS[0].segments, [0, 8], { points: [], tasks: [] })
  console.log(n.tasks.map((t) => `TASK ${t.text} | ${t.owner} | ${t.due}`).join('\n'))
  expect(n.tasks.find((t) => /home/i.test(t.text))).toMatchObject({ owner: 'You', due: expect.stringMatching(/wednesday/i) })
  expect(n.tasks.find((t) => /content/i.test(t.text))?.owner).toMatch(/neha/i)
  for (const m of MEETINGS) {
    const a = await run(ai, m, [], { key: 'mine', ask: 'Mere manager ke liye 3 line ka update Hinglish mein likho.' }, null)
    console.log(`PROMPT ${m.title}: ${a.text} ${a.warning ?? ''}`)
    expect(a.cites.length).toBeGreaterThan(0)
  }
}, 540000)
