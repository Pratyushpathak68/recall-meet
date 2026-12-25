/** A question in the app's own look. The safe answer is the first one with focus. */
export function confirmBox(title: string, detail: string, yes: string): Promise<boolean> {
  const d = document.createElement('dialog')
  const add = <K extends keyof HTMLElementTagNameMap>(to: HTMLElement, tag: K, text: string, look = ''): HTMLElementTagNameMap[K] => {
    const x = document.createElement(tag)
    x.textContent = text
    x.className = look
    to.append(x)
    return x
  }
  d.setAttribute('aria-label', title)
  add(d, 'h2', title)
  add(d, 'p', detail)
  const row = add(d, 'div', '', 'actions end')
  const no = add(row, 'button', 'Cancel', 'btn plain')
  const ok = add(row, 'button', yes, 'btn danger')
  return new Promise((done) => {
    let answer = false
    no.onclick = () => d.close()
    ok.onclick = () => {
      answer = true
      d.close()
    }
    d.onclose = () => {
      d.remove()
      done(answer)
    }
    document.body.append(d)
    d.showModal()
    no.focus()
  })
}
