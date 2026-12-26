import { useRef } from 'react'
import { useDialogKeys } from './useDialogKeys'

/** Inside a Modal: the keyboard starts on the first box to fill. Everything else (Tab stays inside, the way back) is the Modal's own, by the same hook. Draws nothing. */
export function DialogFocus() {
  const mark = useRef<HTMLSpanElement>(null)
  useDialogKeys(mark, true, 'field')
  return <span ref={mark} hidden />
}
