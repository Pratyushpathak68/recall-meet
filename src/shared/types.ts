import type { MailBox, MailDraft } from './mail'
import type { BotView, CalendarEvent } from './links'
export type Source = 'them' | 'you'

export interface Segment {
  source: Source
  /** Seconds from the start of the recording. */
  start: number
  end: number
  text: string
  /** What the speech service wrote, kept when the user corrected the line. */
  original?: string
  /** Set when the voices were separated, or by hand: 'S1', 'S2'..., 'you' or 'them'. Otherwise the source says it. */
  speaker?: string
}

export interface Range {
  start: number
  end: number
}

/** A part without text. No source: the mixed sound of both sides. */
export interface Pending extends Range {
  source?: Source
}

/** A place in a recording that an answer points to. */
export interface Cite {
  meetingId: string
  meetingTitle: string
  startedAt: number
  source: Source
  start: number
  /** Exact words, found in the transcript by code. */
  quote?: string
}

export interface Answer {
  /** Places are written as [#0], [#1]: numbers in cites. */
  text: string
  cites: Cite[]
  /** False: the meetings do not say it. */
  found: boolean
  /** What the user should check by hand. */
  warning: string | null
}

export interface ChatTurn extends Answer {
  id: string
  at: number
  /** The button or saved prompt it came from. */
  label: string | null
  question: string
  /** The transcript it was made from. */
  key: string
}

/** Something important that was said, for long meetings. */
export interface Point {
  source: Source
  start: number
  text: string
  main: boolean
}

export interface TaskFields {
  text: string
  /** "You", "Others", a name that was said, or null when it was not mentioned. */
  owner: string | null
  /** As it was said, like "Friday tak". */
  due: string | null
}

