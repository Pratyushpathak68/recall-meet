# The phone app and the notetaker

## How it is built
Capacitor 9 puts the same screens and the same `src/main` code into an Android app. `src/phone/node/*` replaces Node's `fs`,
`path` and `crypto`; files live encrypted in IndexedDB (`disk.ts`). `host.ts` offers the same `Api` as the laptop's main process.

## Try it in a browser
`npm run phone`, then http://localhost:5199. For login: add `RECALL_ORIGINS=http://localhost:5199` to `.env`, run `npm run server`,
and set `VITE_RECALL_SERVER` to the server's address before `npm run phone`.

## Make the Android app (NOT done yet: no Android SDK on the owner's laptop)
1. Install Android Studio 2026.1.4 or newer (Windows installer 1.5 GB, plus the SDK). It brings its own JDK. The owner accepts Google's licence.
2. Set `VITE_RECALL_SERVER` in the shell to the https address of our server. Without a server only login and notetaker are missing.
3. `npm run phone:build`, then `npx cap open android`, connect a phone with USB debugging, press Run.
4. Try first: the lock key after a restart, recording with the screen off for 30 minutes, "Share" from WhatsApp and Meet, a full phone.

## The notetaker
Phone -> our server -> Attendee (https://docs.attendee.dev) -> the call. Only sound comes back, straight to the phone, which makes the text
and then asks Attendee to delete it.
- To switch it on: make an account at https://app.attendee.dev, put the key in `.env` as `ATTENDEE_API_KEY`, restart the server.
  `BOT_FREE_HOURS=1` lets an account try it without a paid plan.
- Zoom also needs our own Zoom app, approved by Zoom, for meetings of other people. Meet and Teams join as a guest.
- One bot for one meeting. A laptop that records the meeting sends the bot away, or stops it from being sent.
- Refused or failed: no hours are used. Hours: Pro 5, Pro Plus 15 (chosen by RecallMeet, `src/shared/tiers.ts`; about $0.50 an hour at Attendee).

## Checks
`node scripts/check-phone.mjs files|calls|look <empty folder>` (look: Google sign-in and wide screens): phone-size Edge, real server and MongoDB, stand-ins for Groq and Attendee.
The two parts may run at the same time.
