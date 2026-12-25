import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { MAX_PROMPTS } from '../../shared/buttons'
import type { MeetingRow, Prompt } from '../../shared/types'
import { errorText } from './hooks'

/** The user's own buttons. */
export function PromptsPage({ meetings }: { meetings: MeetingRow[] }) {
  const [list, setList] = useState<Prompt[]>([])
  const [edit, setEdit] = useState<{ id?: string; name: string; text: string } | null>(null)
  const [error, setError] = useState('')
  const load = (): void => void window.recall.listPrompts().then(setList)
  // Prompts from the account arrive together with the meetings.
  useEffect(load, [meetings])
  const save = async (): Promise<void> => {
    try {
      await window.recall.savePrompt(edit!)
      setEdit(null)
      setError('')
      load()
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <>
      <h1>My prompts</h1>
      <p className="muted">Save a request you use often. It becomes a button on every meeting.</p>
      {edit ? (
        <form className="card login wide" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <h2>{edit.id ? 'Change prompt' : 'New prompt'}</h2>
          <label>Button name<input autoFocus required maxLength={40} placeholder="Client update" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label>What to ask<textarea required rows={4} maxLength={1000} placeholder="Write a short update for the client in Hinglish: what is done, what is next, what we need from them." value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions"><button className="btn">Save</button><button type="button" className="btn plain" onClick={() => { setEdit(null); setError('') }}>Cancel</button></div>
        </form>
      ) : (
        <button className="btn add" disabled={list.length >= MAX_PROMPTS} onClick={() => setEdit({ name: '', text: '' })}><Plus size={16} aria-hidden="true" /> New prompt</button>
      )}
      {list.length > 0 && (
        <ul className="card decisions prompts">
          {list.map((p, i) => (
            <li className="decision" key={p.id}>
              <div className="decision-top">
                <b>{p.name}</b>
                <span className="actions">
                  <button className="edit" title="Move up" aria-label={`Move ${p.name} up`} disabled={!i} onClick={() => void window.recall.movePrompt(p.id, -1).then(load)}><ArrowUp size={16} aria-hidden="true" /></button>
                  <button className="edit" title="Move down" aria-label={`Move ${p.name} down`} disabled={i === list.length - 1} onClick={() => void window.recall.movePrompt(p.id, 1).then(load)}><ArrowDown size={16} aria-hidden="true" /></button>
                  <button className="edit" title="Change" aria-label={`Change ${p.name}`} onClick={() => setEdit({ id: p.id, name: p.name, text: p.text })}><Pencil size={15} aria-hidden="true" /></button>
                  <button className="edit" title="Delete" aria-label={`Delete ${p.name}`} onClick={() => void window.recall.removePrompt(p.id).then(load)}><Trash2 size={15} aria-hidden="true" /></button>
                </span>
              </div>
              <p>{p.text}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