export interface Task extends TaskFields {
  id: string
  /** What the AI found. Stays when the user changes the task. */
  ai: TaskFields
  evidence: Evidence
  done: boolean
  /** When the user changed or finished it. */
  touchedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface TaskView extends Task {
  meetingId: string
  meetingTitle: string
  startedAt: number
}

export interface Prompt {
  id: string
  name: string
  text: string
  order: number
  updatedAt: number
  deleted?: boolean
}

export const DECISION_STATUS = [
  'FINAL_DECISION', 'ACCEPTED', 'REJECTED', 'DEFERRED', 'UNRESOLVED', 'UNDER_DISCUSSION', 'IDEA_PROPOSED'
] as const
export type DecisionStatus = (typeof DECISION_STATUS)[number]

/** Exact words from the transcript. source + start name the line, so it can be played. */
export interface Evidence {
  source: Source
  start: number
  end: number
  quote: string
}

export interface DecisionLink {
  meetingId: string
  decisionId: string
  /** replaces: the same question got another answer. same: said again. discusses: talked about, not changed. */
  relation: 'replaces' | 'same' | 'discusses'
  /** Set when the user said the link is wrong. The link stays for the record. */
  removedAt?: number
}

export interface Decision {
  id: string
  topic: string
  text: string
  /** What the AI found. Never changed by a correction. */
  ai: {
    status: DecisionStatus
    /** The AI's own estimate from 0 to 1, not a measured chance. */
    confidence: number
    reason: string
    /** The outcome was said in words, not only inferred. */
    explicit: boolean
    /** What the model first said, when our evidence check lowered it. */
    lowered?: DecisionStatus
  }
  /** The original statement. */
  proposal: Evidence
  /** The words that settled it, when there are any. */
  outcome: Evidence | null
  /** The part of the talk around it, in seconds. */
  context: Range
  link?: DecisionLink
  corrections: { from: DecisionStatus; to: DecisionStatus; at: number }[]
  /** When the user checked it, with or without a change. */
  verifiedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface DecisionRef {
  meetingId: string
  decisionId: string
  meetingTitle: string
  startedAt: number
  text: string
}

export interface DecisionView extends Decision {
  meetingId: string
  meetingTitle: string
  startedAt: number
  status: DecisionStatus
  /** "You", "Others", or null when one mixed sound does not tell. */
  speaker: string | null
  around: (Segment & { who: string | null })[]
  replacedBy: DecisionRef | null
  previous: (DecisionRef & { relation: DecisionLink['relation'] }) | null
}

export interface DecisionAnswer {
  text: string
  items: DecisionView[]
  /** Finished meetings with text that were not checked for decisions yet. */
  unchecked: number
}

/** everyone: all were told and agreed. standing: agreed in advance. solo: no other participants. */
export type ConsentBasis = 'everyone' | 'standing' | 'solo'

export interface Consent {
  basis: ConsentBasis
  statement: string
  confirmedAt: number
  noticeCopiedAt: number | null
}

export interface Meeting {
  id: string
  title: string
  app: string
  startedAt: number
  duration: number
  status: 'recording' | 'importing' | 'done'
  /** Parts of the recording that could not be transcribed yet. */
  pending: Pending[]
  /** How far the text is, while it is still being made. Lets a crash lose nothing. */
  textUntil?: Partial<Record<Source, number>>
  /** Languages that were heard, as named by the speech service. */
  languages?: string[]
  consent: Consent
  decisions?: Decision[]
  /** The transcript that was checked, so an unchanged one is never paid for twice. */
  decisionsKey?: string
  /** Earlier results that a new check replaced. */
  decisionsBefore?: { at: number; decisions: Decision[] }[]
  /** Made together from one transcript, named by notesKey. */
  points?: Point[]
  tasks?: Task[]
  notesKey?: string
  /** The account it belongs to. Missing: made without a login. */
  ownerId?: string
  /** Keep only on this laptop: never sent to our server. */
  private?: boolean
  /** When the old sound was removed by itself. Only about this laptop. */
  soundRemovedAt?: number
  /** Names the user gave to speakers. */
  speakers?: Record<string, string>
  /** When ElevenLabs separated the voices. */
  voicesAt?: number
}

export interface User {
  id: string
  name: string
  email: string
  /** Signs in with Google, so there is no password. */
  google?: boolean
}

export interface Account {
  /** False when this version has no server to log in to. */
  available: boolean
  user: User | null
  /** login: the server wants a new login. */
  state: 'idle' | 'saving' | 'offline' | 'error' | 'login'
  error: string | null
  savedAt: number | null
}

/** What the server says about the user's plan. */
export interface Plan {
  canBuy: boolean
  /** Razorpay's test mode: no real money. */
  test: boolean
  days: number
  /** Prices in paise. */
  tiers: { id: string; name: string; price: number; hours: number; questions: number; bot: number }[]
  /** Who gets the sound and the text. */
  services: string[]
  /** Free text and AI with the server's own key, per day. null or missing: the server gives none. */
  free?: { seconds: number; requests: number; secondsLeft: number; requestsLeft: number; /** When the free days end. */ until?: number } | null
  pro: { name: string; until: number; seconds: number; requests: number; secondsLeft: number; requestsLeft: number } | null
}

export interface MeetingRow extends Meeting {
  audioBytes: number
  /** null: the sound is not on this laptop. */
  soundFile: 'wav' | 'webm' | null
  /** Saved answers and prompts. */
  answers: number
}

export interface MeetingDetail extends Meeting {
  segments: Segment[]
  chat: ChatTurn[]
}

/** Text being made from saved audio. */
export type TextJob = { state: 'queued' | 'working' } | { state: 'waiting'; until: number } | { state: 'stopped'; error: string }

export interface MeetingView extends MeetingDetail {
  job: TextJob | null
  decisionJob: TextJob | null
  /** none: not checked. old: the transcript changed after the check. */
  decisionState: 'none' | 'old' | 'ready'
  notesJob: TextJob | null
  voicesJob: TextJob | null
  /** Changes when the transcript or a speaker name does. */
  transcriptKey: string
  notesState: 'none' | 'old' | 'ready'
}

/** Where the Groq key comes from. The key itself never reaches the window. */
export type KeyFrom = 'saved' | 'env' | 'none'
export type Service = 'groq' | 'elevenlabs'

export type AutoMode = 'auto' | 'ask' | 'off'
export type Language = 'auto' | 'hi' | 'en'

export interface Settings {
  autoMode: AutoMode
  language: Language
  recordMic: boolean
  /** Off: no sound ever leaves the laptop. */
  makeText: boolean
  openAtLogin: boolean
  /** The user has read and accepted the recording rules. */
  consentAccepted: boolean
  /** When the user declared that people in their meetings agreed in advance. */
  standingConsentAt: number | null
  /** Remove the sound after this many days, once it has text. 0: never. */
  keepSoundDays: number
  /** The user agreed that sound and text go through our server to the Pro services. */
  usePro: boolean
}

export interface LiveState {
  recordingId: string | null
  app: string
  /** 0 while recording is still starting. */
  startedAt: number
  /** A meeting that was noticed but is not being recorded. */
  suggestion: string | null
  /** The call window is gone but there is still sound: ask if the call is over. */
  askEnd: boolean
  error: string | null
}

/** Only on a phone. */
export interface PhoneApi {
  /** Only on the website, which has the same screens. `installer`: where the Windows app is, once it is online. */
  site?: { installer: string | null }
  /** An address the player can use. */
  soundUrl(id: string, kind: 'wav' | 'webm'): Promise<string>
  /** Something was shared to the app from another one. */
  onShared(cb: (what: { file?: File; text?: string }) => void): () => void
  bots(): Promise<{ ready: boolean; secondsLeft: number; bots: BotView[] }>
  sendBot(ask: { link: string; name: string; title: string; agreed: boolean; at: number | null }): Promise<BotView>
  removeBot(id: string): Promise<void>
  botSound(id: string, title: string): Promise<File>
  /** The calendar's secret address, kept encrypted on the phone. */
  calendar(): Promise<{ set: boolean; events: CalendarEvent[] }>
  setCalendar(address: string | null): Promise<void>
}

export interface Api {
  /** Missing on a laptop. */
  phone?: PhoneApi
  getSettings(): Promise<Settings>
  saveSettings(patch: Partial<Settings>): Promise<Settings>
  getLive(): Promise<LiveState>
  /** Refused unless the user confirms who agreed. */
  start(basis: 'everyone' | 'solo'): Promise<void>
  stop(from: 'window' | 'pill'): Promise<void>
  /** Answers askEnd: the call is not over. */
  keepGoing(): Promise<void>
  /** Someone objected: stops and deletes the current recording. */
  withdraw(): Promise<void>
  /** Copies the "may I record?" message for the meeting chat. */
  copyNotice(): Promise<void>
  dismissSuggestion(): Promise<void>
  list(): Promise<MeetingRow[]>
  getMeeting(id: string): Promise<MeetingView | null>
  /** Replaces the text of one line. */
  correct(id: string, source: Source, start: number, text: string): Promise<void>
  /** Makes text for the parts that have none. */
  finishText(id: string): Promise<void>
  copyText(id: string): Promise<void>
  /** Asks first when recordings would be removed at once. */
  setKeepSound(days: number): Promise<Settings>
  /** For making a recording smaller: the next 10 seconds, or null to stop. */
  readSound(id: string, at: number): Promise<ArrayBuffer | null>
  saveSound(id: string, data: ArrayBuffer): Promise<void>
  keyFrom(service?: Service): Promise<KeyFrom>
  /** Decisions of one meeting, or of all. */
  listDecisions(meetingId?: string): Promise<DecisionView[]>
  findDecisions(meetingId: string): Promise<void>
  /** Sets the status after a human check. The same status only marks it as checked. */
  correctDecision(meetingId: string, decisionId: string, status: DecisionStatus): Promise<void>
  /** Says that the link to an earlier decision is wrong. */
  unlinkDecision(meetingId: string, decisionId: string): Promise<void>
  askDecisions(question: string): Promise<DecisionAnswer>
  /** Tasks of one meeting, or of all. */
  listTasks(meetingId?: string): Promise<TaskView[]>
  findTasks(meetingId: string): Promise<void>
  changeTask(meetingId: string, taskId: string, change: Partial<TaskFields & { done: boolean }>): Promise<void>
  /** Reminders, work for others and daily plans, by email from our server. */
  mailBox(): Promise<MailBox>
  /** Sets one. Only after the user checked the email. */
  addMail(draft: MailDraft): Promise<void>
  removeMail(id: string): Promise<void>
  /** Sends a code to the user's own address, and checks it. */
  mailCode(): Promise<void>
  proveMail(code: string): Promise<void>
  /** Saved with the meeting. */
  askMeeting(meetingId: string, question: string): Promise<ChatTurn>
  /** A ready button or a saved prompt. before: only what was said before this second. */
  runPrompt(meetingId: string, key: string, options: { again?: boolean; before?: number }): Promise<ChatTurn>
  removeTurn(meetingId: string, turnId: string): Promise<void>
  /** All meetings since a time. Not saved. */
  askAll(question: string, since: number, before: { question: string; answer: string } | null): Promise<Answer>
  listPrompts(): Promise<Prompt[]>
  savePrompt(p: { id?: string; name: string; text: string }): Promise<Prompt>
  removePrompt(id: string): Promise<void>
  movePrompt(id: string, by: 1 | -1): Promise<void>
  copy(text: string): Promise<void>
  /** Sends the sound to ElevenLabs. agreed: the user confirmed it in the window. */
  separateVoices(meetingId: string, agreed: boolean): Promise<void>
  nameSpeaker(meetingId: string, speaker: string, name: string): Promise<void>
  setSpeaker(meetingId: string, source: Source, start: number, speaker: string): Promise<void>
  getAccount(): Promise<Account>
  login(email: string, password: string): Promise<void>
  /** Opens Google's own page. On a phone the page may leave and come back. */
  signInGoogle(): Promise<void>
  register(name: string, email: string, password: string): Promise<void>
  logout(): Promise<void>
  deleteAccount(password: string): Promise<void>
  syncNow(): Promise<void>
  /** null: not logged in, or the server cannot be reached. `ask`: look on the server first. */
  getPlan(ask?: boolean): Promise<Plan | null>
  /** Opens the payment page in the browser. */
  buyPlan(id: string): Promise<void>
  /** Text and AI can be made now, with a Groq key or with Pro. */
  textReady(): Promise<{ text: boolean; voices: boolean }>
  /** Asks where to save. Gives the number of meetings, or null when the user cancelled. */
  saveBackup(password: string, withSound: boolean): Promise<number | null>
  restoreBackup(password: string): Promise<{ added: number; already: number } | null>
  /** Keep only on this laptop, or allow saving online again. */
  setPrivate(meetingId: string, on: boolean): Promise<void>
  /** Checks the key with Groq, then stores it encrypted. */
  saveKey(key: string, service?: Service): Promise<void>
  removeKey(service?: Service): Promise<void>
  /** `from`: a call the notetaker recorded. */
  importBegin(basis: 'everyone' | 'solo', name: string, from?: { app: string; startedAt: number }): Promise<string>
  importAudio(id: string, samples: ArrayBuffer): Promise<void>
  importEnd(id: string): Promise<void>
  importCancel(): Promise<void>
  rename(id: string, title: string): Promise<void>
  /** Asks the user first. Resolves to false when they cancel. */
  remove(id: string): Promise<boolean>
  openMain(): Promise<void>
  sendAudio(them: ArrayBuffer, you: ArrayBuffer): void
  captureFailed(message: string): void
  onLive(cb: (s: LiveState) => void): () => void
  onMeetings(cb: () => void): () => void
  /** The tray asked to record: show the consent question. */
  onAskConsent(cb: () => void): () => void
}
