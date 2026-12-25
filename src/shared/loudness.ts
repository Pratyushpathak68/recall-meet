/** Loudness of every 10 seconds, to compare a sound with its smaller copy. */
export class Loudness {
  private sums: number[] = []
  private counts: number[] = []
  private at = 0
  seconds = 0

  constructor(private rate: number) {}

  add(samples: Float32Array): void {
    const block = this.rate * 10
    for (let from = 0; from < samples.length; ) {
      const i = Math.floor(this.at / block)
      const to = Math.min(samples.length, from + (i + 1) * block - this.at)
      let sum = 0
      for (let k = from; k < to; k++) sum += samples[k] * samples[k]
      this.sums[i] = (this.sums[i] ?? 0) + sum
      this.counts[i] = (this.counts[i] ?? 0) + to - from
      this.at += to - from
      from = to
    }
    this.seconds = this.at / this.rate
  }

  get blocks(): number[] {
    return this.sums.map((s, i) => Math.sqrt(s / this.counts[i]))
  }
}

/** The copy may only replace the original when it is as long, and sounds as loud everywhere. */
export function sameSound(a: Loudness, b: Loudness): boolean {
  if (!a.seconds || Math.abs(a.seconds - b.seconds) > 0.3) return false
  const y = b.blocks
  return a.blocks.every((x, i) => {
    const other = y[i] ?? 0
    // The last block can be only a moment long, and quiet noise may change.
    return x < 0.005 ? other < 0.02 : (i + 1) * 10 > a.seconds ? true : other > x / 2 && other < x * 2
  })
}
