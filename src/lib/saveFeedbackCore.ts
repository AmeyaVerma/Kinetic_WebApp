/**
 * Ameya (Dec 17): "when we press save anywhere, it should show as saved atleast so we know its saved, do this everywhere".
 *
 * The pure half of the save confirmation (no DOM, no React), so tests/savefeedback can run it in Node.
 * saveFeedback.ts wires it to clicks, the Supabase fetch and the toast.
 *
 * How it works: pressing a button whose label starts with Save, Update or Submit arms a watch. Every database write
 * (POST, PATCH, PUT, DELETE to the REST API, storage or an edge function) that starts within ARM_MS joins the batch.
 * Once the last write in the batch has finished and nothing new has started for QUIET_MS, the batch ends with
 * "saved", or "failed" with the first reason. A press that writes nothing (a missing field stopped it) shows nothing.
 */

import { PREVIEW_READS } from './previewReads.ts'

export const ARM_MS = 8000
export const QUIET_MS = 450

/** Labels that mean "store what I changed". "Saved filters" and "Submitted" do not match (no word break after save/submit). */
const SAVE_LABEL = /^(save|update|submit)\b/i

export function normaliseLabel(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim()
}

export function isSaveLabel(raw: string | null | undefined): boolean {
  const l = normaliseLabel(raw)
  if (!l) return false
  if (/^update now\b/i.test(l)) return false // new app version: reloads the page, stores nothing
  return SAVE_LABEL.test(l)
}

/** The word the confirmation uses for a label: Submit shows Submitted, Update shows Updated, anything else Saved. */
export function doneWord(raw: string | null | undefined): string {
  const l = normaliseLabel(raw).toLowerCase()
  if (l.startsWith('submit')) return 'Submitted'
  if (l.startsWith('update')) return 'Updated'
  return 'Saved'
}

/** A request that stores something. Reads (GET, HEAD), sign-in calls and the error log never count. */
export function isWriteRequest(url: string, method: string | undefined): boolean {
  const m = (method ?? 'GET').toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false
  if (url.includes('/auth/v1/') || url.includes('/rest/v1/client_errors')) return false
  // a database function that only reads is no save: what the screen asks before the person has chosen must not say Saved (kr/148)
  const fn = /\/rest\/v1\/rpc\/(\w+)/.exec(url)?.[1]
  if (fn && PREVIEW_READS.has(fn)) return false
  return url.includes('/rest/v1/') || url.includes('/storage/v1/') || url.includes('/functions/v1/')
}

/** A PATCH or DELETE that came back as an empty list changed no row (the database's access rules hid it). */
export function isRowChange(url: string, method: string | undefined): boolean {
  const m = (method ?? '').toUpperCase()
  return (m === 'PATCH' || m === 'DELETE') && url.includes('/rest/v1/') && !url.includes('/rest/v1/rpc/')
}

const clip = (s: string, n = 180) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** Plain words for a failed write, from the HTTP status and the reply's JSON (PostgREST, storage or an edge function). */
export function failureText(status: number, body: unknown): string {
  const b = (body && typeof body === 'object' ? body : {}) as { message?: unknown; error?: unknown; msg?: unknown; code?: unknown; details?: unknown }
  const code = typeof b.code === 'string' ? b.code : ''
  const msg = [b.message, b.error, b.msg].find((x) => typeof x === 'string' && x.trim()) as string | undefined
  if (status === 401) return 'your sign-in has expired. Sign in again and press Save once more.'
  if (code === '42501' || (status === 403 && (!msg || /permission denied|row-level security|policy/i.test(msg)))) return 'you do not have access to change this.'
  if (code === '23505' || /duplicate key/i.test(msg ?? '')) return 'this already exists. Change the name or number and try again.'
  if (code === '23502' || /null value in column/i.test(msg ?? '')) return 'a required field is empty.'
  if (code === '23503' || /foreign key/i.test(msg ?? '')) return 'it points to a record that does not exist or is still in use.'
  if (code === '22P02' || code === '22007' || code === '22008' || /invalid input syntax/i.test(msg ?? '')) return 'one of the values is not in the right format (a date or a number).'
  if (status >= 500 && !msg) return 'the server had a problem. Try again in a minute.'
  if (msg) return clip(msg.trim().replace(/\.$/, '') + '.')
  return `the server refused it (error ${status}).`
}

