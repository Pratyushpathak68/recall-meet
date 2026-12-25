# Privacy policy of RecallMeet (DRAFT)

This draft describes what the app really does today. It is not legal advice. Before publishing: fill in the [BRACKETS],
let a lawyer check it against the DPDP Act 2023, and put it online, because Google Play and Microsoft Store ask for a link.

Responsible: [COMPANY OR PERSON], [ADDRESS]. Contact and complaints: [EMAIL]. Date: [DATE]

## Short version
- Recordings stay on your device. If you log in, transcripts (not sound) are also saved on our server, encrypted.
- To make text and answers, sound and text go to the online services named below.
- We show no ads, sell no data, and do not train AI on your meetings.
- You can delete one meeting, or your whole account, in the app.

## What is saved, and where
| Data | Where | How long |
|---|---|---|
| Sound | Only your device, encrypted | Until you delete it, or after the days you chose in Settings |
| Transcripts, tasks, decisions, questions, prompts | Your device; with a login also our server, both encrypted | Until you delete them |
| Name and email | Our server, encrypted | Until you delete the account |
| Password | Our server, only as a scrypt hash | Until you delete the account |
| Payments: plan, amount, dates, Razorpay's number | Our server | Kept for the books, without your account after you delete it |
| Notetaker: link, title, bot name | Our server, encrypted | [PERIOD: to be set before launch], or when you remove it or delete the account |
| Calendar address (phone) | Your phone, encrypted. Our server reads it for you and does not save it | Until you remove it |
| Your own Groq or ElevenLabs key | Your device, encrypted | Until you remove it |

## Who else gets data
| Service | What it gets | When |
|---|---|---|
| Google | That you sign in to RecallMeet. We get your name, email and Google's number for you (kept only as a hash) | Only if you choose "Continue with Google" |
| Groq | Speech (through our server, which does not keep it, or directly with your own key), and the lines needed for tasks, decisions and answers | When "Turn speech into text" is on and you are logged in or use your own key |
| ElevenLabs | Speech | With your own key only after you confirm it for a meeting; with a plan while "Use Pro" is on |
| Anthropic (Claude) | Lines needed for tasks, decisions and answers | With a plan, if switched on at our server |
| Attendee | Meeting link, bot name, and the sound of that call | Only if you send a notetaker. We ask it to delete the recording once your phone has it |
| Razorpay | What you enter on its payment page | Only if you buy a plan |
| MongoDB Atlas | Encrypted transcripts and account data | Only with a login |

These services can process data outside India and have their own rules on how long they keep it.

## Recording other people
You must tell everyone and get their agreement before recording. The app asks for this each time and keeps a log without names.
The notetaker always has "Notetaker" in its name and says in the chat that it records. If somebody objects, stop:
"Someone objected" deletes the recording. If you were recorded and want it deleted, ask the person who recorded, or write to us.

## Permissions of the phone app
Microphone: only after you press Record. Notification: shows that it records. The phone app cannot record other apps or calls.

## Your rights
See, correct and delete your data in the app. For anything else, or a complaint, write to [EMAIL]. If our answer does not help,
you can go to the Data Protection Board of India. Children: [AGE RULE, to be decided with a lawyer; the DPDP Act asks for a
parent's agreement under 18].
