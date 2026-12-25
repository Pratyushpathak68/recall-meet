import { Component, type ReactNode } from 'react'

/** Without this, an error while drawing leaves an empty white window. */
export class Broken extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }
  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <main className="stop">
        <h1>This page could not be shown</h1>
        <p>Your saved meetings are safe. If this stays, quit RecallMeet completely and open it again.</p>
        <p className="muted">{error.message}</p>
        <button className="btn" onClick={() => location.reload()}>Try again</button>
      </main>
    )
  }
}