export const NETWORK_TEXT = 'could not reach the server. Check the internet connection and try again.'
export const NO_ROWS_TEXT = 'nothing was changed. You may not have access to change this record.'

/** The answer never came: it may be saved, so "Not saved" would be a guess (kr/073). */
export const UNSURE_TEXT = 'We could not confirm the save. Look whether it was saved before you press it again.'
/** Calls that carry the form's own key (SQL 4039): their screen sends them again by itself and says what happened. */
export const isKeyedSave = (url: string): boolean => /\/rpc\/\w+_once\b/.test(url)

/** `quiet`: no answer to a keyed save; the screen speaks. `lost`: no answer to any other save. */
export type WriteResult = { ok: true; noRows?: boolean } | { ok: false; text: string; lost?: boolean; quiet?: boolean }
export type Outcome = { kind: 'saved'; word: string } | { kind: 'failed'; text: string } | { kind: 'unsure' }

type Timer = unknown
export interface WatchDeps<B> {
  now: () => number
  schedule: (fn: () => void, ms: number) => Timer
  cancel: (t: Timer) => void
  /** The pressed button starts or stops looking busy. */
  onBusy: (button: B, busy: boolean) => void
  /** The batch ended. `button` is the one that armed it. */
  onDone: (button: B, outcome: Outcome) => void
}

export class SaveWatch<B> {
  private button: B | null = null
  private label = ''
  private armedAt = 0
  private started = false
  private pending = 0
  private results: WriteResult[] = []
  private expiry: Timer | null = null
  private quiet: Timer | null = null
  private deps: WatchDeps<B>

  constructor(deps: WatchDeps<B>) { this.deps = deps }

  /** True while a save press is waiting for, or running, its writes. */
  get active() { return this.button !== null }

  /** A save button was pressed. A second press while the first save is still running is ignored. */
  arm(button: B, label: string) {
    if (this.started && this.pending > 0) return
    if (this.started) this.finish() // a batch in its quiet gap ends now, before the next press starts
    this.clear()
    this.button = button
    this.label = label
    this.armedAt = this.deps.now()
    this.expiry = this.deps.schedule(() => { if (!this.started) this.clear() }, ARM_MS)
  }

  /** A write is starting. Returns true when it belongs to the current save press. */
  begin(): boolean {
    if (this.button === null) return false
    if (!this.started && this.deps.now() - this.armedAt > ARM_MS) { this.clear(); return false }
    if (this.quiet !== null) { this.deps.cancel(this.quiet); this.quiet = null }
    if (!this.started) { this.started = true; this.deps.onBusy(this.button, true) }
    this.pending++
    return true
  }

  /** A write that begin() accepted has finished. */
  end(result: WriteResult) {
    if (this.button === null || this.pending === 0) return
    this.pending--
    this.results.push(result)
    if (this.pending === 0) this.quiet = this.deps.schedule(() => this.finish(), QUIET_MS)
  }

  private finish() {
    const button = this.button
    if (button === null) return
    const told = this.results.filter((r) => r.ok || !r.quiet), hushed = told.length === 0
    const bad = told.filter((r): r is { ok: false; text: string; lost?: boolean } => !r.ok), failed = bad.find((r) => !r.lost) ?? bad[0]
    const allNoRows = told.length > 0 && told.every((r) => r.ok && r.noRows)
    const word = doneWord(this.label)
    this.clear()
    this.deps.onBusy(button, false)
    if (hushed) return
    this.deps.onDone(button, failed?.lost ? { kind: 'unsure' } : failed ? { kind: 'failed', text: failed.text } : allNoRows ? { kind: 'failed', text: NO_ROWS_TEXT } : { kind: 'saved', word })
  }

  private clear() {
    if (this.expiry !== null) this.deps.cancel(this.expiry)
    if (this.quiet !== null) this.deps.cancel(this.quiet)
    this.expiry = this.quiet = null
    this.button = null
    this.label = ''
    this.started = false
    this.pending = 0
    this.results = []
  }
}
