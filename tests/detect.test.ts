import { describe, expect, it } from 'vitest'
import { detectMeeting, MeetingWatcher, parseMicUsers } from '../src/main/detect'

const K = 'HKEY_CURRENT_USER\\Software\\...\\microphone'
const reg = `
${K}\\MSTeams_8wekyb3d8bbwe
    LastUsedTimeStop    REG_QWORD    0x0

${K}\\NonPackaged\\C:#Program Files#Google#Chrome#Application#chrome.exe
    LastUsedTimeStop    REG_QWORD    0x1dd4460a1b2c3d4

${K}\\NonPackaged\\C:#Users#A B#AppData#Roaming#Zoom#bin#Zoom.exe
    LastUsedTimeStop    REG_QWORD    0x0
End of search: 3 match(es) found.`

describe('mic users', () => {
  it('lists only apps that still hold the mic', () => {
    expect(parseMicUsers(reg)).toEqual(['msteams_8wekyb3d8bbwe', 'zoom.exe'])
  })
})

describe('detectMeeting', () => {
  const meet = ['Meet - abc-defg-hij - Google Chrome']
  it.each([
    [['zoom.exe'], [], { app: 'Zoom', sure: true }],
    [['msteams_8wekyb3d8bbwe'], [], { app: 'Microsoft Teams', sure: true }],
    [['chrome.exe'], meet, { app: 'Google Meet', sure: true }],
    [['msedge.exe'], ['Chat | Microsoft Teams - Microsoft Edge'], { app: 'Microsoft Teams', sure: true }],
    [['chrome.exe'], ['How to use Google Meet - YouTube - Google Chrome'], { app: 'Browser call', sure: false }],
    [[], meet, { app: 'Google Meet', sure: true, byTitle: true }],
    [[], ['Zoom Meeting'], { app: 'Zoom', sure: true, byTitle: true }],
    [[], ['Meeting with [NAME] | Microsoft Teams'], { app: 'Microsoft Teams', sure: true, byTitle: true }],
    [[], ['Google Meet - Google Chrome', 'Zoom Workplace', 'Chat | [NAME] | Microsoft Teams', 'Meet the team - Google Chrome'], null],
    [['obs64.exe', 'whatsapp.exe'], [], null]
  ])('%j with %j', (mics, titles, want) => expect(detectMeeting(mics, titles)).toEqual(want))
})

describe('MeetingWatcher', () => {
  const zoom = { app: 'Zoom', sure: true }
  const base = { autoRecording: false, recording: false, quietMs: 0, auto: true }
  const rec = { ...base, autoRecording: true, recording: true }

  it('starts on the second sighting, only once', () => {
    const w = new MeetingWatcher()
    expect(w.step(zoom, { ...base, now: 0 })).toBeNull()
    expect(w.step(zoom, { ...base, now: 3000 })).toBe('start')
    expect(w.step(zoom, { ...rec, now: 6000 })).toBeNull()
  })
  it('asks when unsure or when the user wants to be asked', () => {
    for (const [d, auto] of [[{ app: 'Browser call', sure: false }, true], [zoom, false]] as const) {
      const w = new MeetingWatcher()
      w.step(d, { ...base, auto, now: 0 })
      expect(w.step(d, { ...base, auto, now: 3000 })).toBe('suggest')
      expect(w.step(d, { ...base, auto, now: 6000 })).toBeNull()
      expect(w.step(null, { ...base, auto, now: 9000 })).toBe('clear')
    }
  })
  it('survives mute while others talk, and stops when the call is quiet', () => {
    const w = new MeetingWatcher()
    w.step(zoom, { ...base, now: 0 })
    w.step(zoom, { ...base, now: 1 })
    expect(w.step(null, { ...rec, now: 10_000, quietMs: 0 })).toBeNull()
    expect(w.step(null, { ...rec, now: 60_000, quietMs: 1000 })).toBeNull()
    expect(w.step(null, { ...rec, now: 61_000, quietMs: 46_000 })).toBe('stop')
  })
  it('stops after five minutes even if music keeps playing', () => {
    const w = new MeetingWatcher()
    w.step(null, { ...rec, now: 1 })
    expect(w.step(null, { ...rec, now: 300_002, quietMs: 0 })).toBe('stop')
  })
  it('asks before stopping when the call may only be behind another tab', () => {
    const w = new MeetingWatcher()
    const meet = { app: 'Google Meet', sure: true, byTitle: true }
    w.step(meet, { ...base, now: 0 })
    w.step(meet, { ...base, now: 1 })
    w.step(null, { ...rec, now: 10 })
    expect(w.step(null, { ...rec, now: 60_000, quietMs: 50_000 })).toBeNull()
    expect(w.step(null, { ...rec, now: 300_020, quietMs: 0 })).toBe('ask-end')
    w.keepGoing(300_030)
    expect(w.step(null, { ...rec, now: 303_000, quietMs: 0 })).toBeNull()
    expect(w.step(null, { ...rec, now: 400_000, quietMs: 91_000 })).toBe('stop')
  })
  it('does not restart a call the user stopped, but does record the next one', () => {
    const w = new MeetingWatcher()
    w.step(zoom, { ...base, now: 0 })
    w.step(zoom, { ...base, now: 1 })
    w.markHandled()
    w.step(null, { ...base, now: 3000 })
    w.step(zoom, { ...base, now: 6000 })
    expect(w.step(zoom, { ...base, now: 9000 })).toBeNull()
    w.step(null, { ...base, now: 12_000 })
    w.step(null, { ...base, now: 60_000 })
    w.step(zoom, { ...base, now: 63_000 })
    expect(w.step(zoom, { ...base, now: 66_000 })).toBe('start')
  })
})
