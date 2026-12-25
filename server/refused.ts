/** An answer for the user, with the number the app understands. */
export class Refused extends Error {
  readonly code: number
  /** Seconds after which it may work. */
  readonly retryAfter: number | undefined
  constructor(code: number, message: string, retryAfter?: number) {
    super(message)
    this.code = code
    this.retryAfter = retryAfter
  }
}
