# RecallMeet - 8 phases

Phases 1-6 are the hackathon version. Phases 7-8 turn it into a product.

## Phase 1 - Capture
- Notice a Meet, Teams or Zoom call and ask for consent; Record button for videos
- Laptop sound + mic, saved on the laptop while recording; crash recovery
- Tray icon and an always-visible "Recording" box

**Done when:** a real Meet call and a real Teams call are noticed, record after consent and stop by themselves, and the audio plays back.

## Phase 2 - Live text
- Cut at pauses, skip silence, send to Groq Whisper; wait and retry on limits
- Upload an audio or video file
- Failed parts are kept, with "Finish transcript"
- Settings: language, Groq key stored encrypted

**Done when:** a 10-minute Hinglish video gives text with correct times and no missing part.

## Phase 3 - Login and database (see `DATABASE.md`)
- Small server, login, MongoDB free cluster
- Every user sees only their own meetings, grouped by date, with search
- Transcript, summary and chats saved; works offline and uploads later; "keep only on this laptop" switch

**Done when:** the same user sees the same meeting on two laptops, and a second user cannot open it.

## Phase 4 - AI, ready buttons and saved prompts (see `PROMPTS.md`)
- Tasks with owner, deadline and status; decisions with 7 statuses (done early, see `decisions.ts`)
- Search and ask across all meetings
- Questions with times like [04:12]; click a time to hear it
- Ready buttons: Brief, Action items, Decisions and more
- "My prompts": save, edit, delete, and run on any meeting

**Done when:** 8 of 10 test questions are right, and one saved prompt runs on three different meetings.

## Phase 5 - Professional design, speakers and logo
- Teams / Meet level design; use the `frontend-design` and `ui-ux-pro-max` skills
- Home (by date), live meeting, meeting page (transcript + AI side by side), prompts, settings
- Speaker labels and renaming (see `SPEAKERS.md`); owner's logo

**Done when:** a new person can record, press Brief and save a prompt without help. (Built; this test with a real
new person is still to do. The home page shows them the four first steps.)

## Phase 6 - Hackathon delivery
- Windows installer tested on a second laptop; one-page download website
- Hinglish test on Groq, ElevenLabs and Sarvam; 1-minute video; demo script with a backup recording

**Done when:** it installs from the website on another laptop and the full demo works twice in a row.

**Built, not done yet.** Installer, zip, website (`website/`), demo script (`docs/DEMO.md`), backup film and one-minute
film are ready. Still open: the website is not online, and the installer never ran, because Windows Smart App Control on
the owner's laptop blocks every new unsigned program. See `docs/RELEASE.md`.

### Hinglish test (2026-12-25, `scripts/compare-hinglish.mjs`)
Eight invented sentences, computer voices of two makers, with noise. Facts kept (numbers, names, "nahi"):

| Service | ElevenLabs voice | Sarvam voice | What went wrong |
|---|---|---|---|
| ElevenLabs scribe_v3 | 24/24 | 24/24 | Nothing |
| Sarvam saaras:v3 | 23/24 | 24/24 | Lost "tak" (by) once |
| Groq whisper-large-v3 | 18/24 | 22/24 | "Wednesday tak" lost both times; the other misses are spellings (मट for मत) |

Small test without real people. It speaks for ElevenLabs or Sarvam in the paid plan, and Groq for the free one.

## Phase 7 - Pro and security
- Encrypt recordings on the laptop; backups; security review
- Plan limits, Pro speech and AI (ElevenLabs + RecallMeet AI), Razorpay

**Done when:** a test payment unlocks Pro, limits hold, and no server key is inside the app.

Status 2026-12-25: built, not finished.
- Tested in the real app: files encrypted, old files taken over, still open after a hard stop; Plans page (Rs 1,299 and Rs 2,499);
  payment, limits, bigger plan and end of the plan with STAND-INS for Razorpay, ElevenLabs and RecallMeet AI; no key in the package.
- Not tested: a payment on Razorpay's own test page (needs the owner's test keys), real ElevenLabs and RecallMeet AI through our server,
  the file windows of backup, the new installer (blocked by Smart App Control on the owner's laptop).
- Postponed by the owner: the Razorpay test keys. `npm run server:pay` asks for them, checks them and saves them in `.env`.
  Then `npm run server`, log in, Plans, Get Pro, and pay on the test page.
- Left: the server is not online, so an installed copy cannot buy yet. Refunds are done by hand in Razorpay and do not end the plan.
- Security review: strict page rules, sandbox, only our own page may call the app, installed app cannot be started as plain Node.
  `npm audit`: what is left is in the build tools (electron-builder), not in the app.

## Phase 8 - Phone, bot and launch
- Android app: read, ask, run prompts, record a class, share a link
- Calendar + one bot for Meet, Teams and Zoom; editable bot name; no double recording
- Final name check, privacy policy, beta with 10-20 people, Microsoft Store and Play Store

**Done when:** a shared link gives a transcript on the phone, and beta users still use it in week 2.

Status 2026-12-25: code written, NOT finished. See `docs/PHONE.md`.
- Tested at phone size in Edge with the real server and STAND-INS for Groq and the bot service: file, class recording, restart,
  login, questions, link to transcript, refusal, no second bot, laptop wins.
- Not tested: any real phone (the Android project was never compiled: no SDK here), the real Attendee service, a real call or calendar.
- Left for the owner: Android Studio, Attendee key, server online with https, Zoom app, name check, privacy policy (`docs/PRIVACY.md`
  is a draft), beta users, store accounts.

## The owner's 7 problems, and where each is solved
| Problem | Solution | Phase |
|---|---|---|
| 1. Consent | Ask before every recording, visible box, "Someone objected" deletes, log with times | 1 (done) |
| 2. Made-up answers | Every quote is searched for in the transcript by code, not only by the AI. Not found = not shown. No evidence = "I couldn't find sufficient information about this in your recorded meetings." | 4 |
| 3. Hinglish | Whisper without translation; text can be corrected, and search will use the corrected text | 2 (built, quality not tested) |
| 4. Many meetings | Word match that treats Roman and Devanagari as the same + meaning match; filters for date, title, people, project; a source per meeting | 4 |
| 5. Who spoke | Two tracks give You / Them for free; "Speaker 1, 2" with Pro; the user gives the names | 1, 5 |
| 6. Cost | Silence is never sent; one summary per meeting; Opus files (about 11 MB/hour, not 115) and delete-after-N-days, only once the text is complete | done |
| 7. Tasks and decisions | Decisions: 7 statuses with evidence, history and corrections. Tasks: owner and deadline only when they were said, otherwise "not mentioned" | decisions: done; tasks: 4 |

Test sentence for Phase 2: "Guys, humein ye feature Friday tak deploy karna hai aur backend ka kaam Rahul handle karega."
