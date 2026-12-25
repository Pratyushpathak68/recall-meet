# Demo script (about 3 minutes)

The meeting is invented and both voices are computer voices: `demo/website-launch-meeting.mp3` (1 minute).
If anything fails on stage, play `demo/backup-demo.mp4`: the same steps, filmed in the real app with the real services.

## The day before
1. Open the app and check Settings: the Groq key and the ElevenLabs key are saved.
2. Do the whole demo once. Then delete the meeting and the prompt "Client update".
3. Copy `demo/` to a pen drive as well. Charge the laptop.

## 15 minutes before
- Internet works (keep a phone hotspot ready). Groq's free plan allows only a few questions each minute and about 100 a
  day: do not test again and again on the day itself.
- Close other apps, turn off notifications, set the volume to 60%.

## On stage

| Time | Do | Say |
|---|---|---|
| 0:00 | Home page is open | "Kal ki meeting mein budget kitna final hua tha? Har kisi ko kuch aur yaad hota hai." |
| 0:20 | **Record**, show the question about consent, then **Cancel** | "Recording tabhi shuru hoti hai jab sabne haan kaha ho. Koi mana kare to ek button se delete." |
| 0:40 | **Add a file**, choose the demo meeting, "People from a meeting or class", **Add file** | "Call bhi record hoti hai. Yahan ek minute ki banayi hui meeting hai." |
| 0:55 | The transcript appears. Click a time to hear that line | "Hinglish, asli time ke saath." |
| 1:10 | **Separate the other voices**, tick, **Send and separate**. Press **Yes, use it** for Rohan, name the other one Priya | "Kaun kab bola. Ye awaaz ElevenLabs ko jaati hai, isliye pehle poochta hai." |
| 1:35 | **Decisions**, then **Tasks** | "Launch 21 March aur budget final hain. Dark mode abhi nahi. Payment ka test Priya karegi." |
| 2:00 | **Ask**, then **Brief** | "Poori meeting kuch lines mein, har baat ke saath uska time." |
| 2:20 | Type "Budget kitna final hua?", press **Ask**, click the time in the answer | "Jawab ke saath saboot. Wahi pal suno." |
| 2:45 | **My prompts**, **New prompt** "Client update", **Save** | "Jo roz poochte ho, use apna button bana lo." |

## Questions they may ask
- **Is it legal to record?** The app asks for everyone's agreement first and keeps a log of it.
- **Where is the data?** On the laptop. Sound goes to Groq for text, and to ElevenLabs only after a button. It is not
  encrypted on the laptop yet: that is the next security step, so no confidential meetings now.
- **Can it be wrong?** Yes, speech-to-text makes mistakes. That is why every answer shows the words and plays the moment.
- **How is it different?** No bot joins the call, it understands Hinglish, and it separates "discussed" from "decided".

## Film it again
`node scripts/demo.mjs <empty folder>` runs all of this by itself and films it. It uses about 5 Groq questions.
