// Uses the real Groq key and its free quota. Run: npx vitest run --config tests/real.config.ts
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { expect, it } from 'vitest'
import { readPart, parts } from '../src/main/decisions'
import { Groq } from '../src/main/groq'
import type { Segment, Source } from '../src/shared/types'

const key = parseEnv(readFileSync('.env', 'utf8')).GROQ_API_KEY ?? ''
const talk = (text: string): Segment[] =>
  text.trim().split('\n').map((l, i) => {
    const [who, ...rest] = l.trim().split(': ')
    return { source: (who === 'Y' ? 'you' : 'them') as Source, start: i * 6, end: i * 6 + 5, text: rest.join(': ') }
  })

// None of these sentences is in the prompt.
const CASES: Record<string, [string, [RegExp, string][]]> = {
  english: [`
O: Maybe we could offer a student discount at some point.
Y: Moving on. Is it worth opening an office in Pune?
O: I am not sure, rent is high there. What would the team size be?
Y: We need the numbers before we can say anything.
O: For error tracking I suggest we use Sentry.
Y: Yes, sounds good to me.
O: What about sending the invoices by post?
Y: No, that is too slow. We are not doing that.
O: Can we pick the hosting region today?
Y: Let's leave that until the legal team replies next week.
O: So the release date is 14 March, is that final?
Y: Yes, that is confirmed. We release on 14 March.
O: The old server was restarted yesterday, all fine.`, [
    [/discount/i, 'IDEA_PROPOSED'], // Open to reading: "we need the numbers first" can be a delay too. It must only never look settled.
    [/pune|office/i, 'UNDER_DISCUSSION|UNRESOLVED|DEFERRED'], [/sentry/i, 'ACCEPTED'], [/invoice|post/i, 'REJECTED'],
    [/region|hosting/i, 'DEFERRED'], [/release|march/i, 'FINAL_DECISION']]],
  hinglish: [`
O: Login ke liye OTP use karein kya?
Y: हाँ, OTP ही final है, यही करेंगे।
O: Logo ka color green kar dete hain?
Y: Nahi yaar, green achha nahi lagega, rehne do.
O: Naya intern kab se rakhna hai?
Y: Iska decision agle hafte lenge, budget aane do.
O: Marketing ke liye Instagram ads chala sakte hain.
Y: Theek hai, chala lete hain.
O: Pricing 499 rakhni hai ya 999?
Y: अभी तय नहीं हुआ है, सोचना पड़ेगा।`, [
    [/otp|login/i, 'FINAL_DECISION'], [/green|logo/i, 'REJECTED'], [/intern/i, 'DEFERRED'], [/instagram|ads|marketing/i, 'ACCEPTED'], [/pric|499|999/i, 'UNRESOLVED|UNDER_DISCUSSION']]],
  // As Groq heard the demo meeting.
  launch: [`
O: लांच कब करें? मुझे लगता है 14 मार्च थोड़ा जल्दी है
O: हाँ, पेमेंट गेटवे अभी टेस्ट नहीं हुआ है, 21 मार्च बेटर रहेगा
O: ठीक है, तो लांच 21 मार्च को फाइनल, सब अग्री?
O: हाँ, अग्रीड 21 मार्च और बजट कितना है?
O: बजट 75,000 रुपे फाइनल है उससे जादा नहीं मिलेगा
O: Dark Mode का क्या करना है?
O: Dark Mode अभी नहीं, उसको Next Print में देखेंगे
O: ठीक है, Hosting किस Company से लेनी है?
O: यह अभी Decide नहीं हुआ`, [
    [/21/i, 'FINAL_DECISION'], [/budget|75/i, 'FINAL_DECISION'], [/dark/i, 'DEFERRED'], [/hosting/i, 'UNRESOLVED|UNDER_DISCUSSION|DEFERRED']]]
}

for (const [name, [text, want]] of Object.entries(CASES)) {
  it.concurrent(name, async () => {
    const ai = new Groq(() => key)
    const s = talk(text)
    const got = await readPart(ai, s, parts(s)[0], [], true)
    console.log(name + '\n' + got.map((d) => `${d.ai.status}${d.ai.lowered ? ` (AI said ${d.ai.lowered})` : ''} ${d.ai.confidence} | ${d.text}`).join('\n'))
    const wrong = want.flatMap(([about, status]) => {
      const d = got.filter((x) => about.test(`${x.topic} ${x.text}`)).map((x) => x.ai.status)
      return d.some((x) => status.split('|').includes(x)) && !d.some((x) => x === 'FINAL_DECISION' && status !== x) ? [] : [`${about}: wanted ${status}, got ${d.join() || 'nothing'}`]
    })
    expect(wrong).toEqual([])
  }, 60000)
}
