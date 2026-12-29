import { stopAtBadDate } from '../../lib/badDate'
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Check, AlertTriangle } from 'lucide-react'
import { Button } from './Button'
import { useExit } from './motionKit'
import { timeAt } from '../../lib/klClock'

/**
 * Siddharth (Dec 17): "add save option in every master list. rn we cannot know if its saved or not."
 *
 * A master screen wraps itself in <SaveScope>. Every box inside it (EditableTextPill, EditableSelectPill, EditableDatePill,
 * the country/state pills, StagedInput, StagedSelect, StagedCheckbox) then keeps what you type as an unsaved change
 * instead of saving when you leave the box. A bar at the bottom of the screen shows how many changes are unsaved,
 * a Save button (greyed out while nothing changed), Discard, and after a save either "Saved at 12:41" or the reason it failed.
 * Leaving the screen (a link, reload or closing the tab) with unsaved changes asks first. Ctrl+S / Cmd+S saves.
 *
 * Buttons that act at once (Add, Activate, Delete, reorder) stay immediate, but report through the same bar with act().
 * Nothing about what is stored changes: each box saves through the same function it always used.
 *
 * Outside a SaveScope the boxes behave exactly as before (save on leaving the box), so booking screens are untouched.
 */

type Job = { label: string; run: () => unknown; draft?: unknown }

interface SaveCtx {
  /** Put (or with null, take back) one unsaved change. */
  stage: (key: string, job: Job | null) => void
  /** The unsaved change kept under a key (a row scrolled away by a search, a closed panel) so its box can show it again. */
  peek: (key: string) => Job | undefined
  /** How many unsaved changes there are. */
  count: number
  /** Bumped by Discard: every box goes back to its saved value. */
  resetToken: number
  /** True while Save is running (boxes ignore their saved value moving under them until it ends). */
  saving: boolean
  /** An editable box is on screen, so the bar should show. Returns the undo. */
  mount: () => () => void
  /** Run an immediate action (Add, Activate…) and show "Saved" or the error in the bar. Resolves true when it worked. */
  act: (label: string, fn: () => unknown) => Promise<boolean>
  /** Save every unsaved change now. Resolves true when all of them saved. */
  saveAll: () => Promise<boolean>
}

const Ctx = createContext<SaveCtx | null>(null)

/**
 * Motion 63 (RKS): which SaveScopes on the page hold unsaved changes, so a tab can show a small amber dot.
 * A tiny module store read with useSyncExternalStore; each scope reports its own count under its own id.
 */
const dirtyScopes = new Map<string, number>()
const dirtyListeners = new Set<() => void>()
let dirtyTotal = 0
function reportDirty(id: string, n: number) {
  if (n > 0) dirtyScopes.set(id, n)
  else dirtyScopes.delete(id)
  const total = [...dirtyScopes.values()].reduce((a, b) => a + b, 0)
  if (total === dirtyTotal) return
  dirtyTotal = total
  dirtyListeners.forEach((f) => f())
}
const subscribeDirty = (f: () => void) => { dirtyListeners.add(f); return () => { dirtyListeners.delete(f) } }
/** True while any SaveScope on the page has unsaved changes. */
export function useAnyUnsaved(): boolean {
  return useSyncExternalStore(subscribeDirty, () => dirtyTotal > 0, () => false)
}

/** The nearest SaveScope, or null when the screen has none. */
export function useSaveScope() {
  return useContext(Ctx)
}

/**
 * Turns whatever a save function returned into success or a thrown error: a Supabase reply with `error`, an
 * `{ error: 'text' }` result, `false`, or a rejected promise all count as a failure.
 */
/** A save function may return a short note (a string) that the bar shows after "Saved", such as "sent to Approvals". */
export async function settle(result: unknown): Promise<string | null> {
  const r = await result
  if (typeof r === 'string') return r
  if (r === false) throw new Error('Not saved.')
  if (r && typeof r === 'object' && 'error' in r) {
    const e = (r as { error: unknown }).error
    if (e) throw new Error(typeof e === 'string' ? e : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : 'Not saved.')
  }
  return null
}

const timeNow = () => { const d = new Date(); return timeAt(d, () => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })) }

