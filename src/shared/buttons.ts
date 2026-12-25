/** Ready buttons. ask: what the AI is asked. Without it, the answer comes from checked data and costs nothing. */
export const BUTTONS: { key: string; label: string; ask?: string }[] = [
  { key: 'brief', label: 'Brief', ask: 'Write a brief of at most 5 short lines: what it was about, what was decided, what is still open, and what happens next. Call something decided only if the Decisions list says FINAL.' },
  { key: 'actions', label: 'Action items' },
  { key: 'mine', label: 'My tasks' },
  { key: 'decisions', label: 'Decisions' },
  { key: 'missed', label: 'What did I miss?', ask: 'The user joined late. Tell them in at most 6 short lines what was said before they came, most important first.' },
  { key: 'followup', label: 'Follow-up message', ask: 'Write a short, friendly follow-up message to the people in the meeting, ready to paste in email or WhatsApp: thanks, what was decided, who does what by when, what is open. Do not invent names. Leave out what was not said.' },
  { key: 'study', label: 'Study notes', ask: 'Write study notes: short headings with key points under them, then 5 practice questions with answers. Use only what was taught.' }
]
export const MAX_PROMPTS = 20
