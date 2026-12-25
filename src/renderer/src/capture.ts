export {}

const RATE = 16_000

// Channel 0 is the laptop's sound, channel 1 is the mic. Keeping them apart is
// what later tells "You" from "Others". Runs on the audio clock, so silence is
// written too and times stay correct.
const WORKLET = `
registerProcessor('recall-pcm', class extends AudioWorkletProcessor {
  constructor() { super(); this.reset() }
  reset() { this.a = new Float32Array(1600); this.b = new Float32Array(1600); this.n = 0 }
  process(inputs) {
    const [a, b] = inputs[0]
    for (let i = 0; i < 128; i++) {
      this.a[this.n] = a ? a[i] : 0
      this.b[this.n] = b ? b[i] : 0
      if (++this.n === 1600) {
        this.port.postMessage([this.a.buffer, this.b.buffer], [this.a.buffer, this.b.buffer])
        this.reset()
      }
    }
    return true
  }
})`

let cleanup: (() => void) | null = null

function stop(): void {
  cleanup?.()
  cleanup = null
}

async function start(withMic: boolean): Promise<void> {
  stop()
  const screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
  // Only the sound is wanted; the picture is dropped at once and never stored.
  screen.getVideoTracks().forEach((t) => t.stop())
  const sound = screen.getAudioTracks()[0]
  if (!sound) throw new Error('Windows did not share the laptop sound.')

  let mic: MediaStream | null = null
  if (withMic) {
    // No mic, or mic access turned off: still record the meeting itself.
    mic = await navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .catch(() => null)
  }

  const ctx = new AudioContext({ sampleRate: RATE })
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
  let closed = false
  const close = (): void => {
    closed = true
    sound.stop()
    mic?.getTracks().forEach((t) => t.stop())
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
  const merger = ctx.createChannelMerger(2)
  ctx.createMediaStreamSource(new MediaStream([sound])).connect(merger, 0, 0)
  if (mic) ctx.createMediaStreamSource(mic).connect(merger, 0, 1)
  const node = new AudioWorkletNode(ctx, 'recall-pcm', { channelCount: 2, channelCountMode: 'explicit' })
  node.port.onmessage = (e: MessageEvent<[ArrayBuffer, ArrayBuffer]>) => {
    if (!closed) window.recall.sendAudio(e.data[0], e.data[1])
  }
  merger.connect(node)
  // The node outputs silence; connecting it keeps the audio clock running.
  node.connect(ctx.destination)
  await ctx.resume()

  for (const t of [sound, ...(mic?.getTracks() ?? [])]) {
    t.addEventListener('ended', () => {
      if (!closed) window.recall.captureFailed('A sound device was removed')
    })
  }
  cleanup = close
}

window.recallCapture = { start, stop }
