import { useEffect, useRef, useState } from 'react'
import { ACCEPT, useDrop } from './useDrop'
import { here } from './hooks'
import { importFile } from './importFile'

/** A phone or tablet. The website on a computer can take a dropped file, like the app. */
const isTouch = (): boolean => here() === 'phone' && matchMedia('(pointer: coarse)').matches

export function UploadDialog({ close, open, given = null }: { close: () => void; open: (id: string) => void; given?: File | null }) {
  const touch = isTouch()
  const ref = useRef<HTMLDialogElement>(null)
  const cancelled = useRef(false)
  const [file, setFile] = useState<File | null>(given)
  const [kind, setKind] = useState<'everyone' | 'solo' | null>(null)
  const [part, setPart] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const over = useDrop(part === null ? (f) => { setFile(f); setError(null); if (input.current) input.current.value = '' } : null)
  useEffect(() => ref.current?.showModal(), [])

  const add = async (): Promise<void> => {
    if (!file || !kind) return
    setError(null)
    setPart(0)
    try {
      const id = await importFile(file, kind, setPart, () => cancelled.current)
      close()
      if (id) open(id)
    } catch (e) {
      setError((e as Error).message.replace(/^.*?Error: /, ''))
      setPart(null)
      setFile(null)
    }
  }
  const cancel = (): void => {
    if (part === null) close()
    else cancelled.current = true
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="upload-title"
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
    >
      <h2 id="upload-title">Add an audio or video file</h2>
      {part === null ? (
        <>
          <label className={over ? 'pick over' : 'pick'}>
            Only the sound is kept. Your own file does not change.
            {!touch && <b className="pick-drop">Drop the file here, or copy it and press Ctrl+V</b>}
            {file && !input.current?.files?.length && <b className="given">{file.name}</b>}
            <input ref={input} type="file" className={file && !input.current?.files?.length ? 'quiet' : undefined} accept={touch ? 'audio/*,video/*,.mkv,.m4a' : ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <fieldset className="plain">
            <legend>Who speaks in it?</legend>
            <label className="check">
              <input type="radio" name="who" checked={kind === 'everyone'} onChange={() => setKind('everyone')} />
              <span><b>People from a meeting or class</b><small>They were told and agreed to be recorded, and to the sound being turned into text.</small></span>
            </label>
            <label className="check">
              <input type="radio" name="who" checked={kind === 'solo'} onChange={() => setKind('solo')} />
              <span><b>Only me, or a public video</b><small>A lecture, a podcast or my own voice note.</small></span>
            </label>
          </fieldset>
        </>
      ) : (
        <>
          <p role="status">Reading the sound: {Math.round(part * 100)}%</p>
          <progress value={part} max={1} aria-label="Reading the sound" />
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions end">
        <button className="btn plain" onClick={cancel}>Cancel</button>
        <button className="btn yellow" disabled={!file || !kind || part !== null} onClick={() => void add()}>Add file</button>
      </div>
    </dialog>
  )
}