export function SaveScope({ children, className = '' }: { children: ReactNode; className?: string }) {
  const jobs = useRef(new Map<string, Job>())
  const [count, setCount] = useState(0)
  const [mounted, setMounted] = useState(0)
  const [resetToken, setResetToken] = useState(0)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const scopeId = useId()
  useEffect(() => { reportDirty(scopeId, count) }, [scopeId, count])
  useEffect(() => () => reportDirty(scopeId, 0), [scopeId])

  const stage = useCallback((key: string, job: Job | null) => {
    if (job) jobs.current.set(key, job)
    else jobs.current.delete(key)
    setCount(jobs.current.size)
    if (job) setStatus((s) => (s && s.ok ? null : s))
  }, [])

  const peek = useCallback((key: string) => jobs.current.get(key), [])

  const mount = useCallback(() => {
    setMounted((n) => n + 1)
    return () => setMounted((n) => n - 1)
  }, [])

  const saveAll = useCallback(async () => {
    const list = [...jobs.current.entries()]
    if (list.length === 0) return true
    setSaving(true)
    setStatus(null)
    const failed: string[] = []
    const notes = new Set<string>()
    // One at a time, in the order the boxes were changed: two changes to the same row never race each other.
    for (const [key, job] of list) {
      try {
        const note = await settle(job.run())
        if (note) notes.add(note)
        jobs.current.delete(key)
      } catch (e) {
        failed.push(`${job.label}: ${e instanceof Error ? e.message : 'not saved'}`)
      }
    }
    setCount(jobs.current.size)
    setSaving(false)
    if (failed.length) {
      setStatus({ ok: false, text: `Not saved. ${failed.join(' · ')}` })
      return false
    }
    setStatus({ ok: true, text: `Saved at ${timeNow()}${notes.size ? `. ${[...notes].join(' ')}` : ''}` })
    // Every box goes back to what is now saved (a change sent to Approvals shows the old value until it is approved).
    setResetToken((n) => n + 1)
    return true
  }, [])

  const act = useCallback(async (label: string, fn: () => unknown) => {
    try {
      const note = await settle(fn())
      setStatus({ ok: true, text: `${label}: saved at ${timeNow()}${note ? `. ${note}` : ''}` })
      return true
    } catch (e) {
      setStatus({ ok: false, text: `${label}: not saved. ${e instanceof Error ? e.message : ''}`.trim() })
      return false
    }
  }, [])

  const discard = () => {
    jobs.current.clear()
    setCount(0)
    setStatus(null)
    setResetToken((n) => n + 1)
  }

  // Leaving with unsaved changes asks first: closing or reloading the tab, and any link in the app.
  useEffect(() => {
    if (count === 0) return
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return
      if (!window.confirm(`You have ${jobs.current.size === 1 ? 'an unsaved change' : `${jobs.current.size} unsaved changes`} on this screen. Leave without saving?`)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', onUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [count])

  // Ctrl+S / Cmd+S saves while this screen has changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && jobs.current.size > 0) {
        e.preventDefault()
        if (stopAtBadDate(document)) return // the Save button is held too (kr/062)
        void saveAll()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saveAll])

  const value = useMemo<SaveCtx>(() => ({ stage, peek, count, resetToken, saving, mount, act, saveAll }), [stage, peek, count, resetToken, saving, mount, act, saveAll])
  const show = mounted > 0 || count > 0 || status !== null
  // Motion 14 (RKS): the bar slides up when it appears and slides back down when it goes
  const bar = useExit(show, 200)

  return (
    <Ctx.Provider value={value}>
      <div className={className}>
        {children}
        {bar.show && (
          <div className="pointer-events-none sticky bottom-3 z-30 mt-4 flex justify-end" data-save-bar="">
            <div
              role="status"
              aria-live="polite"
              className={`${bar.closing ? 'm-x-savebar pointer-events-none' : 'm-savebar-in pointer-events-auto'} flex max-w-full flex-wrap items-center gap-3 rounded-card border bg-surface px-4 py-2 shadow-lg ${count > 0 ? 'border-accent-orange/60' : status && !status.ok ? 'border-danger' : 'border-line'}`}
            >
              <span className="flex min-w-0 items-center gap-1.5 text-xs">
                {saving ? (
                  <span className="text-muted">Saving…</span>
                ) : status && !status.ok ? (
                  <span className="flex items-start gap-1.5 text-danger"><AlertTriangle size={13} className="mt-0.5 shrink-0" /><span className="break-words">{status.text}{count > 0 ? ' Fix it and press Save again.' : ''}</span></span>
                ) : count > 0 ? (
                  <span className="font-medium text-warning">{count === 1 ? '1 unsaved change' : `${count} unsaved changes`}</span>
                ) : status?.ok ? (
                  <span className="flex items-center gap-1 font-medium text-ok"><Check size={13} /> {status.text}</span>
                ) : (
                  <span className="text-muted">No unsaved changes</span>
                )}
              </span>
              {count > 0 && !saving && (
                <button type="button" onClick={discard} className="text-xs font-medium text-muted hover:text-text hover:underline">Discard</button>
              )}
              <Button size="sm" data-save-feedback="off" disabled={count === 0 || saving} why="Nothing to save: no box on this screen has changed." className="disabled:opacity-50" onClick={() => void saveAll()}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Ctx.Provider>
  )
}

/**
 * The draft of one box. Inside a SaveScope the draft is staged as an unsaved change until Save; outside one,
 * `scoped` is false and the caller keeps its own old behaviour (save on blur or on change).
 *
 * `persistKey` (rows in a list, boxes in a panel that folds): the unsaved change stays staged when the box leaves the
 * screen (a search hides the row, the panel closes), and the box shows it again when it comes back.
 */
export function useStaged<T>({
  value,
  label,
  onSave,
  disabled,
  equals = (a, b) => a === b,
  persistKey,
}: {
  value: T
  label: string
  onSave: (v: T) => unknown
  disabled?: boolean
  equals?: (a: T, b: T) => boolean
  persistKey?: string
}) {
  const scope = useSaveScope()
  const autoKey = useId()
  const key = persistKey ?? autoKey
  const [draft, setDraft] = useState<T>(() => {
    const kept = persistKey ? scope?.peek(persistKey) : undefined
    return kept && 'draft' in kept ? (kept.draft as T) : value
  })
  const draftRef = useRef(draft)
  draftRef.current = draft
  const saveRef = useRef(onSave)
  saveRef.current = onSave
  const eqRef = useRef(equals)
  eqRef.current = equals
  const savingRef = useRef(false)
  savingRef.current = scope?.saving ?? false

  // A new saved value (another save, a reload) replaces the draft, except while Save is running: then a value that
  // moves and moves back (a refused save undone) must not wipe what the person typed.
  const lastValue = useRef(value)
  useEffect(() => {
    if (lastValue.current === value) return
    lastValue.current = value
    if (!savingRef.current) setDraft(value)
  }, [value])
  const resetToken = scope?.resetToken ?? 0
  const lastToken = useRef(resetToken)
  useEffect(() => {
    if (lastToken.current === resetToken) return
    lastToken.current = resetToken
    setDraft(lastValue.current)
  }, [resetToken])

  const stage = scope?.stage
  const dirty = !eqRef.current(draft, value)
  useEffect(() => {
    if (!stage) return
    stage(key, dirty && !disabled ? { label, run: () => saveRef.current(draftRef.current), draft } : null)
  }, [stage, key, dirty, disabled, label, draft])
  // A box without a persistKey takes its change back when it leaves the screen; one with a key keeps it staged.
  useEffect(() => () => { if (!persistKey) stage?.(key, null) }, [stage, key, persistKey])

  const mount = scope?.mount
  useEffect(() => (mount && !disabled ? mount() : undefined), [mount, disabled])

  return { draft, setDraft, dirty, scoped: !!scope }
}

/**
 * For an `.update(...).select('id')` reply: throws when the database refused it, and when it changed no row
 * (no access, or the row is gone), which Supabase does not report as an error.
 */
export function savedRows(res: { data: unknown; error: { message: string } | null }) {
  if (res.error) throw new Error(res.error.message)
  if (!Array.isArray(res.data) || res.data.length === 0) throw new Error('you do not have access to change this, or it was removed.')
}
