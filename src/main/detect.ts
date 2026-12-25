import { execFile } from 'node:child_process'

// A call is noticed in two ways, and either is enough:
// 1. The registry list of apps that hold the microphone (LastUsedTimeStop = 0 means
//    "still in use"). Newer Windows 11 no longer updates it: on build 26300 a live
//    mic did not show up (checked 2026-12-25).
// 2. The title of the call's own window. Works everywhere, but the title goes away
//    when the user opens another tab, so its absence does not prove the call is over.
// A small helper program that asks Windows directly was tried and dropped: Smart App
// Control blocks unsigned programs. It can come back once the app is code-signed.
const KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone'

export function parseMicUsers(output: string): string[] {
  const users: string[] = []
  let current = ''
  for (const raw of output.split(/\r?\n/)) {
    if (/^HKEY_/i.test(raw)) current = raw.trim().split('\\').pop() ?? ''
    else if (/LastUsedTimeStop\s+REG_QWORD\s+0x0\s*$/i.test(raw) && current) {
      users.push((current.split('#').pop() ?? current).toLowerCase())
    }
  }
  return users
}

export function readMicUsers(): Promise<string[]> {
  return new Promise((resolve) => {
    execFile('reg', ['query', KEY, '/s', '/v', 'LastUsedTimeStop'], { windowsHide: true, timeout: 5000 }, (err, out) =>
      resolve(err ? [] : parseMicUsers(out))
    )
  })
}

const APPS: [RegExp, string][] = [
  [/^zoom\.exe$/, 'Zoom'],
  [/^(ms-teams|teams)\.exe$|^msteams_/, 'Microsoft Teams'],
  [/^(webex|ciscocollabhost|webexmta|atmgr)\.exe$/, 'Webex'],
  [/^slack\.exe$/, 'Slack']
]
const BROWSER = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc|comet)\.exe$/
const TITLES: [RegExp, string][] = [
  [/^Meet\s*[-–—:]\s*\S|^Google Meet\b/, 'Google Meet'],
  [/\bMicrosoft Teams\b/, 'Microsoft Teams'],
  [/\bZoom (Meeting|Workplace|Webinar)\b/, 'Zoom'],
  [/\bWebex\b/, 'Webex']
]

// Titles that only a running call has. The start pages of these apps must not match.
// The Teams ones are from memory and still need a check with a real call.
const CALL_TITLES: [RegExp, string][] = [
  [/^(Google Meet - )?Meet\s*[-–—:]\s*\S/, 'Google Meet'],
  [/^Zoom (Meeting|Webinar)\b/, 'Zoom'],
  [/^(Meeting|Call) (with|in)\b.*\| Microsoft Teams\b/, 'Microsoft Teams']
]

export interface Detection {
  app: string
  /** false: a browser is using the mic, but no meeting page is in front. */
  sure: boolean
  /** Seen only by its window title, see above. */
  byTitle?: boolean
}

export function detectMeeting(micUsers: string[], windowTitles: string[]): Detection | null {
  for (const [re, app] of APPS) if (micUsers.some((u) => re.test(u))) return { app, sure: true }
  if (micUsers.some((u) => BROWSER.test(u))) {
    for (const [re, app] of TITLES) if (windowTitles.some((t) => re.test(t))) return { app, sure: true }
    return { app: 'Browser call', sure: false }
  }
  for (const [re, app] of CALL_TITLES) if (windowTitles.some((t) => re.test(t))) return { app, sure: true, byTitle: true }
  return null
}

/** 'ask-end': the call window has been gone for long, but there is still sound. */
export type Action = 'start' | 'suggest' | 'stop' | 'ask-end' | 'clear' | null

/** Turns a stream of detections into start/stop decisions. */
export class MeetingWatcher {
  private seen = 0
  private goneAt = 0
  private handled = false
  private suggested = false
  private byTitle = false

  constructor(private confirm = 2, private graceMs = 45_000, private maxGraceMs = 300_000) {}

  /** Call after a manual start or stop, so the same call is not acted on twice. */
  markHandled(): void {
    this.handled = true
  }

  /** The user said the call is still going. */
  keepGoing(now: number): void {
    this.goneAt = now
  }

  step(d: Detection | null, s: { now: number; autoRecording: boolean; recording: boolean; quietMs: number; auto: boolean }): Action {
    if (d) {
      this.goneAt = 0
      this.byTitle = !!d.byTitle
      this.seen++
      if (s.recording || this.handled || this.seen < this.confirm) return null
      if (d.sure && s.auto) {
        this.handled = true
        return 'start'
      }
      if (this.suggested) return null
      this.suggested = true
      return 'suggest'
    }
    if (!this.goneAt) this.goneAt = s.now
    const gone = s.now - this.goneAt
    if (s.autoRecording) {
      // Some apps let go of the mic on mute, so also wait for the call to go quiet.
      const quiet = this.byTitle ? this.graceMs * 2 : this.graceMs
      if (gone >= this.graceMs && s.quietMs >= quiet) {
        this.reset()
        return 'stop'
      }
      if (gone < this.maxGraceMs) return null
      // Never cut a call that is only hidden behind another tab: ask instead.
      if (this.byTitle) return 'ask-end'
      this.reset()
      return 'stop'
    }
    // A short mic drop (mute) must not make a call the user already stopped look new.
    if (this.handled && gone < this.graceMs) return null
    const wasSuggested = this.suggested
    this.reset()
    return wasSuggested ? 'clear' : null
  }

  private reset(): void {
    this.seen = 0
    this.handled = false
    this.suggested = false
  }
}
