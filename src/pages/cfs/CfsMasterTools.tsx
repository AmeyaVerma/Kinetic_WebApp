import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { AddLookupModal } from '../../components/cfs/Pickers'
import { Card, Chip, ErrorLine, ExportBar, Input, Note, Table, Td, Tr } from '../../components/cfs/ui'
import { useCfsTenant, useRows, usePartners } from '../../lib/cfs/core'
import { isSaved } from '../../lib/cfs/tariff'
import { gstinProblem } from '../../lib/gstin'
import { partyProblem } from '../../lib/cfs/checks'
import { readMasterTable, type ImpField, type ImpRow } from '../../lib/cfs/masterImport'
import type { TAddon, TLine, Tariff } from './CfsTariffs'

/** Load an Excel or CSV list into a master. New names are added, names already there are updated; empty cells change nothing. */
export function MasterImport({ table, title, fields, rows, onClose, onDone }: { table: string; title: string; fields: ImpField[]; rows: { id: string; name: string; gstin?: string | null; kind?: string | null }[]; onClose: () => void; onDone: () => void }) {
  const tenant = useCfsTenant(); const [read, setRead] = useState<ReturnType<typeof readMasterTable> | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(''); const [names, setNames] = useState(false)
  const pick = async (f: File) => { setErr(null); try { setRead(readMasterTable(await (await import('../../lib/cfs/readTable')).readTable(f), fields, rows, (g) => gstinProblem(g), partyProblem)) } catch (e) { setErr(e instanceof Error ? e.message : 'The file could not be read.') } }
  const good = read?.rows.filter((r) => !r.problem) ?? []; const bad = read?.rows.filter((r) => r.problem) ?? []; const fresh = good.filter((r) => !r.id)
  // found by its GSTIN under another name: a list with a short or old name must not rename a customer that is on invoices
  const renames = good.filter((r) => r.id && r.was && r.was.trim() !== r.name.trim())
  const go = async () => {
    const failed: string[] = []; let n = 0
    const run = async (r: ImpRow) => {
      const extra = r.id ? {} : { tenant_id: tenant, ...(table === 'cfs_customers' || table === 'cfs_vendors' ? { zoho_id: `ERP-${Date.now().toString(36).toUpperCase()}${r.line}` } : {}) }
      const { data, error } = r.id ? await supabase.from(table).update(names ? r.out : Object.fromEntries(Object.entries(r.out).filter(([k]) => k !== 'name'))).eq('id', r.id).select('id') : await supabase.from(table).insert({ ...r.out, ...extra }).select('id')
      if (error || !data?.length) failed.push(`row ${r.line} ${r.name}: ${error?.message ?? 'not allowed'}`)
      n++; if (n % 10 === 0) setBusy(`${n} of ${good.length}`)
    }
    setBusy(`0 of ${good.length}`)
    for (let i = 0; i < good.length; i += 5) await Promise.all(good.slice(i, i + 5).map(run))
    setBusy(''); toast(`${good.length - failed.length} saved`)
    if (failed.length) { setErr(`Not saved: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}`); setRead(null) } else onDone()
  }
  return (
    <Modal open wide onClose={onClose} title={`Load ${title.toLowerCase()} from Excel`} subtitle="Use the same headings as the Excel button gives. A name or GSTIN already here is updated, a new one is added, empty cells change nothing."
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Close</Button>{good.length > 0 && <Button disabled={!!busy} onClick={() => void go()}>{busy ? `Saving ${busy}` : `Add ${fresh.length}, update ${good.length - fresh.length}`}</Button>}</div>}>
      <ErrorLine msg={err ?? read?.problem ?? null} />
      <label className="mb-3 inline-block cursor-pointer rounded-[8px] border border-line bg-card px-3 py-2 text-[13px] font-medium hover:bg-hov">{read ? 'Choose another file' : 'Choose the file'}<input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = '' }} /></label>
      {read && read.unknown.length > 0 && <Note tone="amber">Columns not used: {read.unknown.join(', ')}.</Note>}
      {bad.length > 0 && <Note tone="red">{bad.length} row{bad.length === 1 ? '' : 's'} left out: {bad.slice(0, 6).map((r) => `row ${r.line}${r.name ? ` ${r.name}` : ''} (${r.problem})`).join('; ')}{bad.length > 6 ? ' and more' : ''}.</Note>}
      {renames.length > 0 && <Note tone="amber">{renames.length} row{renames.length === 1 ? ' has' : 's have'} another name than the saved entry with that GSTIN: {renames.slice(0, 5).map((r) => `${r.name} is saved as ${r.was}`).join('; ')}{renames.length > 5 ? ' and more' : ''}. The saved name stays.<label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />Change the names too</label></Note>}
      {good.length > 0 && <Table head={['Row', 'Name', 'GSTIN', 'What happens', 'What changes']}>{good.slice(0, 100).map((r) => <Tr key={r.line}><Td>{r.line}</Td><Td bold>{r.name}</Td><Td>{String(r.out.gstin ?? '')}</Td><Td><Chip tone={r.id ? (renames.includes(r) ? 'amber' : 'blue') : 'green'}>{r.id ? 'Update' : 'Add'}</Chip></Td><Td className="whitespace-normal">{r.id ? [...(renames.includes(r) ? [names ? `Name: ${r.was} to ${r.name}` : `Saved as ${r.was}`] : []), ...(r.changes ?? [])].join('; ') || 'Nothing' : ''}</Td></Tr>)}</Table>}
    </Modal>
  )
}

