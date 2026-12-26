import { useEffect, useRef, type MouseEvent, type RefObject } from 'react'

/**
 * A form in steps, by keyboard: after Next or Back the pressed button is greyed out or has become another one ("Confirm booking"), so the focus goes to the
 * name of the step now open. The next Tab is then its first box, a screen reader says the step, and a second Enter confirms nothing by accident.
 * `steps` is the list of steps; the open one carries aria-current="step".
 */
export function useStepFocus(steps: RefObject<HTMLElement | null>, step: number) {
  const was = useRef(step)
  useEffect(() => {
    if (was.current === step) return
    was.current = step
    const e = document.activeElement
    if (e && e !== document.body && !e.closest('[role="dialog"]')) return // the person is elsewhere
    steps.current?.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ preventScroll: true })
  }, [step, steps])
}

/** "Add another line" pressed by keyboard: the new line stands above the button, so the focus goes to its first box (`box` names it). A mouse press changes nothing. */
export function toNewLine(e: MouseEvent<HTMLElement>, box: string) {
  if (e.detail !== 0) return
  const card = e.currentTarget.parentElement?.parentElement
  requestAnimationFrame(() => { const all = card?.querySelectorAll<HTMLElement>(`[aria-label="${box}"]`); if (all?.length) all[all.length - 1].focus() })
}
