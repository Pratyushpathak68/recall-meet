// First, as in the phone app: from here on everything uses the phone's Buffer.
import '../src/phone/globals'
import { Buffer as PhoneBuffer } from 'buffer/'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { meetingsIn } from '../server/calendar'
import { readBot } from '../server/bots'
import { makeConsent } from '../src/main/consent'
import { readWavRange, toPcm, WavWriter } from '../src/main/audio'
import { Safe } from '../src/main/safe'
import { Store } from '../src/main/store'
import { Disk, disk, PART, type Box, type Change, type FileInfo } from '../src/phone/disk'
import * as phoneCrypto from '../src/phone/node/crypto'
import { botName, defaultBotName, meetingLink } from '../src/shared/links'

// The shared code runs on the phone's files here, as it does in the phone app.
vi.mock('node:fs', () => import('../src/phone/node/fs'))
vi.mock('node:path', () => import('../src/phone/node/path'))

class MemoryBox implements Box {
  info = new Map<string, FileInfo>()
  data = new Map<string, Uint8Array>()
  full = false
  biggest = 0
  async files() { return [...this.info.values()] }
  async parts(id: number, from: number, to: number) {
    const out = new Map<number, Uint8Array>()
    for (let n = from; n < to; n++) if (this.data.has(`${id}/${n}`)) out.set(n, this.data.get(`${id}/${n}`)!)
    return out
  }
  async save(c: Change) {
    if (this.full) throw new Error('full')
    for (const p of c.gone) this.info.delete(p)
    for (const f of c.put) this.info.set(f.path, f)
    for (const id of c.goneIds) for (const k of [...this.data.keys()]) if (k.startsWith(`${id}/`)) this.data.delete(k)
    for (const p of c.parts) this.data.set(`${p.id}/${p.n}`, p.data)
    this.biggest = Math.max(this.biggest, c.parts.length)
  }
}

it('the phone encrypts exactly like the laptop', () => {
  const [key, iv, text] = [randomBytes(32), randomBytes(12), Buffer.from('Budget 50,000 है')]
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from('a/1'))
  const real = Buffer.concat([c.update(text), c.final(), c.getAuthTag()])
  const p = phoneCrypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from('a/1'))
  p.update(text)
  expect(Buffer.concat([p.final(), p.getAuthTag()]).equals(real)).toBe(true)
  const open = (about: string) => {
    const d = phoneCrypto.createDecipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(about))
    d.setAuthTag(real.subarray(-16))
    d.update(real.subarray(0, -16))
    return d.final().toString('utf8')
  }
  expect(open('a/1')).toBe('Budget 50,000 है')
  expect(() => open('b/1')).toThrow()
  expect(phoneCrypto.createHash('sha256').update('है').digest('hex')).toBe(createHash('sha256').update('है').digest('hex'))
  expect(PhoneBuffer.from('x').toString('hex')).toBe('78')
})

describe('files on the phone', () => {
  it('a long recording survives a restart, and its sound does not stay in memory', async () => {
    const box = new MemoryBox()
    await disk.open(box)
    const safe = new Safe(Buffer.alloc(32, 3))
    const store = new Store('meetings', safe)
    const m = store.create('Phone', makeConsent('everyone', null), 1_790_000_000_000)
    const w = new WavWriter(store.audioPath(m.id), safe)
    const wave = (s: number) => toPcm(new Float32Array(16_000).fill(0.001 * (s + 1)))
    for (let s = 0; s < 40; s++) {
      w.write(wave(s))
      if (s % 5 === 4) await disk.flush()
    }
    w.close()
    store.update(m.id, (x) => { x.status = 'done'; x.duration = 40 })
    await disk.flush()
    // Not the whole file again each time.
    expect(box.biggest).toBeLessThan(5)
    expect(() => readWavRange(store.audioPath(m.id), { start: 3, end: 4 }, safe)).toThrow('not in memory')

    await disk.open(box)
    const again = new Store('meetings', safe)
    again.recover()
    expect(again.rows()).toMatchObject([{ id: m.id, duration: 40, soundFile: 'wav' }])
    const path = again.audioPath(m.id)
    for (const s of [0, 7, 21, 39]) {
      await disk.bring(path, 4 + s * 32_028, 4 + (s + 1) * 32_028)
      expect(readWavRange(path, { start: s, end: s + 1 }, safe).equals(wave(s))).toBe(true)
    }
    expect(JSON.stringify([...box.data.values()].map((d) => Buffer.from(d).toString('latin1')))).not.toContain('Phone meeting')

    again.remove(m.id)
    await disk.flush()
    expect([box.info.size, box.data.size]).toEqual([0, 0])
  })

  it('a recording cut off in the middle is kept up to the last save', async () => {
    const box = new MemoryBox()
    await disk.open(box)
    const safe = new Safe(Buffer.alloc(32, 3))
    const store = new Store('meetings', safe)
    const m = store.create('Phone', makeConsent('everyone', null), 1_790_000_000_001)
    const w = new WavWriter(store.audioPath(m.id), safe)
    for (let s = 0; s < 12; s++) w.write(toPcm(new Float32Array(16_000).fill(0.1)))
    await disk.flush()
    w.write(toPcm(new Float32Array(16_000).fill(0.1)))
    // The phone closes the app here.
    await disk.open(box)
    const again = new Store('meetings', safe)
    again.recover()
    expect(again.get(m.id)).toMatchObject({ status: 'done', duration: 12, pending: [{ start: 0, end: 12 }] })
  })

  it('a full phone loses nothing that is still in memory', async () => {
    const box = new MemoryBox()
    const d = new Disk()
    await d.open(box)
    let told = 0
    d.failed = () => void told++
    d.write('a.wav', 0, new Uint8Array(PART * 2).fill(1))
    box.full = true
    await d.flush()
    box.full = false
    d.write('a.wav', PART * 2, new Uint8Array(10).fill(2))
    await d.flush()
    expect(told).toBe(1)
    const e = new Disk()
    await e.open(box)
    await e.bring('a.wav')
    expect([e.size('a.wav'), e.read('a.wav', PART * 2 - 1, 2)]).toEqual([PART * 2 + 10, new Uint8Array([1, 2])])
  })
})

