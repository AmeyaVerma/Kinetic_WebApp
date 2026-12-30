/** Back and Forward of the browser, before the router sees them. Loaded in main.tsx ahead of the router, because the window calls its listeners in the order they were added. Does nothing until a page sets `ask` (Fedrex: lib/cfs/leaveGuard.ts). */
export const backHook: { ask: ((e: PopStateEvent) => void) | null } = { ask: null }
window.addEventListener('popstate', (e) => backHook.ask?.(e))
