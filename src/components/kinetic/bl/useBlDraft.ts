import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { BL_EDIT_KEYS, readBlEdits, type BlEdits } from '../../../lib/pdf/klBlEdits'

type Key = keyof BlEdits
type Val = BlEdits[Key]
export interface Conflict { value: Val; by: string | null; at: string | null }
export type SaveState = 'saved' | 'typing' | 'saving' | 'failed'

const same = (a: Val, b: Val) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * What is typed on one BL, kept by itself a moment after the last key. Only the boxes that changed are sent, each with the text it started
 * from (kl_bl_save): what somebody else typed in another box meanwhile comes in by itself, and when both changed the same box nobody's text
 * is written over; the person chooses. A save that fails is tried again until it goes through, and leaving the page saves what is left.
 */
export function useBlDraft(blId: string, fields: unknown, version: number, locked: boolean, onSaved: () => void) {
  const [draft, setDraft] = useState<BlEdits>(() => readBlEdits(fields))
  const [conflicts, setConflicts] = useState<Partial<Record<Key, Conflict>>>({})
  const [state, setState] = useState<SaveState>('saved')
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const now = useRef(draft), base = useRef<BlEdits>(draft), clash = useRef(conflicts)
  const newest = useRef(version)
  const tried = useRef<Partial<Record<Key, Val>>>({}) // sent, but the answer never came: if the server has it after all, it is this person's own text
  const timer = useRef<number | undefined>(undefined), busy = useRef<Promise<boolean> | null>(null), done = useRef(onSaved), gone = useRef(false)
  done.current = onSaved; clash.current = conflicts

  const put = useCallback((next: BlEdits) => { now.current = next; if (!gone.current) setDraft(next) }, [])
  const dirty = useCallback(() => BL_EDIT_KEYS.filter((k) => !clash.current[k] && !same(now.current[k], base.current[k])), [])

  /** What the server holds now. Boxes the person has not touched follow it. */
  const takeIn = useCallback((server: BlEdits) => {
    const mine = new Set([...dirty(), ...Object.keys(clash.current)])
    const next = { ...now.current }
    for (const k of BL_EDIT_KEYS) if (!mine.has(k)) { if (server[k] === undefined) delete next[k]; else Object.assign(next, { [k]: server[k] }) }
    // a box being typed in keeps the text it started from, so a change by somebody else is still noticed when it is saved
    base.current = Object.fromEntries(BL_EDIT_KEYS.map((k) => [k, mine.has(k) ? base.current[k] : server[k]]).filter(([, v]) => v !== undefined)) as BlEdits
    if (JSON.stringify(next) !== JSON.stringify(now.current)) put(next)
  }, [dirty, put])

  const send = useCallback(async (): Promise<boolean> => {
    while (busy.current) await busy.current // two callers may have waited for the same save
    const keys = dirty()
    if (!keys.length) { if (!gone.current) setState('saved'); return true }
    const patch = Object.fromEntries(keys.map((k) => [k, now.current[k] ?? null])), from = Object.fromEntries(keys.map((k) => [k, base.current[k] ?? null]))
    const work = (async () => {
      if (!gone.current) setState('saving')
      const { data, error: e } = await supabase.rpc('kl_bl_save', { p_bl: blId, p_patch: patch, p_base: from })
      if (e) { Object.assign(tried.current, Object.fromEntries(keys.map((k) => [k, patch[k] ?? undefined]))); if (!gone.current) { setError(e.message); setState('failed') } return false }
      const r = data as { fields: unknown; conflicts: { key: Key; value: Val | null; by: string | null; at: string | null }[]; at: string; version: number }
      newest.current = Math.max(newest.current, r.version)
      const own = r.conflicts.filter((c) => c.key in tried.current && same(c.value ?? undefined, tried.current[c.key]))
      for (const c of own) { if (c.value === null) delete base.current[c.key]; else Object.assign(base.current, { [c.key]: c.value }) }
      const bad = new Set(r.conflicts.map((c) => c.key)), others = r.conflicts.filter((c) => !own.includes(c))
      tried.current = {}
      for (const k of keys) if (!bad.has(k)) { if (patch[k] === null) delete base.current[k]; else Object.assign(base.current, { [k]: patch[k] }) }
      if (others.length) {
        clash.current = { ...clash.current, ...Object.fromEntries(others.map((c) => [c.key, { value: c.value ?? undefined, by: c.by, at: c.at }])) }
        if (!gone.current) setConflicts(clash.current)
      }
      if (gone.current) return true
      takeIn(readBlEdits(r.fields))
      setError(null); setSavedAt(r.at); setState(dirty().length ? 'typing' : 'saved')
      done.current()
      return true
    })()
    busy.current = work
    const ok = await work
    busy.current = null
    return ok
  }, [blId, dirty, takeIn])

  const later = useCallback((ms: number) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { void send().then((ok) => { if (gone.current) return; if (!ok) later(6000); else if (dirty().length) later(700) }) }, ms) }, [send, dirty])

  const set = useCallback((k: Key, v: Val) => {
    if (locked) return
    const next = { ...now.current }
    if (v === undefined) delete next[k]; else Object.assign(next, { [k]: v })
    put(next)
    if (dirty().length) { setState('typing'); later(900) }
  }, [locked, put, dirty, later])

  const settle = useCallback((k: Key, keep: 'mine' | 'theirs') => {
    const c = clash.current[k]
    if (!c) return
    const rest = { ...clash.current }; delete rest[k]; clash.current = rest; setConflicts(rest)
    const b = { ...base.current }
    if (c.value === undefined) delete b[k]; else Object.assign(b, { [k]: c.value })
    base.current = b
    if (keep === 'theirs') { const n = { ...now.current }; if (c.value === undefined) delete n[k]; else Object.assign(n, { [k]: c.value }); put(n) }
    if (dirty().length) { setState('typing'); later(100) } else setState('saved')
  }, [dirty, later, put])

  // somebody else's typing arrives with the next read of the BL
  const seen = JSON.stringify(readBlEdits(fields))
  useEffect(() => { if (busy.current || version < newest.current) return; newest.current = version; takeIn(JSON.parse(seen) as BlEdits) }, [seen, version, takeIn]) // a read that started before the last save is older: left alone

  /** Saves at once; false when it did not go through or two people's text still has to be chosen. */
  const flush = useCallback(async () => { window.clearTimeout(timer.current); const ok = await send(); return ok && !dirty().length && !Object.keys(clash.current).length }, [send, dirty])

  useEffect(() => {
    gone.current = false
    const ask = (e: BeforeUnloadEvent) => { if (dirty().length || busy.current) { void send(); e.preventDefault() } }
    const hide = () => { if (document.visibilityState === 'hidden' && dirty().length) void send() }
    window.addEventListener('beforeunload', ask); document.addEventListener('visibilitychange', hide)
    return () => { gone.current = true; window.clearTimeout(timer.current); window.removeEventListener('beforeunload', ask); document.removeEventListener('visibilitychange', hide); if (dirty().length) void send() }
  }, [dirty, send])

  return useMemo(() => ({ draft, set, conflicts, settle, state, savedAt, error, flush }), [draft, set, conflicts, settle, state, savedAt, error, flush])
}
export type BlDraft = ReturnType<typeof useBlDraft>
