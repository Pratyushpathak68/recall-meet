# Putting RecallMeet online

1. `npm run dist` makes `release/RecallMeet-Setup-0.1.0.exe` and `release/RecallMeet-0.1.0.zip`.
   If it stops with EBUSY, a program such as VS Code holds a file in `release/`: close it and run it again.
2. On another Windows laptop: install it, open it, add a key, add a file, uninstall. Nobody has done this yet.
3. Create a GitHub repository and a release named `v0.1.0`, and upload both files there. They are too large for most free
   website hosts, and a release takes up to 2 GB for each file.
4. `node scripts/site.mjs https://github.com/OWNER/REPO/releases/download/v0.1.0` makes `release/site` with those links.
5. Put `release/site` online (GitHub Pages, Vercel or Netlify). Download from the page on the other laptop and compare
   the SHA-256 on the page. Build, upload and page must come from the same `npm run dist`.

## The Windows warning
The app has no digital signature. Windows then shows "Windows protected your PC", or, with Smart App Control on, blocks
it without a choice. The real fix is a code signing certificate, which costs money and needs an identity check. Do not
ask users to turn off protection.

## Before the server goes online (not done)
- `ATTENDEE_API_KEY` for the notetaker. The phone app needs `VITE_RECALL_SERVER` with https when it is built.
- https is a must: logins and sound pass through it. Set `SERVER` in `src/main/index.ts` for installed copies.
- Behind a proxy every user has the same address, so the limit of login tries needs the proxy's header.
- Set `RECALL_DATA_KEY` once and keep a copy apart: without it nobody's transcripts can be opened.
- Real money: activated Razorpay account, live keys, `RAZORPAY_LIVE=yes`, terms, refund and privacy pages.
- An ElevenLabs plan that allows use inside a product (Scale, $299/month), or Sarvam after checking its terms.
