import { useEffect, useState } from 'react'
import type { LiveState } from '../../shared/types'

/** What the user holds, for the words on the screen. */
/** For sentences: the website runs on both, so it cannot say which one. */
export const device = (): 'phone' | 'laptop' | 'device' => (window.recall.phone?.site ? 'device' : here())
export const here = (): 'phone' | 'laptop' => (window.recall.phone ? 'phone' : 'laptop')

const SMALL = '(max-width: 820px)'
/** The phone app on a small screen. On a wide one it uses the same layout as the laptop. */
export function useSmall(): boolean {
  const [small, setSmall] = useState(() => matchMedia(SMALL).matches)
  useEffect(() => {
    const m = matchMedia(SMALL)
    const look = (): void => setSmall(m.matches)
    m.addEventListener('change', look)
    return () => m.removeEventListener('change', look)
  }, [])
  return small && !!window.recall.phone
}

const IDLE: LiveState = { recordingId: null, app: '', startedAt: 0, suggestion: null, askEnd: false, error: null }

export function useLive(): LiveState {
  const [live, setLive] = useState(IDLE)
  useEffect(() => {
    void window.recall.getLive().then(setLive)
    return window.recall.onLive(setLive)
  }, [])
  return live
}

/** Seconds since a start time, ticking while it is set. */
export function useElapsed(startedAt: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!startedAt) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [startedAt])
  return startedAt ? Math.max(0, (now - startedAt) / 1000) : 0
}

/** The words of an error, without what Electron puts before them. */
export function errorText(e: unknown): string {
  return (e as Error).message.replace(/^Error invoking remote method '\w+': (\w*Error: )?/, '')
}

export function clock(seconds: number): string {
  const s = Math.floor(seconds)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  return `${h ? `${h}:` : ''}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

export function when(t: number): string {
  return new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function time(t: number): string {
  return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** Midnight of the day, in the user's own time zone. */
export function dayStart(t: number): number {
  return new Date(t).setHours(0, 0, 0, 0)
}

export function dayName(t: number): string {
  const today = dayStart(Date.now())
  if (dayStart(t) === today) return 'Today'
  if (dayStart(t) === dayStart(today - 1)) return 'Yesterday'
  return new Date(t).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

export function size(bytes: number): string {
  if (bytes < 1e6) return `${Math.round(bytes / 1000)} KB`
  return bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`
}

export function duration(seconds: number): string {
  const m = Math.round(seconds / 60)
  if (m < 1) return `${Math.round(seconds)} sec`
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

/** Electron puts its own words before the message. */
export const plain = (e: unknown): string => (e as Error).message.replace(/^.*?Error: /, '')
