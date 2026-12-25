/**
 * Turns sound of any rate into 16 kHz, piece by piece, so a long video never has
 * to fit in memory. Each output value is the average of the input it covers.
 */
export class Resampler {
  private step: number
  /** Input still needed to complete the current output value. */
  private need: number
  private sum = 0
  /** Values produced so far. */
  count = 0

  constructor(from: number, to = 16_000) {
    this.step = from / to
    this.need = this.step
  }

  push(input: Float32Array): Float32Array {
    const out = new Float32Array(Math.ceil(input.length / this.step) + 1)
    let n = 0
    for (const v of input) {
      let left = 1
      while (left >= this.need) {
        out[n++] = (this.sum + v * this.need) / this.step
        left -= this.need
        this.sum = 0
        this.need = this.step
      }
      this.sum += v * left
      this.need -= left
    }
    this.count += n
    return out.slice(0, n)
  }
}