type Kind = 'size' | 'ctype' | 'cargo' | 'delivery' | 'depot' | 'port'
const KINDS: [Kind, string][] = [['size', 'Container sizes'], ['ctype', 'Container types'], ['cargo', 'Cargo types'], ['delivery', 'Delivery types'], ['depot', 'Empty depots'], ['port', 'Terminals, Nhava Sheva']]
/** The short lists. A name is added, renamed or switched off; what is already on a job order stays as it was written. */
export function CfsLists({ canEdit }: { canEdit: boolean }) {
  const r = useRows<{ id: string; kind: string; name: string; active: boolean }>('cfs_lookups', { order: 'sort', asc: true, limit: 3000 })
  const [add, setAdd] = useState<Kind | null>(null); const [edit, setEdit] = useState<{ id: string; name: string } | null>(null); const [err, setErr] = useState<string | null>(null)
  const put = async (id: string, patch: { name?: string; active?: boolean }) => { const { data, error } = await supabase.from('cfs_lookups').update(patch).eq('id', id).select('id'); if (error || !data?.length) setErr(error ? (error.message.includes('duplicate') ? 'That name is already in the list.' : error.message) : 'You may not change this list.'); else { setErr(null); setEdit(null); r.reload() } }
  return (<>
    <ErrorLine msg={err ?? r.error} />
    <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">{KINDS.map(([k, label]) => { const list = r.rows.filter((x) => x.kind === k); return (
      <Card key={k} title={label} right={canEdit ? <button type="button" className="font-medium text-acc hover:underline" onClick={() => setAdd(k)}>+ Add</button> : `${list.length}`}>
        <ul className="divide-y divide-line text-[13.5px]">{list.map((x) => <li key={x.id} className="flex min-h-[38px] items-center justify-between gap-2 py-1">
          {edit?.id === x.id ? <span className="flex w-full items-center gap-2"><Input autoFocus aria-label="Name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && edit.name.trim()) void put(x.id, { name: edit.name.trim() }) }} /><button type="button" className="text-[12.5px] font-medium text-acc" onClick={() => edit.name.trim() && void put(x.id, { name: edit.name.trim() })}>Save</button><button type="button" className="text-[12.5px] text-mut" onClick={() => setEdit(null)}>Cancel</button></span>
            : <><span className={x.active ? 'text-ink' : 'text-mut line-through'}>{x.name}</span>{canEdit && <span className="flex gap-3 text-[12.5px]"><button type="button" className="text-acc hover:underline" onClick={() => setEdit({ id: x.id, name: x.name })}>Edit</button><button type="button" className="text-mut hover:underline" onClick={() => void put(x.id, { active: !x.active })}>{x.active ? 'Switch off' : 'Switch on'}</button></span>}</>}</li>)}
          {!list.length && <li className="py-2 text-mut">Nothing yet.</li>}</ul>
      </Card>) })}</div>
    {add && <AddLookupModal kind={add} onClose={() => setAdd(null)} onDone={() => { setAdd(null); r.reload() }} />}
  </>)
}

