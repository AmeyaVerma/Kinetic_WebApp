/**
 * The mouse wheel only scrolls the page, on every screen (29 Dec). With the pointer on the number box being typed in, the browser
 * changed the number (825 became 822) and the page stood still, so a box below the edge of the window could only be reached with Tab.
 */
export function installNumberWheel() {
  // capture and passive: it lets go of the box before the browser changes the number, and the page scrolls as always
  document.addEventListener('wheel', () => { const a = document.activeElement; if (a instanceof HTMLInputElement && a.type === 'number') a.blur() }, { capture: true, passive: true })
}
