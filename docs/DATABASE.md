# Database plan (MongoDB Atlas, free cluster)

## What is stored where
| Data | Where | Why |
|---|---|---|
| Audio recording | User's laptop only | About 10 MB per hour (115 MB until the text is ready); 50 hours would fill the free database |
| Transcript, summary, chats, saved prompts | MongoDB, plus a copy on the laptop | Opens on any device after login |
| API keys and the database password | Server only | Anything inside the app can be taken out of it |

The app NEVER connects to MongoDB directly: App -> our server (checks login) -> MongoDB.

## Collections (built)
| Collection | Fields |
|---|---|
| `users` | emailId (keyed hash, to find the user), profile (name and email, encrypted), password (scrypt; missing with Google), googleId (keyed hash; only with Google), createdAt |
| `reminders` | kind, receiver's hash, next time, state; names, addresses and tasks encrypted |
| `maildays`, `mailstops` | emails sent each day; hashes of people who want no emails |
| `freedays` | _id (user/day), seconds, requests, expiresAt (removed by itself) |
| `sessions` | hash of the login token, userId, expiresAt (30 days, removed by MongoDB) |
| `meetings` | userId, id, rev, deleted, updatedAt, data (the whole meeting, zipped and encrypted) |
| `payments` | _id (Razorpay's link id), userId, status, test, tier, amount, from, until, seconds, requests |
| `bots` | _id, userId, botId, linkId (keyed hash of the link), service, state, hours used, data (link, title, name, encrypted) |
| `prompts` | _id (the user), rev, data (all saved prompts, zipped and encrypted) |

- `data` holds title, transcript, decisions with their history, tasks and chats, in the shapes of `src/shared/types.ts`.
  One encrypted block per meeting is simpler than separate parts, and the server refuses anything over 8 MB.
- MongoDB cannot search inside encrypted text. Each laptop has a full copy of the text, so search runs there.
- `rev` goes up with every save. A save made on an old `rev` is refused, and the app then joins both changes.
- Days are worked out on the laptop, in the user's own time zone.
- A `payments` document is one paid period and holds what was used of it. A deleted account's payments stay without the user, for the books.

## Safety rules
- Take `userId` from the login, never from the request, and put it in EVERY query. Test that user A cannot open user B's meeting.
- Transcript, summary, chat and prompt text is encrypted by our server before saving; the key is not in the database.
- "Keep only on this laptop" switch per meeting (`private`): nothing of that meeting is uploaded.
- Deleting a meeting deletes its transcript and chats too. Deleting an account deletes everything.
- Never write transcript text, emails or tokens to server logs.
- Do not rely on the free cluster for backups: run our own encrypted export before real users arrive.

## Space (estimate)
One hour is about 150-250 KB of text. 512 MB is roughly 2,000 hours or more in total, for all users together.
