import type { Api } from '../../shared/types'

declare global {
  interface Window {
    recall: Api
    recallCompress: (id: string) => Promise<'done' | 'later'>
    recallCapture: { start(withMic: boolean): Promise<void>; stop(): void }
  }
}
