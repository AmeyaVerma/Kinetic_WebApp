import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { MasterDeleteButton } from '../../components/masters/MasterDeleteButton'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { TextInput } from '../../components/ui/Field'
import { SaveScope, savedRows } from '../../components/ui/SaveScope'
import { StagedInput } from '../../components/ui/Staged'
import { Badge } from '../../components/ui/Badge'
import { CsvButton } from '../../components/ui/CsvButton'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { MasterTableExcel } from '../../components/masters/MasterTableExcel'
import { useCompanyKind } from '../../lib/company'
import { Pager, usePaging } from '../../components/list/Pager'
import { BackLink } from '../../components/ui/BackLink'

interface Item {
  id: string
  item_code: string
  name: string
  item_group: string | null
  sac_hsn: string | null
  applies_to: string | null
  gst_rate: number
  default_uom: string
  default_currency: string
  default_rate: number
  review_notes: string | null
  zoho_gst_percent: number | null
  zoho_item_id_kinetic: string | null
  active: boolean
}

type Flag = 'all' | 'goods' | 'nosac' | 'differs' | 'ocean' | 'nokinetic'
const GOODS = 'Goods or retail item (not a logistics charge)'

/**
 * Master Data → Invoicing: the Invoice Items master (REQ-166), one list per company since KR7 (SQL 1280); RKS's was loaded from
 * Invoice Items Master.xlsx. It replaces the old browser-only charge-code list. The open rows from the
 * workbook are flagged: goods or retail items to review, items with no SAC/HSN, and items whose Zoho tax
 * differs from the ERP rule. Only an Admin changes a GST rate; every change is an audit row (old and new).
 */
