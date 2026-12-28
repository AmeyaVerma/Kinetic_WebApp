import { useEffect, useState } from 'react'
import { FileCheck2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { docsMissingChanged } from '../../lib/docsMissing'
import { useCompanyKind } from '../../lib/company'
import { fmtDateTime } from '../../lib/dates'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'

/**
 * Change 10 (19 Dec 2026, SQL 1530). Settings > Documents (Admin): the papers each booking type needs before its Tax Invoice can be created.
 * Starts on his approved list (Export: booking copy, SI, VGM, SB, approved HBL draft, MBL; Import: MBL, HBL, IGM no., arrival notice).
 * KYC (when the KYC block holds it) and the TDS letter (when the customer cut TDS) always count and are not on this list.
 */
type Choice = { item: string; label: string; export: boolean; import: boolean }
type Got = { export: string[]; import: string[]; export_default: boolean; import_default: boolean; updated: { at: string | null; by: string | null } | null; choices: Choice[] }
const TYPES = [['Export', 'export'], ['Import', 'import']] as const

export function DocsRequiredSection() {
  // 1750: at Kinetic the same list also holds the Tax Invoice on NVOCC bookings (one line says so; RKS sees no change)
  const kinetic = useCompanyKind() === 'kinetic'
  const [klLive, setKlLive] = useState(false) // the line shows only once SQL 1750 is in the database
  useEffect(() => {
    if (!kinetic) return
    void supabase.rpc('kl_docs_missing', { p_booking: '00000000-0000-0000-0000-000000000000' }).then(({ error }) => setKlLive(!error))
  }, [kinetic])
  const [got, setGot] = useState<Got | null>(null)
  const [pick, setPick] = useState<{ export: string[]; import: string[] }>({ export: [], import: [] })
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const take = (g: Got | null) => { setGot(g); if (g) setPick({ export: g.export, import: g.import }) }
  useEffect(() => { void supabase.rpc('docs_required_get').then(({ data }) => take(data as Got | null)) }, [])
  if (!got) return null

  const toggle = (k: 'export' | 'import', item: string) =>
    setPick((p) => ({ ...p, [k]: p[k].includes(item) ? p[k].filter((x) => x !== item) : [...p[k], item] }))
  const same = (k: 'export' | 'import') => [...pick[k]].sort().join() === [...got[k]].sort().join()
  const save = async (type: 'Export' | 'Import', k: 'export' | 'import') => {
    setBusy(type); setMsg('')
    const { data, error } = await supabase.rpc('docs_required_set', { p_type: type, p_items: pick[k] })
    setBusy('')
    if (error) { setMsg(error.message); return }
    take(data as Got); docsMissingChanged()
    setMsg(`${type} list saved. Open proformas follow it at once.`)
  }

  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><FileCheck2 size={16} className="text-primary" /> Papers needed before a Tax Invoice</span>} />
      <div className="space-y-4 px-5 pb-5" data-testid="docs-required">
        <p className="text-xs text-muted">A proforma can always be made. The Tax Invoice stays locked, with "Missing: ..." on the button, until every paper ticked here is on the booking. The customer's KYC (when the KYC block is on) always counts too. The TDS declaration is optional.</p>
        {kinetic && klLive && <p className="text-xs text-muted" data-testid="docs-required-kl">At Kinetic one list covers NVOCC bookings and freight jobs. On an NVOCC booking a paper also counts when its lifecycle step is ticked, the BL is issued on the BL desk, or the IGM, SB or (on an import) MBL number is on the booking. A freight job needs no papers until you save a list here, as at RKS.</p>}
        <div className="grid gap-4 md:grid-cols-2">
          {TYPES.map(([type, k]) => (
            <div key={type} className="rounded-btn border border-line p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-heading">{type} bookings</p>
                <span className="text-[11px] text-muted">{pick[k].length} ticked{got[`${k}_default`] ? ' · default list' : ''}</span>
              </div>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {got.choices.filter((c) => c[k]).map((c) => (
                  <label key={c.item} className="flex items-center gap-2 text-[13px] text-body">
                    <input type="checkbox" className="accent-acc" checked={pick[k].includes(c.item)} onChange={() => toggle(k, c.item)} />
                    {c.label}
                  </label>
                ))}
              </div>
              <Button size="sm" className="mt-3 disabled:opacity-50" disabled={busy !== '' || same(k)} onClick={() => void save(type, k)}>{busy === type ? 'Saving…' : `Save ${type.toLowerCase()} list`}</Button>
            </div>
          ))}
        </div>
        {msg && <p className="text-xs text-heading">{msg}</p>}
        {got.updated?.at && <p className="text-[11px] text-muted">Last changed {fmtDateTime(got.updated.at)}{got.updated.by ? ` by ${got.updated.by}` : ''}</p>}
      </div>
    </Card>
  )
}
