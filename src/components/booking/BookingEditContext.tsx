import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useUiStore } from '../../store/useUiStore'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import type { Booking } from '../../lib/types'
import { useCompanyKind } from '../../lib/company'
import { useAccess, useRoleOnlyView } from '../../lib/access'
import { useLeaveGuard } from '../../lib/leaveGuard'
import { BAD_DATE, badDateLeft } from '../../lib/bookingChecks'
import { askText } from '../ui/askText'
import { bkDateTime } from '../rks-booking/ui'

/**
 * Edit / Save for a saved booking.
 *
 * Fields used to commit the moment they lost focus, one at a time. That made
 * a half-finished correction live immediately -- change the consignee, get
 * distracted, and the booking already says something nobody approved -- and
 * it wrote a separate audit entry per keystroke-group rather than one entry
 * for the change someone actually made.
 *
 * Now a booking is read-only until an Admin presses Edit. Changes collect in
 * a draft, nothing reaches the database until Save, and Cancel discards the
 * lot. Save writes every changed column in a single update and logs one
 * activity line naming the fields that moved.
 *
 * 1020 (Ameya, 15 Dec: "the bookings section shouldnt need any approvals"): on Kinetic, anyone who can edit NVOCC bookings
 * (the same ticks the server checks in can_write_nvocc) uses this Edit session too, so their changes save at once instead of
 * raising a "field change" approval. Others on Kinetic read the booking only. Companies without these rules keep the old split.
 */

type Draft = Partial<Record<keyof Booking, unknown>>

interface BookingEditValue {
  /** True while the Admin has the booking open for editing. */
  editing: boolean
  /** Fields may be typed into right now. */
  canType: boolean
  isAdmin: boolean
  /** May press Edit and save directly: an Admin, or on Kinetic anyone who can edit NVOCC bookings (1020). */
  canEdit: boolean
  /** false while the person's rights are still being read, so canEdit is not known yet */
  ready: boolean
  /** Edits outside the Edit session go to Admin approval (never on Kinetic after 1020). */
  approvalPath: boolean
  /** False for a booking that only exists in the seeded list -- there is no
      database row to save into, so offering Edit would promise a save that
      cannot happen. */
  editable: boolean
  dirtyCount: number
  saving: boolean
  error: string | null
  begin: () => void
  cancel: () => void
  save: () => Promise<void>
  /** Current value for a field: the draft if touched, else the booking. */
  valueOf: <K extends keyof Booking>(field: K) => Booking[K]
  setField: <K extends keyof Booking>(field: K, value: Booking[K]) => void
}

const Ctx = createContext<BookingEditValue | null>(null)

/** The person who saved this booking in between, in words, with the version it has now; null when it cannot be read (then the plain refusal stands). */
async function otherPerson(dbId: string): Promise<{ text: string; version: number } | null> {
  const [who, now] = await Promise.all([supabase.rpc('kl_who_changed', { p_booking: dbId }), supabase.from('bookings').select('version').eq('id', dbId).maybeSingle()])
  const w = who.data as { who: string; at: string; what: string | null } | null, v = (now.data as { version?: number } | null)?.version
  if (who.error || !w || typeof v !== 'number') return null
  const at = new Date(w.at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })
  return { version: v, text: `${w.who} changed this booking at ${at}${w.what ? ` (${w.what})` : ''} while you were editing. Nothing was saved. What you typed is still here: press Save again to keep yours, or Cancel to keep theirs.` }
}

