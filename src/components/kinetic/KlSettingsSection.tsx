import { useCallback, useEffect, useState } from 'react'
import { SlidersHorizontal, Hash } from 'lucide-react'
import { Card, CardHeader } from '../ui/Card'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { fyCode } from '../../lib/klDomain'
import { fmtDate } from '../../lib/dates'
import { isFeatureKey } from '../../lib/features'
import { KL_MAIL_SETTING_KEY } from '../../lib/klMailTemplates'
import { NotSwitchedOn, isMissing } from '../../pages/kinetic/KlState'
import { KlSlotRatesCard } from './KlSlotRatesCard'

/** Sweep 18 Dec: the saved notes carry working labels ("Decision 1:", "Row 017 (17 Dec, assumed yes):", "P5:", file numbers); the screen shows the rule only, starting with a capital. */
function plainNote(n: string): string {
  const t = n
    .replace(/^(Decision \d+( \([^)]*\))?|Row \d+( \([^)]*\))?|P\d+)\s*:\s*/i, '')
    .replace(/\s*\(files? [\d\s,-]+\)/i, '')
    .trim()
  return t ? t[0].toUpperCase() + t.slice(1) : ''
}

/** K20 / P1: the Kinetic NVOCC rules (kl_settings, file 1000) as plain choices. Admin only. A pending decision is marked. */
interface Row { key: string; value: unknown; note: string | null; pending_decision: boolean }
const CHOICES: Record<string, { label: string; options: { v: unknown; l: string }[] }> = {
  kinetic_rules: { label: 'Kinetic NVOCC rules', options: [{ v: true, l: 'On' }, { v: false, l: 'Off' }] },
  commission_basis: { label: 'Agent commission basis', options: [{ v: 'per_agreement', l: 'Set on each agency agreement' }] },
  import_dnd_start: { label: 'Import detention clock starts', options: [{ v: 'discharge', l: 'At discharge' }, { v: 'gate_out', l: 'At gate out from port' }] },
  import_slabs_from: { label: 'Import slabs count from', options: [{ v: 'standard_free_days', l: 'The tariff free days' }, { v: 'customer_free_days', l: "The customer's free days" }] },
  hbl_issuer: { label: 'Who issues the house BL', options: [{ v: 'mumbai_only', l: 'Mumbai only (agents request changes)' }] },
  house_igm_filer: { label: 'Who files the house IGM', options: [{ v: 'surveyor', l: 'The surveyor (the ERP builds the file)' }, { v: 'kinetic', l: 'Kinetic' }] },
  quotes_in_erp: { label: 'Quotes in the ERP', options: [{ v: false, l: 'No, quotes stay outside' }, { v: true, l: 'Yes' }] },
  credit_limits: { label: 'Credit limits', options: [{ v: false, l: 'No credit limits' }, { v: true, l: 'Use credit limits' }] },
  fx_mode: { label: 'Exchange rate', options: [{ v: 'per_invoice', l: 'Typed on each invoice' }, { v: 'daily', l: 'One rate a day' }] },
  hbl_equals_booking_no: { label: 'House BL number', options: [{ v: false, l: 'Own KLMTD series' }, { v: true, l: 'Same as the booking number' }] },
  csc_missing_blocks: { label: 'Box with no CSC date', options: [{ v: false, l: 'Can be picked up' }, { v: true, l: 'Cannot be picked up' }] },
  charges_from_list: { label: 'Charges only from the Invoice items list', options: [{ v: false, l: 'No, any charge can be typed' }, { v: true, l: 'Yes, once the list is filled' }] },
  mailbox_connected: { label: 'Mailbox for sending mail', options: [{ v: false, l: 'Not connected, no mail is queued' }, { v: true, l: 'Connected' }] },
  release_before_payment: { label: 'BL or DO released before payment', options: [{ v: 'admin_approval', l: 'Needs an Admin approval' }] },
}

/** Rules that are set when a release goes live and are only shown here: a plain name in place of the key they are saved under. */
const RULE_NAMES: Record<string, string> = {
  auto_close_on: 'Finished bookings close by themselves', box_days: 'One last day per container', box_notices: 'Free-day notices per container', box_notices_from: 'Free-day notices start on',
  box_rights: 'Who may enter container dates', close_when_done: 'Closing checks on freight jobs', customers_no_mbl: 'Master BL number hidden from customers', date_order: 'Dates in the wrong order are refused',
  icd_days_from_port: 'Free days of an ICD import', invoice_warnings: 'Invoice warnings', sail_by_date: 'Sailed by date', weights: 'Booking weight from the containers',
}
/** A rule nobody has named yet: its key in words. */
const ruleName = (k: string) => { const t = k.replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1) }
const ruleValue = (v: unknown) => v === true ? 'On' : v === false ? 'Off' : typeof v === 'string' ? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v) : JSON.stringify(v)

