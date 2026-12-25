import { AudioBufferSink, AudioSample, AudioSampleSource, BufferSource, BufferTarget, canEncodeAudio, Input, Output, Quality, WEBM, WebMOutputFormat } from 'mediabunny'
import { Loudness, sameSound } from '../../shared/loudness'

const RATE = 16_000
const BITS = 24_000

/**
 * Makes a small Opus copy of a finished recording, listens to all of it again, and only
 * then lets the main process replace the big file. 'later': being played, or a recording runs.
 */
async function compress(id: string): Promise<'done' | 'later'> {
  const playing = (): boolean => !!document.querySelector(`audio[src*="${id}"]`)
  if (playing()) return 'later'
  const quality = new Quality({ bitrate: BITS })
  if (!(await canEncodeAudio('opus', { numberOfChannels: 1, sampleRate: RATE, quality }))) throw new Error('This laptop cannot make Opus sound')
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
  const source = new AudioSampleSource({ codec: 'opus', quality })
  output.addAudioTrack(source)
  await output.start()
  const before = new Loudness(RATE)
  for (let at = 0; ; ) {
    const pcm = await window.recall.readSound(id, at)
    if (!pcm) {
      await output.cancel()
      return 'later'
    }
    if (!pcm.byteLength) break
    const data = new Int16Array(pcm)
    const loud = new Float32Array(data.length)
    for (let i = 0; i < loud.length; i++) loud[i] = data[i] / 32767
    before.add(loud)
    const sample = new AudioSample({ data, format: 's16', numberOfChannels: 1, sampleRate: RATE, timestamp: at })
    await source.add(sample)
    sample.close()
    at += data.length / RATE
  }
  await output.finalize()
  const small = output.target.buffer
  if (!small) throw new Error('No sound was made')

  const input = new Input({ source: new BufferSource(small), formats: [WEBM] })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new Error('The small copy has no sound')
    let after: Loudness | null = null
    for await (const { buffer } of new AudioBufferSink(track).buffers()) (after ??= new Loudness(buffer.sampleRate)).add(buffer.getChannelData(0))
    if (!after || !sameSound(before, after)) throw new Error(`The small copy is not the same: ${before.seconds.toFixed(2)} s and ${after?.seconds.toFixed(2)} s`)
  } finally {
    input.dispose()
  }
  if (playing()) return 'later'
  await window.recall.saveSound(id, small)
  return 'done'
}

window.recallCompress = compress
