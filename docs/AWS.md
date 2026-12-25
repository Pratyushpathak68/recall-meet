# The server on AWS (Lightsail container)

The website is on Amplify. This is the server: login, plans, text and AI with our keys.
Not tried on AWS yet. Limits of Lightsail on request time and size are not documented, so test a long file after the start.

## 1. Pack it
Push to `master`. GitHub (Actions > server) packs the server, starts it once and uploads
`ghcr.io/pratyushpathak68/recall-meet:latest`. No keys are inside.
Then once: GitHub > your profile > Packages > recall-meet > Package settings > Change visibility > Public.

## 2. Make the service
Lightsail > Containers > Create container service. Region Mumbai, power **Micro** (1 GB, $10 a month), scale 1.
Nano has too little memory: one login uses 128 MB for a moment, one long file up to 120 MB. Scale must stay 1: login limits
and Google sign-ins are kept in memory. A disabled service still costs money; only deleting it stops the cost.
Copy its public address: `https://NAME.XXXX.ap-south-1.cs.amazonlightsail.com`.

## 3. Start it, the short way
`npm run server:aws` makes `release/start-server.sh` from `.env`. It holds keys: never share it, delete it after use.
Lightsail > CloudShell > Actions > Upload file, then `bash start-server.sh`. It prints DONE, or the server's log. Do the same after changing a key.

### The same by hand
Image from step 1, open port `8787` HTTP, public endpoint port `8787`, health check path `/api/health`.

| Variable | Value |
|---|---|
| `RECALL_PUBLIC_URL` | the address from step 2, no `/` at the end |
| `RECALL_ORIGINS` | `https://recall-meet.amplify.app` |
| `RECALL_PROXIES` | `1` |
| `RECALL_DB` | `recallmeet_online` |
| `RECALL_DATA_KEY` | the value of `ONLINE_RECALL_DATA_KEY` in `.env` |
| `MONGODB_URI`, `GROQ_API_KEY`, `ELEVENLABS_API_KEY`, `OWNER_EMAILS` | from `.env` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from Google, after making a new secret |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | test keys (`rzp_test_`) |

It has its own database and key, so the copy on the laptop keeps working and nothing is moved.
Everyone who can open this AWS account can read these values.

## 4. Let them talk to each other
- Atlas > Network Access: a Lightsail container has no fixed address, so it needs `0.0.0.0/0`. Then only the database
  password protects it: use a long random one, and a database user that can reach only this project's data.
- Google console > Clients: add `https://ADDRESS/api/google/done`.
- `src/shared/online.ts` holds the address. The website and the installed app both use it.

## 5. Check
`https://ADDRESS/api/health` shows `{"ok":true}`. Log in on the website, add a file, press Brief.
Try more than 60 logins from one network: another network must still get in. If not, change `RECALL_PROXIES`.
