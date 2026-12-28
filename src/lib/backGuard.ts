/** The browser's Back and Forward, heard before the app's router hears them (28 Dec): a form with typing in it can hold the step and ask first (LeaveAsk).
    Imported by main.tsx, because window listeners run in the order they were added and the router's must come after this one. */
let hold: ((e: PopStateEvent) => void) | null = null
if (typeof window !== 'undefined') window.addEventListener('popstate', (e) => hold?.(e))
export function holdBack(f: (e: PopStateEvent) => void): () => void { hold = f; return () => { if (hold === f) hold = null } }