/** What an invoice would find no price for: charges without a rate on an active tariff, and customers with job orders but no tariff. */
export function MissingRates() {
  const t = useRows<Tariff>('cfs_tariffs', { order: 'customer_name', asc: true, limit: 3000 }); const l = useRows<TLine>('cfs_tariff_lines', { limit: 10000 }); const a = useRows<TAddon>('cfs_tariff_addons', { limit: 10000 })
  const jo = useRows<{ id: string; customer_id: string | null; customer_name: string | null; partner_code: string }>('cfs_job_orders', { select: 'id, customer_id, customer_name, partner_code', limit: 10000 }); const partners = usePartners(); const [q, setQ] = useState('')
  const slabs = useRows<{ tariff_id: string }>('cfs_tariff_slabs', { select: 'tariff_id', limit: 5000 }); const std = useRows<{ code: string; default_rate: number | null }>('cfs_charges', { select: 'code, default_rate' })
  const rows = useMemo(() => {
    const slabbed = new Set(slabs.rows.map((s) => s.tariff_id)); const has = new Set(std.rows.filter((c) => c.default_rate != null).map((c) => c.code)) // a charge with a standard rate is never without one
    const all = t.rows.filter((x) => isSaved(x) && x.status === 'active'); const live = all.filter((x) => !x.standard_for)
    // a kind of job order with its own storage table needs no storage rate from the customer
    const covered = (x: Tariff) => { const kinds = new Set(l.rows.filter((y) => y.tariff_id === x.id).map((y) => y.jo_type)); return kinds.size > 0 && [...kinds].every((k) => all.some((s) => s.standard_for === k && s.partner_code === x.partner_code)) }
    const out: { id: string | null; who: string; cfs: string; what: string; n: string }[] = []
    for (const x of live) {
      const id = x.customer_id
      l.rows.filter((y) => y.tariff_id === x.id && y.rate == null).forEach((y) => out.push({ id, who: x.customer_name, cfs: x.partner_code, what: `Handling, ${y.delivery}, ${y.jo_type}`, n: `${y.size} ft` }))
      a.rows.filter((y) => y.tariff_id === x.id && y.rate == null && !y.multiplier && !has.has(y.code) && !(y.code === 'storage_per_day' && (x.storage_rate != null || slabbed.has(x.id) || covered(x)))).forEach((y) => out.push({ id, who: x.customer_name, cfs: x.partner_code, what: y.label, n: y.size ? `${y.size} ft` : '' }))
      if (x.storage_rate == null && !slabbed.has(x.id) && !covered(x) && !a.rows.some((y) => y.tariff_id === x.id && y.code === 'storage_per_day')) out.push({ id, who: x.customer_name, cfs: x.partner_code, what: 'Storage per day', n: '' })
      if (x.free_days == null) out.push({ id, who: x.customer_name, cfs: x.partner_code, what: 'Free days', n: '' })
    }
    const seen = new Set<string>()
    jo.rows.forEach((j) => { const k = `${j.customer_id ?? j.customer_name}|${j.partner_code}`; if (!j.customer_name || seen.has(k)) return; seen.add(k); if (!live.some((x) => x.partner_code === j.partner_code && (j.customer_id ? x.customer_id === j.customer_id : x.customer_name === j.customer_name))) out.unshift({ id: j.customer_id, who: j.customer_name, cfs: j.partner_code, what: 'No tariff at all, and it has job orders', n: '' }) })
    return out
  }, [t.rows, l.rows, a.rows, jo.rows, slabs.rows, std.rows])
  const none = partners.rows.filter((p) => p.active && !t.loading && !t.rows.some((x) => isSaved(x) && x.status === 'active' && !x.standard_for && x.partner_code === p.code)).map((p) => p.code)
  const shown = rows.filter((r) => !q || `${r.who} ${r.cfs} ${r.what}`.toLowerCase().includes(q.toLowerCase()))
  return (<>
    {none.length > 0 && <Note tone="amber">No customer has a tariff for {none.join(' or ')} yet, so every {none.join(' or ')} invoice needs its rates typed.</Note>}
    <div className="mb-3 flex flex-wrap items-center gap-3"><Input className="max-w-[300px]" placeholder="Customer, CFS or charge" value={q} onChange={(e) => setQ(e.target.value)} /><span className="text-[13px] text-mut">{shown.length} rate{shown.length === 1 ? '' : 's'} missing</span><span className="ml-auto flex gap-2"><ExportBar name="fedrex-missing-rates" headers={['Customer', 'CFS', 'Charge', 'Size']} rows={shown.map((r) => [r.who, r.cfs, r.what, r.n])} /></span></div>
    <Table head={['Customer', 'CFS', 'Charge without a rate', 'Size']} loading={t.loading || l.loading || a.loading} empty="Every charge on every active tariff has a rate.">{shown.slice(0, 400).map((r, i) => <Tr key={i}><Td bold>{r.id ? <Link className="text-acc hover:underline" to={`/cfs/masters?tab=customers&open=${r.id}&page=tariff`}>{r.who}</Link> : r.who}</Td><Td>{r.cfs}</Td><Td>{r.what}</Td><Td>{r.n}</Td></Tr>)}</Table>
  </>)
}
