import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

const page = (text: string): string => `<!doctype html><meta charset="utf-8"><title>RecallMeet</title><body style="display:grid;place-items:center;height:100vh;margin:0;background:#0a2540;color:#fff;font:20px 'Segoe UI',sans-serif"><p>${text}</p>`
let cancel: (() => void) | null = null

/** Waits on this laptop for the browser to come back from Google. Only one at a time. */
export function googleCode(start: (port: number) => Promise<string>, open: (url: string) => Promise<void>, minutes = 5): Promise<string> {
  cancel?.()
  return new Promise((ok, fail) => {
    const server = createServer((req, res) => {
      const q = new URL(req.url ?? '/', 'http://x').searchParams
      const [code, error] = [q.get('google'), q.get('google_error')]
      if (!code && !error) return void res.writeHead(404).end()
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(page(code ? 'Done. You can close this page and go back to RecallMeet.' : 'You were not signed in. Go back to RecallMeet to try again.'))
      end(() => (code ? ok(code) : fail(new Error(error === 'cancelled' ? 'You stopped the Google sign-in.' : 'Google did not confirm the sign-in. Please try again.'))))
    })
    const timer = setTimeout(() => end(() => fail(new Error('The Google sign-in took too long. Please try again.'))), minutes * 60_000)
    const end = (then: () => void): void => {
      clearTimeout(timer)
      cancel = null
      server.close()
      then()
    }
    cancel = () => end(() => fail(new Error('Started again.')))
    server.on('error', (e) => end(() => fail(e)))
    server.listen(0, '127.0.0.1', () => {
      start((server.address() as AddressInfo).port).then(open).catch((e: Error) => end(() => fail(e)))
    })
  })
}
