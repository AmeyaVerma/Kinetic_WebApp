/**
 * Company hand-off (Siddharth, 20 Dec: "when we choose rks and fedrex ... let the transition animation be better ... its weird now").
 *
 * Picking RKS or Fedrex reloads the page (the session restarts under the new company, and on shippingdesk.in the address may move to
 * rks. / fedrex.). Before this, the screen went card zoom, then a white page and a spinner, then a dark ribbon screen, then the app.
 * Now one company-coloured screen (the "veil") carries across: the picker floods it from the picked card, index.html paints the same
 * gradient before any script runs, the loading screen shows the logo on it, and the intro lifts it off the app.
 *
 * The note lives in sessionStorage (same address). When the address moves, the note rides along as ?sd-in=<kind>, which the inline
 * script in index.html turns back into the note and strips from the address before the app reads it. Kinetic never takes part.
 */
export type HandoffKind = 'rks' | 'fedrex' | 'kinetic' // Kinetic joined 21 Dec ("make Kinetic match RKS in full")

export const HANDOFF_KEY = 'sd.handoff'
export const HANDOFF_PARAM = 'sd-in'
/** A note older than this is ignored (the reload never came, or a later visit). */
export const HANDOFF_TTL_MS = 15000

export const isHandoffKind = (k: unknown): k is HandoffKind => k === 'rks' || k === 'fedrex' || k === 'kinetic'

/** Reads a note as written by startHandoff (pure, for tests). */
export function readHandoff(raw: string | null, now: number): HandoffKind | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as { kind?: unknown; t?: unknown }
    if (!isHandoffKind(v.kind) || typeof v.t !== 'number') return null
    return now - v.t >= 0 && now - v.t < HANDOFF_TTL_MS ? v.kind : null
  } catch {
    return null
  }
}

/** The address to open, carrying the note across to another address (pure, for tests). */
export function withHandoffParam(url: string, kind: HandoffKind | null): string {
  if (!kind) return url
  try {
    const u = new URL(url)
    u.searchParams.set(HANDOFF_PARAM, kind)
    return u.toString()
  } catch {
    return url
  }
}

/** Write the note just before the reload. Only RKS and Fedrex; opening Kinetic clears any older note so it never shows another company's screen. */
export function startHandoff(kind: string | null | undefined): HandoffKind | null {
  try {
    if (!isHandoffKind(kind)) { sessionStorage.removeItem(HANDOFF_KEY); return null }
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ kind, t: Date.now() }))
  } catch { /* private window: plain loader */ }
  return isHandoffKind(kind) ? kind : null
}

/** The company whose veil is on screen for this page load, if any. Read once per page load, so a screen drawn later in the same
    load (the loading steps, then the intro) agrees with the first one even after the note has expired. */
let loadKind: HandoffKind | null | undefined
export function handoffKind(): HandoffKind | null {
  if (loadKind !== undefined) return loadKind
  let k: HandoffKind | null = null
  if (typeof document !== 'undefined') {
    const a = document.documentElement.getAttribute('data-handoff')
    if (isHandoffKind(a)) k = a
  }
  if (!k) { try { k = readHandoff(sessionStorage.getItem(HANDOFF_KEY), Date.now()) } catch { k = null } }
  loadKind = k
  return k
}

/** The veil is drawn: the page gets its own background back (index.html painted the gradient on html for the reload). */
export function releasePagePaint() {
  if (typeof document !== 'undefined') document.documentElement.removeAttribute('data-handoff')
}

/** The veil has lifted (or will not play): forget the note and give the page its own background back. */
export function endHandoff() {
  try { sessionStorage.removeItem(HANDOFF_KEY) } catch { /* nothing to clear */ }
  loadKind = null
  releasePagePaint()
}

/*
 * One clock for the veil across the screens that draw it (loading screen, then the intro inside the app). Each draws its own
 * element, so the animations are given a negative delay of the time already shown: the logo keeps rising instead of starting over.
 */
let veilStart: number | null = null
export function veilElapsed(): number {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (veilStart === null) veilStart = now
  return now - veilStart
}