export function KlSettingsSection() {
  const user = useCurrentUser()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('kl_settings').select('key, value, note, pending_decision').order('key')
    if (isMissing(error)) { setMissing(true); setRows([]); return }
    // Part 7: the mail templates share this table but are edited on Settings > Email templates, not listed as a rule.
    // Nor are the switches of new screens (SQL 3620): they are set when a screen is released, they are not rules to choose.
    setRows(((data as Row[] | null) ?? []).filter((r) => r.key !== KL_MAIL_SETTING_KEY && !isFeatureKey(r.key)))
  }, [])
  useEffect(() => { void load() }, [load])

  const save = async (key: string, value: unknown) => {
    setBusy(key); setMsg(null)
    const { error } = await supabase.from('kl_settings').update({ value, updated_by: user?.name ?? null, updated_at: new Date().toISOString(), pending_decision: false }).eq('key', key)
    setBusy(null)
    setMsg(error ? `Could not save: ${error.message}` : 'Saved.')
    if (!error) void load()
  }

  if (missing) return <NotSwitchedOn what="Kinetic NVOCC rules" file="1000" />
  return (
    <>
      <Card>
        <CardHeader tag={<AdminOnlyTag />} title={<span className="flex items-center gap-2"><SlidersHorizontal size={16} className="text-accent" />NVOCC rules</span>} />
        <div className="px-5 pb-5">
          <p className="mb-3 text-fs-body text-text-2">How Kinetic's NVOCC work runs. Changing a rule changes the NVOCC screens and checks for Kinetic only.</p>
          {rows === null ? <p className="text-fs-body text-text-muted">Loading…</p> : (
            <ul className="divide-y divide-border">
              {rows.map((r) => {
                const c = CHOICES[r.key]
                const cur = JSON.stringify(r.value)
                return (
                  <li key={r.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-fs-body font-medium text-text">{c?.label ?? RULE_NAMES[r.key] ?? ruleName(r.key)}{r.pending_decision && <span className="ml-2 rounded-chip bg-surface-head px-1.5 py-0.5 text-fs-caption text-text-muted">waiting for a decision</span>}</p>
                      {r.note && plainNote(r.note) && <p className="text-fs-caption text-text-muted">{plainNote(r.note)}</p>}
                    </div>
                    {c ? (
                      <select aria-label={c.label} className="rounded-input border border-border bg-surface px-2 py-1.5 text-fs-body text-text" value={cur} disabled={busy === r.key}
                        onChange={(e) => void save(r.key, JSON.parse(e.target.value))}>
                        {!c.options.some((o) => JSON.stringify(o.v) === cur) && <option value={cur}>{String(r.value)}</option>}
                        {c.options.map((o) => <option key={JSON.stringify(o.v)} value={JSON.stringify(o.v)}>{o.l}</option>)}
                      </select>
                    ) : <span className="text-fs-body text-text">{ruleValue(r.value)}</span>}
                  </li>
                )
              })}
            </ul>
          )}
          {msg && <p className="mt-2 text-fs-caption text-text-muted" role="status">{msg}</p>}
        </div>
      </Card>
      <KlSlotRatesCard />
      <KlNumbersCard />
    </>
  )
}

/** The NVOCC series next to the KLF one (Booking numbers tab shows KLF). Read only: the database gives every number. */
function KlNumbersCard() {
  const fy = fyCode()
  const [last, setLast] = useState<Record<string, number>>({})
  useEffect(() => {
    let live = true
    // Part 8: the invoice series (KLINV, KLPF, KLCN, KLDN) count on one running counter (fy_code ALL in create_tax_invoice and
    // save_invoice); the NVOCC booking and house BL counters restart each year. Read each from the counter its number comes from.
    void supabase.from('document_sequences').select('series, fy_code, last_value').in('fy_code', [fy, 'ALL']).in('series', ['nvocc_booking', 'nvocc_bl', 'KLINV', 'KLPF', 'KLCN', 'KLDN'])
      .then(({ data }) => {
        if (!live) return
        const rows = (data as { series: string; fy_code: string; last_value: number }[] | null) ?? []
        setLast(Object.fromEntries(rows.filter((r) => r.fy_code === (r.series.startsWith('nvocc_') ? fy : 'ALL')).map((r) => [r.series, r.last_value])))
      })
    return () => { live = false }
  }, [fy])
  const rows: [string, string, string][] = [['NVOCC booking', 'KLNVO', 'nvocc_booking'], ['Tax invoice', 'KLINV', 'KLINV'],
    ['Proforma', 'KLPF', 'KLPF'], ['Credit note', 'KLCN', 'KLCN'], ['Debit note', 'KLDN', 'KLDN']]
  return (
    <Card>
      <CardHeader tag={<AdminOnlyTag />} title={<span className="flex items-center gap-2"><Hash size={16} className="text-accent" />NVOCC and invoice numbers</span>} />
      <div className="overflow-x-auto px-5 pb-5">
        <table className="w-full text-fs-body">
          <thead><tr className="text-left text-fs-caption text-text-muted"><th className="py-1 pr-3 font-medium">Document</th><th className="py-1 pr-3 font-medium">Next number</th><th className="py-1 font-medium">Given so far</th></tr></thead>
          <tbody>
            {rows.map(([l, p, s]) => (
              <tr key={s} className="border-t border-border"><td className="py-1.5 pr-3 text-text">{l}</td><td className="py-1.5 pr-3 font-mono text-text">{p}{fy}{String((last[s] ?? 0) + 1).padStart(6, '0')}</td><td className="py-1.5 text-text-2">{last[s] ?? 0}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-fs-caption text-text-muted">Each number is prefix, financial year and 6 digits. NVOCC booking numbers restart each April; house BL numbers are KL + POL + POD + 6 digits (Settings, Numbers); invoice and note numbers run on one count. The database gives it; it never changes once given.</p>
      </div>
    </Card>
  )
}
