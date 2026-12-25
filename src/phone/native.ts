import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/** Our own small Android part (android/.../RecallPlugin.java). In a browser it is not there. */
interface RecallPlugin {
  /** Locks and opens with a key that never leaves the phone's Keystore. */
  lock(o: { data: string }): Promise<{ data: string }>
  unlock(o: { data: string }): Promise<{ data: string }>
  /** Keeps the microphone working while the screen is off, with a notification. */
  startRecording(): Promise<void>
  stopRecording(): Promise<void>
  /** What was shared to the app before the page was ready. */
  takeShared(): Promise<{ path?: string; name?: string; type?: string; text?: string }>
  addListener(event: 'shared', cb: () => void): Promise<PluginListenerHandle>
}

export const native = Capacitor.isNativePlatform() ? registerPlugin<RecallPlugin>('Recall') : null
export const fileUrl = (path: string): string => Capacitor.convertFileSrc(path)
