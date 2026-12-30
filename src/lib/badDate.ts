/** For Next, Back and Confirm of a form with steps: goes to the first date that was typed and not understood (DateInput says so in words), so that the form
 *  never goes on without it. False when there is none. Looks in the pop-up that is open on top. */
export function stopAtBadDate(root: ParentNode | null | undefined = [...document.querySelectorAll('[role="dialog"]')].at(-1)): boolean {
  const el = root?.querySelector<HTMLElement>('input[data-bad-date]')
  el?.focus()
  return !!el
}
