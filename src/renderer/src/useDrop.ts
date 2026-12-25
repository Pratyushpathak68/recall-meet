import { useEffect, useRef, useState } from 'react'

const SOUND = /\.(mp3|mp4|m4a|m4v|mov|mkv|webm|wav|ogg|oga|opus|aac|flac|3gp|mpeg|mpga|ts)$/i
/** Short, because Windows' own file window gets slow with a long list. */
export const ACCEPT = '.mp3,.mp4,.m4a,.mov,.mkv,.webm,.wav,.ogg,.opus,.aac,.flac,.3gp'

/** A file dropped anywhere on the window, or pasted with Ctrl+V. True while a file is held over it. */
export function useDrop(take: ((file: File) => void) | null): boolean {
  const [over, setOver] = useState(false)
  const now = useRef(take)
  now.current = take
  const on = !!take
  useEffect(() => {
    if (!on) return
    const give = (files: FileList | undefined): boolean => {
      const all = [...(files ?? [])]
      const file = all.find((f) => /^(audio|video)\//.test(f.type) || SOUND.test(f.name)) ?? all[0]
      if (file) now.current?.(file)
      return !!file
    }
    const hold = (e: DragEvent): void => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setOver(true)
    }
    // Moving between two parts of the page is not leaving the window.
    const leave = (e: DragEvent): void => void (e.relatedTarget === null && setOver(false))
    const drop = (e: DragEvent): void => {
      setOver(false)
      if (e.dataTransfer?.files.length) {
        e.preventDefault()
        give(e.dataTransfer.files)
      }
    }
    const paste = (e: ClipboardEvent): void => void (give(e.clipboardData?.files) && e.preventDefault())
    addEventListener('dragover', hold)
    addEventListener('dragleave', leave)
    addEventListener('drop', drop)
    addEventListener('paste', paste)
    return () => {
      setOver(false)
      removeEventListener('dragover', hold)
      removeEventListener('dragleave', leave)
      removeEventListener('drop', drop)
      removeEventListener('paste', paste)
    }
  }, [on])
  return over
}
