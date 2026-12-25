import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny'
import { Resampler } from '../../shared/resample'

const RATE = 16_000

/** Reads only the sound of an audio or video file and hands it to the main process. */
export async function importFile(
  file: File,
  basis: 'everyone' | 'solo',
  progress: (part: number) => void,
  cancelled: () => boolean,
  from?: { app: string; startedAt: number }
): Promise<string | null> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => {
      throw new Error('RecallMeet cannot read this file. Try MP4, MP3, M4A, WAV or WebM.')
    })
    if (!track) throw new Error('This file has no sound.')
    if (!(await track.canDecode())) throw new Error('RecallMeet cannot read the sound in this file. Try MP4, MP3 or WAV.')
    const total = await track.computeDuration()
    const id = await window.recall.importBegin(basis, file.name, from)
    try {
      let resampler: Resampler | null = null
      for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
        if (cancelled()) {
          await window.recall.importCancel()
          return null
        }
        resampler ??= new Resampler(buffer.sampleRate)
        // A gap in the file must stay a gap, or every later time would be wrong.
        const gap = Math.round(timestamp * RATE) - resampler.count
        if (gap > RATE / 10) {
          resampler.count += gap
          for (let left = gap; left > 0; left -= RATE * 60) await window.recall.importAudio(id, new Float32Array(Math.min(left, RATE * 60)).buffer)
        }
        const mono = new Float32Array(buffer.length)
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const data = buffer.getChannelData(c)
          for (let i = 0; i < mono.length; i++) mono[i] += data[i] / buffer.numberOfChannels
        }
        await window.recall.importAudio(id, resampler.push(mono).buffer as ArrayBuffer)
        progress(total ? Math.min(1, timestamp / total) : 0)
      }
      await window.recall.importEnd(id)
      return id
    } catch (e) {
      await window.recall.importCancel()
      throw e
    }
  } finally {
    input.dispose()
  }
}
