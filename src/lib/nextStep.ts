/**
 * After a step is ticked its round button is gone, and the keyboard with it. The next open step below takes the focus (or the first open one, or the step itself), so a person
 * can go on with Enter or Space (C15). Nothing else on the page changes; the focus ring shows for the keyboard only.
 */
export function focusNextStep(doneId: string): void {
  let tries = 0
  const go = () => {
    const done = document.getElementById(doneId), now = document.activeElement
    if (now && now !== document.body && !done?.contains(now)) return // the person is somewhere else already
    const open = [...document.querySelectorAll<HTMLButtonElement>('button.bk-step-open:not([disabled])')]
    // the list is read again after the tick: wait until the ticked step has left the open ones
    if ((!open.length || open.some((b) => done?.contains(b))) && tries++ < 20) { setTimeout(go, 100); return }
    const next = open.find((b) => done && !!(done.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)) ?? open[0] ?? done?.querySelector<HTMLElement>('button')
    next?.focus({ preventScroll: true })
    next?.scrollIntoView({ block: 'nearest' })
  }
  setTimeout(go, 60)
}
/** The step was refused: its round button was off while it was asked, which drops the keyboard. The focus goes back to it, unless the person is somewhere else already. */
export function focusStepAgain(id: string): void {
  setTimeout(() => {
    const now = document.activeElement
    if (now && now !== document.body) return
    document.getElementById(id)?.querySelector<HTMLButtonElement>('button.bk-step-open:not([disabled])')?.focus({ preventScroll: true })
  }, 60)
}