export function InvoiceItemsMasterPage() {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAs ?? user?.role) === 'admin'
  // KR7 (SQL 1276): each company has its own list; Kinetic's comes from its own Zoho. Reload when the open company changes.
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const rksList = useCompanyKind() === 'rks'
  const [items, setItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useBackState('invoice-items-master-page.q', '')
  const [flag, setFlag] = useState<Flag>('all')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const all: Item[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('invoice_items')
        .select('id, item_code, name, item_group, sac_hsn, applies_to, gst_rate, default_uom, default_currency, default_rate, review_notes, zoho_gst_percent, zoho_item_id_kinetic, active')
        .order('item_code')
        .range(from, from + 999)
      if (error) { setMsg(error.message); break }
      all.push(...((data as Item[]) ?? []))
      if (!data || data.length < 1000) break
    }
    setItems(all)
    setLoading(false)
  }, [activeCompanyId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [load])

  const counts = useMemo(() => ({
    all: items.length,
    goods: items.filter((i) => i.item_group === GOODS).length,
    nosac: items.filter((i) => !i.sac_hsn).length,
    differs: items.filter((i) => i.zoho_gst_percent !== null && Number(i.zoho_gst_percent) !== Number(i.gst_rate)).length,
    ocean: items.filter((i) => /ocean freight/i.test(i.name)).length,
    nokinetic: items.filter((i) => !i.zoho_item_id_kinetic).length,
  }), [items])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return items.filter((i) => {
      if (flag === 'goods' && i.item_group !== GOODS) return false
      if (flag === 'nosac' && i.sac_hsn) return false
      if (flag === 'differs' && !(i.zoho_gst_percent !== null && Number(i.zoho_gst_percent) !== Number(i.gst_rate))) return false
      if (flag === 'ocean' && !/ocean freight/i.test(i.name)) return false
      if (flag === 'nokinetic' && i.zoho_item_id_kinetic) return false
      return !s || i.name.toLowerCase().includes(s) || i.item_code.toLowerCase().includes(s) || (i.sac_hsn ?? '').includes(s)
    })
  }, [items, q, flag])
  const paging = usePaging(shown, 'invoice-items', 50)

  /** Dec 17: a GST rate change waits for the Save bar; it reports there and in the line above the list. */
  const setRate = async (it: Item, raw: string) => {
    const rate = Number(raw)
    if (raw.trim() === '' || !Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('GST rate must be a number from 0 to 100.')
    if (rate === Number(it.gst_rate)) return
    savedRows(await supabase.from('invoice_items').update({ gst_rate: rate }).eq('id', it.id).select('id'))
    setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, gst_rate: rate } : x)))
    setMsg(`${it.item_code}: GST rate changed from ${it.gst_rate}% to ${rate}%. The change is logged.`)
  }
  const toggle = async (it: Item) => {
    const { error } = await supabase.from('invoice_items').update({ active: !it.active }).eq('id', it.id)
    if (error) return setMsg(error.message)
    setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, active: !x.active } : x)))
  }

  const tab = (k: Flag, label: string) => (
    <button key={k} onClick={() => setFlag(k)} className={`rounded-full px-3 py-1.5 text-xs font-medium ${flag === k ? 'bg-heading text-white dark:text-slate-900' : 'bg-surface-2 text-body hover:bg-line'}`}>
      {label} ({counts[k]})
    </button>
  )

  return (
    <SaveScope className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master Data</BackLink>
        <h1 className="mt-2 text-2xl font-bold">Invoicing · Invoice Items</h1>
          <MasterTableExcel title={"Invoice items"} table={'invoice_items'} className="mt-2" />
        <p className="mt-1 text-sm text-muted">The items every invoice line is picked from. Each company has its own list: RKS's was loaded from the workbook (ocean freight 5% GST, everything else 18%); Kinetic's comes from its own Zoho. {!isAdmin && 'Only an Admin can change a GST rate.'}</p>
      </div></HeroTitle>
      <div className="flex flex-wrap items-center gap-2">
        {tab('all', 'All items')}{tab('goods', 'Goods or retail to review')}{tab('nosac', 'No SAC/HSN')}{tab('differs', 'Tax differs from Zoho')}{tab('ocean', 'Ocean freight')}{!rksList && tab('nokinetic', 'Not from Zoho')}
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <div className="w-full max-w-xs"><TextInput placeholder="Search name, code or SAC…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="flex items-center gap-3">
            <p className="text-xs text-muted">{shown.length} item{shown.length === 1 ? '' : 's'}</p>
            <CsvButton filename="invoice-items" rows={shown.map((i) => ({ Code: i.item_code, Name: i.name, Group: i.item_group ?? '', 'SAC/HSN': i.sac_hsn ?? '', 'Applies to': i.applies_to ?? '', 'GST %': i.gst_rate, UOM: i.default_uom, Active: i.active ? 'Yes' : 'No', 'Review notes': i.review_notes ?? '' }))} />
          </div>
        </div>
        {msg && <p className="border-b border-line px-4 py-2 text-xs text-muted">{msg}</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Code</th><th className="px-3 py-3 font-medium">Item</th><th className="px-3 py-3 font-medium">SAC / HSN</th>
                <th className="px-3 py-3 font-medium">Applies to</th><th className="px-3 py-3 text-right font-medium">GST %</th><th className="px-3 py-3 font-medium">UOM</th>
                <th className="px-3 py-3 font-medium">Review</th><th className="px-5 py-3 font-medium">In use</th>
              </tr>
            </thead>
            <tbody>
              {paging.pageRows.map((i) => (
                <tr key={i.id} className={`border-b border-line last:border-0 ${i.active ? '' : 'opacity-50'}`}>
                  <td className="px-5 py-2.5 font-mono text-xs text-heading">{i.item_code}</td>
                  <td className="px-3 py-2.5 text-[13px] text-heading">{i.name}{i.item_group === GOODS && <span className="ml-2 rounded-badge bg-was px-1.5 py-0.5 text-[10px] font-semibold text-wa">goods to review</span>}</td>
                  <td className="px-3 py-2.5 font-mono text-xs">{i.sac_hsn ?? <Badge tone="attention" label="none" />}</td>
                  <td className="px-3 py-2.5 text-xs text-body">{i.applies_to}</td>
                  <td className="px-3 py-2.5 text-right">
                    {isAdmin ? (
                      <StagedInput type="number" min={0} max={100} step="any" value={String(i.gst_rate)} label={`GST rate, ${i.item_code}`} persistKey={`item-${i.id}-gst`} onSave={(v) => setRate(i, v)} className="!w-16 !px-1.5 !py-0.5 text-right font-mono text-xs" />
                    ) : <span className="font-mono text-xs">{i.gst_rate}</span>}
                    {i.zoho_gst_percent !== null && Number(i.zoho_gst_percent) !== Number(i.gst_rate) && <span className="ml-1 text-[10px] text-accent-orange" title="Zoho has a different tax on this item">Zoho {i.zoho_gst_percent}%</span>}
                  </td>
                  <td className="px-3 py-2.5 text-xs">{i.default_uom}</td>
                  <td className="max-w-xs px-3 py-2.5 text-[11px] text-muted">{i.review_notes}</td>
                  <td className="whitespace-nowrap px-5 py-2.5">{isAdmin ? <input type="checkbox" checked={i.active} onChange={() => void toggle(i)} /> : i.active ? 'Yes' : 'No'}<MasterDeleteButton table="invoice_items" id={i.id} name={i.name} onDone={() => void load()} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="px-5 py-8 text-center text-sm text-muted">{loading ? 'Loading…' : items.length === 0 ? 'No items loaded yet.' : 'No item matches.'}</p>}
        </div>
        {shown.length > 0 && <Pager p={paging} />}
      </Card>
    </SaveScope>
  )
}