it('only real Meet, Teams and Zoom links are taken from a text', () => {
  expect(meetingLink('Join: https://meet.google.com/abc-defg-hij?authuser=0 see you')).toEqual({ service: 'Google Meet', url: 'https://meet.google.com/abc-defg-hij' })
  expect(meetingLink('meet.google.com/abc-defg-hij')?.service).toBe('Google Meet')
  expect(meetingLink('<https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d>')?.service).toBe('Microsoft Teams')
  expect(meetingLink('https://us02web.zoom.us/j/81234567890?pwd=abc.1).')?.url).toBe('https://us02web.zoom.us/j/81234567890?pwd=abc.1')
  for (const bad of ['https://meet.google.com.evil.com/abc-defg-hij', 'https://evil.com/?u=https:meet.google.com', 'https://notzoom.us/j/1', 'https://zoom.us/pricing', 'https://a@zoom.us:99/j/1', 'https://youtube.com/watch?v=x', '']) expect(meetingLink(bad)).toBeNull()
})

it('the word Notetaker always stays in the name', () => {
  expect(defaultBotName('Asha')).toBe('Asha ka Notetaker')
  expect([botName('Riya'), botName(''), botName('Team notetaker'), botName('x'.repeat(90) + ' Notetaker')]).toEqual(['Riya Notetaker', 'Notetaker', 'Team notetaker', 'x'.repeat(48) + ' Notetaker'])
  expect(botName('<b>Riya</b>\n')).not.toMatch(/[<>\n]/)
})

it('a refused notetaker costs nothing', () => {
  const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 10, m)).toISOString()
  expect(readBot({ state: 'fatal_error', recording_state: 'not_started', events: [{ type: 'could_not_join_meeting', sub_type: 'request_to_join_denied', created_at: at(1) }] })).toEqual({ state: 'refused', why: 'The host did not let the notetaker in.', seconds: 0 })
  expect(readBot({ state: 'joined_recording_permission_denied', events: [{ type: 'recording_permission_denied', sub_type: 'host_denied_permission' }] })).toMatchObject({ state: 'refused', seconds: 0 })
  expect(readBot({ state: 'ended', recording_state: 'complete', events: [{ type: 'join_requested', created_at: at(0) }, { type: 'joined_meeting', created_at: at(5) }, { type: 'recording_permission_granted', created_at: at(6) }, { type: 'meeting_ended', created_at: at(36) }, { type: 'post_processing_completed', created_at: at(50) }] })).toEqual({ state: 'ready', why: null, seconds: 1800 })
  expect(readBot({ state: 'ended', recording_state: 'failed', events: [{ type: 'joined_meeting', created_at: at(5) }] })).toMatchObject({ state: 'failed', seconds: 0 })
})

it('the calendar gives calls with a link, also repeated, moved and cancelled ones', () => {
  const event = (lines: string) => `BEGIN:VEVENT\r\n${lines.trim().split('\n').map((x) => x.trim()).join('\r\n')}\r\nEND:VEVENT\r\n`
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\nBEGIN:VTIMEZONE\r\nTZID:Asia/Kolkata\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0530\r\nTZOFFSETTO:+0530\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n` +
    event(`UID:1\nDTSTAMP:20260101T000000Z\nDTSTART;TZID=Asia/Kolkata:20260105T100000\nDTEND;TZID=Asia/Kolkata:20260105T103000\nRRULE:FREQ=DAILY\nEXDATE;TZID=Asia/Kolkata:20260303T100000\nSUMMARY:Standup\nX-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij`) +
    event(`UID:1\nDTSTAMP:20260101T000000Z\nRECURRENCE-ID;TZID=Asia/Kolkata:20260304T100000\nDTSTART;TZID=Asia/Kolkata:20260304T150000\nDTEND;TZID=Asia/Kolkata:20260304T153000\nSUMMARY:Standup moved\nX-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij`) +
    event(`UID:2\nDTSTAMP:20260101T000000Z\nDTSTART:20260303T090000Z\nDTEND:20260303T100000Z\nSUMMARY:Client\nDESCRIPTION:Join https://us02web.zoom.us/j/81234567890?pwd=x`) +
    event(`UID:3\nDTSTAMP:20260101T000000Z\nDTSTART:20260303T110000Z\nDTEND:20260303T120000Z\nSUMMARY:Lunch`) +
    event(`UID:4\nDTSTAMP:20260101T000000Z\nSTATUS:CANCELLED\nDTSTART:20260303T110000Z\nDTEND:20260303T120000Z\nSUMMARY:Off\nLOCATION:https://meet.google.com/xxx-yyyy-zzz`) + 'END:VCALENDAR\r\n'
  const now = Date.UTC(2026, 2, 2, 0, 0)
  expect(meetingsIn(ics, now, 3).map((e) => [e.title, new Date(e.start).toISOString().slice(5, 16)])).toEqual([
    ['Standup', '03-02T04:30'], ['Client', '03-03T09:00'], ['Standup moved', '03-04T09:30']
  ])
})
