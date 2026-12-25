// Compares Groq, ElevenLabs and Sarvam on the same invented Hinglish talk. Uses free credits of all three.
// node scripts/compare-hinglish.mjs <empty folder>
// Two clips: one spoken by Sarvam's voices, one by ElevenLabs' voices, so that no service only hears itself. Both get
// noise and the sound of a call. It counts facts that must survive (numbers, names, "nahi"), in either script.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'

const env = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'))
const out = resolve(process.argv[2])
mkdirSync(out, { recursive: true })
// [voice 0 or 1, what is said, facts]
const TALK = [
  [0, 'Guys, launch date ko 14 March se 21 March kar dete hain.', [/14|चौदह|fourteen/i, /21|इक्कीस|twenty[- ]one/i, /march|मार्च/i]],
  [1, 'Theek hai, lekin payment gateway abhi test nahi hua hai.', [/payment|पेमेंट/i, /gateway|गेटवे/i, /nahi|nahin|नहीं|नही|\bnot\b/i]],
  [0, 'Uska kaam Rohan karega, Wednesday tak.', [/rohan|रोहन/i, /wednesday|वेडनेस|बुधवार/i, /(wednesday|वे\S*डे|बुधवार)\s*(tak|तक)|by wednesday/i]],
  [1, 'Budget 75 hazaar rupaye final hai, usse zyada nahi milega.', [/75|पचहत्तर|पिचहत्तर|seventy[- ]five/i, /budget|बजट/i, /nahi|nahin|नहीं|नही|\bnot\b|won't/i]],
  [0, 'Client ne bola ki homepage ka banner change karna hai.', [/client|क्लाइंट|क्लाएंट/i, /home ?page|होम ?पेज/i, /banner|बैनर/i]],
  [1, 'Mujhe lagta hai dark mode abhi mat karo, next sprint mein dekhenge.', [/dark mode|डार्क मोड/i, /\bmat\b|मत|don't|not/i, /sprint|स्प्रिंट/i]],
  [0, 'Main kal subah 11 baje deployment ka document share kar dungi.', [/11|ग्यारह|eleven/i, /deployment|डिप्लॉयमेंट|डेप्लॉयमेंट|डिप्लोयमेंट/i, /document|डॉक्यूमेंट|डॉक्युमेंट/i]],
  [1, 'Backup ka password kisi ke saath share mat karna.', [/backup|बैकअप|बैक ?अप/i, /password|पासवर्ड/i, /\bmat\b|मत|don't|not/i]]
]
const must = async (r) => {
  if (r.ok) return r
  throw new Error(`${new URL(r.url).host} ${r.status} ${(await r.text()).slice(0, 200)}`)
}
const VOICES = { sarvam: ['priya', 'rahul'], elevenlabs: ['EXAVITQu4vr4xnSDxMaL', 'JBFqnCBsd6RMkjVDRZzb'] }
const SPEAK = {
  sarvam: async (text, v) => Buffer.from((await (await must(await fetch('https://api.sarvam.ai/text-to-speech', { method: 'POST', headers: { 'api-subscription-key': env.SARVAM_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, target_language_code: 'hi-IN', model: 'bulbul:v3', speaker: VOICES.sarvam[v] }) }))).json()).audios[0], 'base64'),
  elevenlabs: async (text, v) => Buffer.from(await (await must(await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICES.elevenlabs[v]}`, { method: 'POST', headers: { 'xi-api-key': env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }) }))).arrayBuffer())
}
const form = (file, fields) => {
  const f = new FormData()
  f.append('file', new Blob([readFileSync(file)], { type: 'audio/wav' }), 'a.wav')
  for (const [k, v] of Object.entries(fields)) f.append(k, v)
  return f
}
const post = async (url, headers, body) => (await must(await fetch(url, { method: 'POST', headers, body }))).json()
const HEAR = {
  'Groq whisper-large-v3': async (f) => (await post('https://api.groq.com/openai/v1/audio/transcriptions', { Authorization: `Bearer ${env.GROQ_API_KEY}` }, form(f, { model: 'whisper-large-v3', response_format: 'json', temperature: '0' }))).text,
  'ElevenLabs scribe_v3': async (f) => (await post('https://api.elevenlabs.io/v1/speech-to-text', { 'xi-api-key': env.ELEVENLABS_API_KEY }, form(f, { model_id: 'scribe_v3', tag_audio_events: 'false' }))).text,
  'Sarvam saaras:v3 codemix': async (f) => (await post('https://api.sarvam.ai/speech-to-text', { 'api-subscription-key': env.SARVAM_API_KEY }, form(f, { model: 'saaras:v3', mode: 'codemix', language_code: 'hi-IN' }))).transcript
}
const report = []
await Promise.all(Object.keys(SPEAK).map(async (by) => {
  // Halves of under 30 s, the limit of Sarvam's direct call.
  const files = []
  try {
    for (const half of [0, 1]) {
      const parts = []
      for (const [i, [v, text]] of TALK.slice(half * 4, half * 4 + 4).entries()) {
        const p = join(out, `${by}-${half}-${i}.bin`)
        if (!existsSync(p)) writeFileSync(p, await SPEAK[by](text, v))
        parts.push(p)
      }
      const f = join(out, `${by}-${half}.wav`)
      execFileSync('ffmpeg', ['-y', '-v', 'error', ...parts.flatMap((p) => ['-i', p]), '-f', 'lavfi', '-t', '60', '-i', 'anoisesrc=color=pink:amplitude=0.03:seed=7',
        '-filter_complex', `${parts.map((_, i) => `[${i}]aresample=16000,aformat=channel_layouts=mono,loudnorm,aresample=16000,apad=pad_dur=0.5[a${i}]`).join(';')};${parts.map((_, i) => `[a${i}]`).join('')}concat=n=${parts.length}:v=0:a=1,highpass=200,lowpass=5000[s];[s][${parts.length}]amix=duration=first:normalize=0`, '-ar', '16000', '-ac', '1', f])
      files.push(f)
    }
  } catch (e) {
    return report.push({ voice: by, error: e.message })
  }
  await Promise.all(Object.entries(HEAR).map(async ([service, hear]) => {
    try {
      const t = Date.now()
      const texts = []
      for (const f of files) texts.push(await hear(f))
      const lost = TALK.flatMap(([, , facts], i) => facts.filter((r) => !r.test(texts[Math.floor(i / 4)])).map(String))
      report.push({ voice: by, service, facts: `${TALK.flatMap((l) => l[2]).length - lost.length}/${TALK.flatMap((l) => l[2]).length}`, seconds: (Date.now() - t) / 1000, lost, texts })
    } catch (e) {
      report.push({ voice: by, service, error: e.message })
    }
  }))
}))
report.sort((a, b) => a.voice.localeCompare(b.voice))
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 1))
console.log(JSON.stringify(report, null, 1))
