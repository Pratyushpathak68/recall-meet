# Who said what

| Where | How | What the user sees |
|---|---|---|
| Laptop | Mic and laptop sound are recorded separately | You / Others |
| Laptop, after "Separate the voices" | ElevenLabs Scribe v3 hears who is who (user's own key, 4.5 free hours) | You / Speaker 1 / Speaker 2 |
| Without any key | The user picks the speaker of a line by hand | Any name |
| Bot (phone) | The meeting service gives participant names | Real names |
| Class, one mic | Scribe v3 separates voices | Speaker 1 / Speaker 2 |

## Turning "Speaker 1" into a name
1. The user taps the label once and types the name; every line of that speaker changes.
2. If the calendar has the guest list, offer those names as choices.
3. If someone says "main Rahul bol raha hoon", suggest that name. The user confirms; never apply it alone.

Labels are per meeting. Remembering a voice across meetings needs voice fingerprints, which are sensitive
personal data, so that stays out unless each speaker agrees.

## How it is stored (built)
`speaker` on a `Segment` ('S1', 'S2', 'you', 'them'), and `speakers` (label -> name) on the `Meeting`. `source` stays: it
removes echo and names a line in decisions, tasks and answers. Groq's text is kept; ElevenLabs only says who spoke, so
corrections and evidence stay right. A new name marks tasks and answers as old, because they show names. Not decisions.

## Privacy
The whole sound goes to ElevenLabs, and its free plan may keep it (no-storage mode is only for enterprise customers).
So it never happens by itself: the user presses a button, and for a call confirms that everyone agreed to this too.
The consent log notes it. The request message for meetings names only Groq.

## Known weak spots
- Two people talking at once, or very short replies like "haan"
- Similar voices, or several people sharing one laptop (even the bot then shows one name)
- Without headphones the mic hears the speakers; `dropEcho` in `src/main/text.ts` removes repeats
- Live labels can change; so voices are separated only after the meeting