export function BookingEditProvider({
  booking,
  children,
  validate,
}: {
  booking: Booking
  children: ReactNode
  /** Optional check of the booking as it would be after the save; a message stops the save and is shown. Kinetic NVOCC only. */
  validate?: (merged: Booking) => string | null
}) {
  const saveBookingEdits = useDataStore((s) => s.saveBookingEdits)
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? user?.role) === 'admin'
  const access = useAccess(), roleOnly = useRoleOnlyView()
  const kinetic = useCompanyKind() === 'kinetic'
  const nvoccWriter = kinetic && !roleOnly && (access.can('kb.shipment.use') || access.can('kbookings.nvocc_new.use') || access.can('kb.overview.use'))
  const canEdit = isAdmin || nvoccWriter
  const ready = isAdmin || access.loaded
  const approvalPath = !canEdit && !kinetic

  const editable = !!booking.dbId
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Draft>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The version the booking had when this edit began (REQ-033). Absent until the
  // column exists, in which case the save simply does not check.
  const baseVersion = useRef<number | undefined>(undefined)

  const begin = useCallback(() => {
    setDraft({})
    setError(null)
    setEditing(true)
    baseVersion.current = undefined
    if (booking.dbId) {
      void Promise.resolve(supabase.from('bookings').select('version').eq('id', booking.dbId).maybeSingle()).then(({ data }) => {
        const v = (data as { version?: number } | null)?.version
        if (typeof v === 'number') baseVersion.current = v
      })
    }
  }, [booking.dbId])

  const cancel = useCallback(() => {
    setDraft({})
    setError(null)
    setEditing(false)
  }, [])

  const setField = useCallback(
    <K extends keyof Booking>(field: K, value: Booking[K]) => {
      setDraft((d) => {
        // Typing a value back to what it already was un-dirties the field,
        // so Save never writes a column that did not actually change.
        if ((booking[field] ?? '') === ((value as unknown) ?? '')) {
          const { [field]: _dropped, ...rest } = d
          return rest as Draft
        }
        return { ...d, [field]: value }
      })
    },
    [booking],
  )

  const valueOf = useCallback(
    <K extends keyof Booking>(field: K): Booking[K] =>
      (field in draft ? (draft[field] as Booking[K]) : booking[field]),
    [draft, booking],
  )

  const save = useCallback(async () => {
    // a date box still holding something that is no date: nothing is saved, so the box is not emptied without a word
    if (badDateLeft()) { setError(BAD_DATE); return }
    const fields = Object.keys(draft) as (keyof Booking)[]
    if (fields.length === 0) {
      setEditing(false)
      return
    }
    if (validate) {
      const problem = validate({ ...booking, ...draft } as Booking)
      if (problem) {
        setError(problem)
        return
      }
    }
    setSaving(true)
    setError(null)
    try {
      const write = (reason?: string) => saveBookingEdits(booking.id, draft, user?.name ?? (isAdmin ? 'Admin' : 'Staff'), baseVersion.current, reason)
      const wantsReason = (e: unknown) => e instanceof Error && /has an invoice.*reason/i.test(e.message)
      try { await write() } catch (e) {
        // SQL 4040: a customer, port or Import/Export changed after the invoice needs a reason, kept in the history (as on freight bookings)
        const why = wantsReason(e) ? await askText('This booking has an invoice.', { label: 'Reason for changing the customer, a port or Import/Export', okLabel: 'Save' }) : null
        if (!why) throw e
        // the same words as the last time are the same reason to the database: the time makes them new
        try { await write(why) } catch (again) { if (!wantsReason(again)) throw again; await write(`${why} (${bkDateTime(new Date())})`) }
      }
      setDraft({})
      setEditing(false)
    } catch (e) {
      const why = e instanceof Error ? e.message : 'Could not save'
      // C9: who it was, and nothing typed is lost: what the other person saved is read, and a second Save puts these fields over it
      const other = /^Someone else changed this booking/.test(why) && booking.dbId ? await otherPerson(booking.dbId) : null
      if (other) baseVersion.current = other.version
      setError(other?.text ?? why)
    }
    setSaving(false)
  }, [draft, booking, saveBookingEdits, user, isAdmin, validate])

  const dirtyCount = Object.keys(draft).length

  /* Unsaved changes must not disappear silently: a reload, a menu item, a link or Back asks first (lib/leaveGuard). */
  useLeaveGuard(dirtyCount > 0, `You have ${dirtyCount} unsaved change${dirtyCount === 1 ? '' : 's'} on this booking. Leave and discard them?`)

  const setUnsavedChanges = useUiStore((s) => s.setUnsavedChanges)
  useEffect(() => {
    setUnsavedChanges(dirtyCount)
    return () => setUnsavedChanges(0)
  }, [dirtyCount, setUnsavedChanges])

  const value = useMemo<BookingEditValue>(
    () => ({
      editing,
      canType: editing && canEdit,
      isAdmin,
      canEdit,
      ready,
      approvalPath,
      editable,
      dirtyCount,
      saving,
      error,
      begin,
      cancel,
      save,
      valueOf,
      setField,
    }),
    [editing, isAdmin, canEdit, ready, approvalPath, editable, dirtyCount, saving, error, begin, cancel, save, valueOf, setField],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/**
 * Inside the provider this drives edit mode. Outside it (Freight Forwarding,
 * which shares some of these components) it degrades to "not editing", so
 * those screens keep their existing behaviour.
 */
export function useBookingEdit(): BookingEditValue {
  const ctx = useContext(Ctx)
  if (ctx) return ctx
  return {
    editing: false,
    canType: false,
    isAdmin: false,
    canEdit: false,
    ready: true,
    approvalPath: false,
    editable: false,
    dirtyCount: 0,
    saving: false,
    error: null,
    begin: () => {},
    cancel: () => {},
    save: async () => {},
    valueOf: (() => undefined) as unknown as BookingEditValue['valueOf'],
    setField: () => {},
  }
}

/**
 * One binding for every editable booking field.
 *
 * `value` reads the draft while editing and the saved booking otherwise.
 * `commit` decides where a change goes:
 *   - Admin (or a Kinetic booking editor, 1020) mid-edit -> the draft, written only when Save is pressed
 *   - anyone else     -> the approval-request path where it still applies; read-only on Kinetic
 * `canType` is what the inputs use for `disabled`, so a booking is plainly
 * read-only until someone chooses to edit it.
 */
export function useFieldBinding<B extends { id: string }>(
  booking: B,
  fallbackCommit: (field: string, label: string, value: string) => void,
) {
  const { editing, canType, canEdit, approvalPath, valueOf, setField } = useBookingEdit()

  return {
    canType: canEdit ? canType : approvalPath,
    editing,
    value: (field: string): string => {
      const v = editing
        ? (valueOf as unknown as (f: string) => unknown)(field)
        : (booking as unknown as Record<string, unknown>)[field]
      return v === null || v === undefined ? '' : String(v)
    },
    commit: (field: string, label: string, value: string) => {
      if (editing && canEdit) {
        ;(setField as unknown as (f: string, v: unknown) => void)(field, value)
        return
      }
      if (canEdit || approvalPath) fallbackCommit(field, label, value)
    },
  }
}
