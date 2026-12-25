export {}
const RATE = 16_000

// Runs on the audio clock, so silence is written too and times stay right.
const WORKLET = `
registerProcessor('recall-mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.a = new Float32Array(1600); this.n = 0 }
  process(inputs) {
    const a = inputs[0][0]
    for (let i = 0; i < 128; i++) {
      this.a[this.n] = a ? a[i] : 0
      if (++this.n === 1600) { this.port.postMessage(this.a.buffer, [this.a.buffer]); this.a = new Float32Array(1600); this.n = 0 }
    }
    return true
  }
})`

let cleanup: (() => void) | null = null
export function stopMic(): void {
  cleanup?.()
  cleanup = null
}

/** The phone's own microphone. Android does not let an app hear the calls of another app. */
export async function startMic(sound: (pcm: Float32Array) => void, lost: () => void): Promise<void> {
  stopMic()
  // A teacher is far away: without these, quiet speech is not cut away as noise.
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }).catch((e: Error) => {
    throw new Error(e.name === 'NotAllowedError' ? 'RecallMeet may not use the microphone. Allow it in the phone\'s settings.' : 'The microphone could not be opened. Another app may be using it.')
  })
  const ctx = new AudioContext({ sampleRate: RATE })
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
  let closed = false
  // Without this the screen goes dark and a browser stops the microphone.
  let awake: WakeLockSentinel | null = null
  const stayAwake = (): void => {
    if (!closed && document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').then((l) => (closed ? void l.release() : void (awake = l)), () => {})
  }
  const close = (): void => {
    closed = true
    mic.getTracks().forEach((t) => t.stop())
    document.removeEventListener('visibilitychange', stayAwake)
    void awake?.release().catch(() => {})
    void ctx.close()
  }
  try {
    await ctx.audioWorklet.addModule(url)
  } catch (e) {
    close()
    throw e
  } finally {
    URL.revokeObjectURL(url)
  }
  const node = new AudioWorkletNode(ctx, 'recall-mic', { channelCount: 1, channelCountMode: 'explicit' })
  node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
    if (!closed) sound(new Float32Array(e.data))
  }
  ctx.createMediaStreamSource(mic).connect(node)
  // The node gives silence; connecting it keeps the clock running.
  node.connect(ctx.destination)
  await ctx.resume()
  mic.getAudioTracks()[0].addEventListener('ended', () => {
    if (!closed) lost()
  })
  document.addEventListener('visibilitychange', stayAwake)
  stayAwake()
  cleanup = close
}
