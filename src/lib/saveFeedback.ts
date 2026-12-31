/**
 * Every Save, Update or Submit button in the app shows that it worked: a green "Saved" toast once the database has
 * the change, or a red "Not saved: <reason>" that stays on screen. The pressed button looks busy while it saves.
 * One place for the whole app (staff, customer and agent portals), so no screen can forget it. The rules are in
 * saveFeedbackCore.ts.
 *
 * RKS only for now (Ameya, Dec 17: today's work is for RKS, not Kinetic): main.tsx passes `enabled`, which is true for
 * an RKS staff login or a tab on the RKS portal. Kinetic and Fedrex presses arm nothing, so their screens are unchanged.
 *
 * A screen that already says it saved in its own words (SaveScope's bar, or any toast() call during the save) is left
 * alone. A button can opt out with data-save-feedback="off" on it or on a parent.
 */
import { SaveWatch, isSaveLabel, isWriteRequest, isRowChange, failureText, normaliseLabel, NETWORK_TEXT, UNSURE_TEXT, isKeyedSave, type WriteResult } from './saveFeedbackCore'
import { toastOk, toastError, toastCount, dropToast } from '../components/ui/Toast'
import { motionOn, onSaved } from './motionKit'

let toastsAtArm = 0
let lastBad = 0
let enabled: () => boolean = () => true

const watch = new SaveWatch<HTMLElement>({
  now: () => Date.now(),
  schedule: (fn, ms) => window.setTimeout(fn, ms),
  cancel: (t) => window.clearTimeout(t as number),
  onBusy: (el, busy) => {
    if (busy && !enabled()) return
    if (busy) { el.setAttribute('data-saving', ''); el.setAttribute('aria-busy', 'true') }
    else { el.removeAttribute('data-saving'); if (el.getAttribute('aria-busy') === 'true' && !el.hasAttribute('disabled')) el.removeAttribute('aria-busy') }
  },
  onDone: (el, outcome) => {
    // RKS animations 15 and 18: the button shows a tick and its row glows (motionKit; nothing for Kinetic, Fedrex or reduce motion)
    // and the red message of the press before is no longer true
    if (outcome.kind === 'saved') { onSaved(el); dropToast(lastBad) }
    if (!enabled()) return // kr/133: Kinetic and Fedrex get the drop on the button, their screens say the rest in their own words
    // The screen already told the person (its own toast during this save): one message is enough.
    if (toastCount() !== toastsAtArm) return
    // The booking page is asking for the reason right now (invoice made, key field changed): no red message beside the question.
    if (outcome.kind === 'failed' && /has an invoice\..*needs a reason/i.test(outcome.text)) return
    if (outcome.kind === 'saved') toastOk(outcome.word)
    else lastBad = toastError(outcome.kind === 'unsure' ? UNSURE_TEXT : `Not saved: ${outcome.text}`)
  },
})

function labelOf(el: HTMLElement): string {
  if (el instanceof HTMLInputElement) return el.value || el.getAttribute('aria-label') || ''
  return el.getAttribute('aria-label') || normaliseLabel(el.textContent) || el.getAttribute('title') || ''
}

function consider(el: HTMLElement | null) {
  if (!el || (!enabled() && !motionOn())) return
  if (el.closest('[data-save-feedback="off"]')) return
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return
  const label = labelOf(el)
  if (!isSaveLabel(label)) return
  toastsAtArm = toastCount()
  watch.arm(el, label)
}

const BUTTON = 'button, [role="button"], input[type="submit"], input[type="button"]'

/** Call once at start-up (main.tsx). `isOn` says whether the open company gets the confirmation (RKS only for now). */
export function installSaveFeedback(isOn?: () => boolean) {
  if (typeof document === 'undefined') return
  if (isOn) enabled = isOn
  document.addEventListener('click', (e) => {
    const el = (e.target as Element | null)?.closest?.(BUTTON) as HTMLElement | null
    consider(el)
  }, true)
  // Enter in a form presses its submit button without a click.
  document.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement | null
    const sub = (e as SubmitEvent).submitter as HTMLElement | null
    if (sub) return // a real button press: the click above already armed it
    consider(form?.querySelector?.('button[type="submit"], input[type="submit"], button:not([type])') as HTMLElement | null)
  }, true)
}

async function readResult(res: Response, url: string, method: string): Promise<WriteResult> {
  if (res.status >= 400) {
    let body: unknown = null
    try { body = await res.clone().json() } catch { /* not JSON */ }
    // the database file that brings the keyed saves is not there yet: the same save follows without a key, and that one counts
    const notYet = isKeyedSave(url) && (body as { code?: string } | null)?.code === 'PGRST202'
    return { ok: false, text: failureText(res.status, body), quiet: notYet }
  }
  if (isRowChange(url, method) && res.status === 200) {
    try {
      const t = await res.clone().text()
      if (t.trim() === '[]') return { ok: true, noRows: true }
    } catch { /* body unreadable: count it as stored */ }
  }
  return { ok: true }
}

/**
 * Wraps one request from the Supabase client. Writes made while a save press is armed join its batch;
 * everything else passes straight through untouched.
 */
export function watchedFetch(url: string, method: string, run: () => Promise<Response>): Promise<Response> {
  if (!watch.active || !isWriteRequest(url, method) || !watch.begin()) return run()
  const offline = navigator.onLine === false // it never left this computer
  return run().then(
    async (res) => { watch.end(await readResult(res, url, method)); return res },
    (err) => { watch.end({ ok: false, text: (err as Error)?.name === 'AbortError' ? 'the save was cancelled.' : NETWORK_TEXT, lost: !offline && (err as Error)?.name !== 'AbortError', quiet: isKeyedSave(url) }); throw err },
  )
}
