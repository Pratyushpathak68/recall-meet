// Writes index.html for the one-minute film from a filmed demo. node video/make.mjs <folder made by scripts/demo.mjs>
// Then render the folder video/ with HyperFrames.
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const dir = process.argv[2]
const here = new URL('.', import.meta.url).pathname.replace(/^\/(\w:)/, '$1').replaceAll('%20', ' ')
const m = JSON.parse(readFileSync(join(dir, 'marks.json'), 'utf8'))
// Every frame can be reached alone, so the film stays sharp in time when it is sped up.
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', join(dir, 'demo.mp4'), '-c:v', 'libx264', '-crf', '17', '-g', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(here, 'assets/demo.mp4')])
copyFileSync(join(dir, 'consent.png'), join(here, 'assets/consent.png'))
execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '31.15', '-t', '4.6', '-i', join(here, '../demo/website-launch-meeting.mp3'), '-af', 'loudnorm=I=-15:TP=-1.5,afade=t=out:st=4.4:d=0.2', '-ar', '48000', join(here, 'assets/moment.wav')])
const END = 48
// [id, start, length, film from, film to, title, from view, to view]. A view is [scale, x%, y%]: what the window looks at.
const WIDE = [1, 50, 50]
const shots = [
  ['text', 10, 4.8, m.added - 1.2, m.text + 2.4, 'Your call becomes text', WIDE, [1.5, 22, 88]],
  ['voices', 14.8, 4, m.voices - 0.4, m.named + 0.7, 'It knows who spoke when', [1.75, 24, 38], [1.75, 24, 38]],
  ['decide', 18.8, 4.3, m.decisions - 0.6, m.decisions + 3, 'What was decided, and what is still open', [1.55, 100, 62], [1.55, 100, 62]],
  ['brief', 23.1, 3.7, m.brief - 0.8, m.briefDone + 3.2, 'The whole meeting in a few lines', WIDE, [1.6, 100, 78]],
  ['ask', 26.8, 2.9, m.briefDone + 3.6, m.answered - 0.1, 'Ask it anything', [1.6, 100, 60], [1.6, 100, 60]],
  ['proof', 34.6, 4.2, m.played - 1.2, m.played + 2.6, 'Every answer plays its proof', [1.5, 100, 62], [1, 50, 50]]
]
const long = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(here, 'assets', f)]))
const say = [0.3, 5.75, 10.45, 15.35, 19, 23.3, 27, 34.8, 39.2, 43].map((at, n) => [n, at, Math.floor(long(`n${n}.wav`) * 100) / 100])
const place = ([s, x, y]) => `scale:${s},xPercent:${-(s - 1) * x},yPercent:${-(s - 1) * y}`
const bars = [['S1', 0, 9], ['S2', 10, 10], ['S1', 21, 8], ['S2', 30, 9], ['S1', 40, 7], ['S2', 48, 6], ['S1', 55, 14, 'hit'], ['S2', 70, 9], ['S1', 80, 8], ['S2', 89, 10]]
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1920, height=1080">
<title>RecallMeet, one minute</title>
<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
<style>
@font-face { font-family: 'Recall Serif'; src: url('assets/fonts/serif.woff2') format('woff2'); }
@font-face { font-family: 'Recall Sans'; src: url('assets/fonts/sans.woff2') format('woff2'); font-weight: 400 700; }
* { box-sizing: border-box; margin: 0; }
body { width: 1920px; height: 1080px; overflow: hidden; background: #0a2540; }
#root { position: absolute; inset: 0; overflow: hidden; font-family: 'Recall Sans'; color: #fff; }
.scene { position: absolute; inset: 0; }
.shot { opacity: 0; }
.navy { background: linear-gradient(165deg, #0a2540 40%, #1a3a5c); }
.light { background: #f5f5f5; color: #0a2540; }
.big { font-family: 'Recall Serif'; font-size: 128px; line-height: 1.08; letter-spacing: -1px; }
#hook-q { position: absolute; left: 150px; top: 170px; width: 1300px; }
.msg { position: absolute; padding: 26px 38px; border-radius: 30px; font-size: 46px; font-weight: 550; }
#m1 { left: 150px; top: 610px; background: #1a3a5c; border-bottom-left-radius: 6px; }
#m2 { left: 830px; top: 690px; background: #f9c642; color: #0a2540; border-bottom-right-radius: 6px; }
#m3 { left: 330px; top: 800px; background: #1a3a5c; border-bottom-left-radius: 6px; }
.lock { position: absolute; left: 0; right: 0; display: flex; align-items: center; justify-content: center; gap: 44px; }
.lock img:first-child { height: 190px; } .lock img:last-child { height: 96px; }
.under { position: absolute; left: 0; right: 0; text-align: center; font-size: 50px; color: #dbe5ef; }
.title { position: absolute; left: 150px; top: 70px; font-family: 'Recall Serif'; font-size: 84px; line-height: 1.1; color: #0a2540; }
.window { position: absolute; left: 150px; top: 200px; width: 1620px; height: 800px; overflow: hidden; border-radius: 18px; border: 2px solid #d5dce4; background: #fff; }
.window .cam { position: absolute; left: 0; top: 0; width: 1620px; height: 911px; transform-origin: 0 0; }
.window video, .window img { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
.yellow { background: #f9c642; color: #0a2540; }
#sum { position: absolute; left: 150px; top: 150px; font-family: 'Recall Serif'; font-size: 330px; line-height: 1; letter-spacing: -6px; }
#words { position: absolute; left: 160px; top: 540px; font-size: 58px; font-weight: 550; }
#by { position: absolute; left: 160px; top: 640px; font-size: 40px; }
.track { position: absolute; left: 160px; width: 1600px; height: 62px; border-radius: 8px; background: #0a254016; }
.track i { position: absolute; top: 0; bottom: 0; border-radius: 8px; background: #0a254044; } .track i.hit { background: #0a2540; }
#head { position: absolute; left: 160px; top: 760px; width: 6px; height: 170px; background: #b3261e; }
#foot { position: absolute; left: 0; right: 0; bottom: 90px; text-align: center; font-size: 34px; color: #c9d6e4; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${END}" data-width="1920" data-height="1080">
<div id="hook" class="clip scene navy" data-start="0" data-duration="5.7" data-track-index="1">
  <div id="hook-q" class="big">What was the final budget again?</div>
  <div id="m1" class="msg">60 hazaar tha na?</div><div id="m2" class="msg">Nahi, shayad 75</div><div id="m3" class="msg">Launch 14 March ko hai?</div>
</div>
<div id="name" class="clip scene navy" data-start="5.7" data-duration="4.3" data-track-index="1">
  <div class="lock" id="lock" style="top:370px"><img src="assets/mark-light.png" alt=""><img src="assets/name-light.png" alt="RecallMeet"></div>
  <div class="under" id="tag" style="top:640px">Ask your meetings what was decided</div>
</div>
${shots.map(([id, at, len, , , title]) => `<div id="${id}" class="scene light shot"><div class="title" id="${id}-t">${title}</div><div class="window" data-layout-allow-overflow><div class="cam" id="${id}-cam"><video id="${id}-v" class="clip" muted playsinline src="assets/demo.mp4" data-start="${at}" data-duration="${len}" data-media-start="${FROM(id)}" data-playback-rate="${RATE(id)}" data-track-index="2"></video></div></div></div>`).join('\n')}
<div id="pay" class="clip scene yellow" data-start="29.7" data-duration="4.9" data-track-index="1">
  <div id="sum">₹75,000</div><div id="words">“Budget 75 hazaar rupaye final hai, usse zyada nahi milega.”</div><div id="by">Rohan, at 00:31</div>
  ${['S1', 'S2'].map((w, k) => `<div class="track" style="top:${770 + k * 86}px">${bars.filter((b) => b[0] === w).map((b) => `<i class="${b[3] ?? ''}" style="left:${b[1]}%;width:${b[2]}%"></i>`).join('')}</div>`).join('')}
  <div id="head"></div>
</div>
<div id="consent" class="clip scene light" data-start="38.8" data-duration="3.9" data-track-index="1"><div class="title" id="consent-t">It records only after everyone says yes</div><div class="window" data-layout-allow-overflow><div class="cam" id="consent-cam"><img src="assets/consent.png" alt=""></div></div></div>
<div id="end" class="clip scene navy" data-start="42.7" data-duration="${(END - 42.7).toFixed(1)}" data-track-index="1">
  <div class="lock" id="end-lock" style="top:330px"><img src="assets/mark-light.png" alt=""><img src="assets/name-light.png" alt="RecallMeet"></div>
  <div class="under" id="end-tag" style="top:600px">Free test version for Windows</div>
  <div id="foot">Example meeting: invented, with computer voices. Everything else is the real app.</div>
</div>
${say.map(([n, at, len]) => `<audio id="n${n}" src="assets/n${n}.wav" data-start="${at}" data-duration="${len}" data-track-index="5" data-volume="1"></audio>`).join('\n')}
<audio id="moment" src="assets/moment.wav" data-start="29.9" data-duration="4.6" data-track-index="5" data-volume="1"></audio>
</div>
<script>
const tl = gsap.timeline({ paused: true })
const show = (id, at) => tl.fromTo(id, { opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.2, ease: 'power2.out' }, at)
const pop = (id, at) => tl.fromTo(id, { opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1, duration: 0.35, ease: 'back.out(1.4)' }, at)
tl.fromTo('#hook-q', { filter: 'blur(5px)', opacity: 0.4 }, { filter: 'blur(0px)', opacity: 1, duration: 0.25 }, 0)
pop('#m1', 1.5); pop('#m2', 2.4); pop('#m3', 3.4)
tl.to('#hook-q, .msg', { opacity: 0, filter: 'blur(14px)', duration: 0.3, ease: 'power2.in' }, 5.35)
tl.fromTo('#lock', { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)', duration: 0.6, ease: 'power3.out' }, 5.8)
show('#tag', 7.3)
${shots.map(([id, at, len, , , , a, b]) => `tl.set('#${id}', { opacity: 1 }, ${at}); tl.set('#${id}', { opacity: 0 }, ${(at + len).toFixed(2)}); show('#${id}-t', ${at + 0.05}); tl.fromTo('#${id}-cam', {${place(a)}}, {${place(b)},duration:${a === b || a.join() === b.join() ? 0.01 : 0.7},ease:'power2.inOut'}, ${(at + (id === 'proof' ? 2.6 : id === 'text' ? 2.7 : 0.9)).toFixed(2)})
gsap.set('#${id}-cam', {${place(a)}})`).join('\n')}
tl.fromTo('#pay', { clipPath: 'circle(0% at 85% 45%)' }, { clipPath: 'circle(130% at 85% 45%)', duration: 0.45, ease: 'power2.inOut' }, 29.7)
tl.fromTo('#sum', { opacity: 0, y: 60 }, { opacity: 1, y: 0, duration: 0.5, ease: 'expo.out' }, 30.0)
show('#words', 30.5); show('#by', 30.9)
tl.fromTo('#head', { x: 880 }, { x: 1104, duration: 4.4, ease: 'none' }, 29.9)
show('#consent-t', 38.85)
gsap.set('#consent-cam', {${place(WIDE)}})
tl.fromTo('#consent-cam', {${place(WIDE)}}, {${place([1.5, 50, 50])},duration:0.7,ease:'power2.inOut'}, 39.6)
tl.fromTo('#end-lock', { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)', duration: 0.6, ease: 'power3.out' }, 42.8)
show('#end-tag', 43.6); show('#foot', 44.4)
window.__timelines = window.__timelines || {}
window.__timelines['main'] = tl
</script>
</body>
</html>
`
function FROM(id) { return shots.find((s) => s[0] === id)[3].toFixed(2) }
function RATE(id) { const s = shots.find((x) => x[0] === id); return ((s[4] - s[3]) / s[2]).toFixed(3) }
writeFileSync(join(here, 'index.html'), html)
writeFileSync(join(here, 'hyperframes.json'), JSON.stringify({ $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json', paths: { assets: 'assets' } }, null, 2))
console.log(shots.map((s) => `${s[0]} x${RATE(s[0])}`).join(', '))
