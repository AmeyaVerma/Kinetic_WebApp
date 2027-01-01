import { stopAtBadDate } from '../../lib/badDate'
import { useLeaveGuard } from '../../lib/cfs/leaveGuard'
import { useEffect, useRef, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { useYard } from '../../lib/cfs/yard'
import { useCfsTenant, useConfig, usePartners, useRows, addDays, daysBetween, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { containerServices, groupServices, perTeu, standardRate, storageDays, teuOf, TEU_NOTE, inWords, STANDARD_NOTE, type Billed, type ChargeDef, type Slab, type SvcBox, type TAddonD, type TLineD } from '../../lib/cfs/charges'
import { InvoiceSheet } from '../../components/cfs/InvoiceSheet'
import { Area, Card, ErrorLine, Input, Lab, Note, Select, useCan } from '../../components/cfs/ui'
import { AddChargeModal, AddZohoPartyModal, Pick } from '../../components/cfs/Pickers'
import type { InvContV, InvFull, InvLineV } from './CfsInvoicePrint'
import { FxPdfButtons, useFedrexCompany } from '../../components/cfs/FxPdf'
import { fedrexInvoiceDoc, fxLines, fxSummary } from '../../lib/cfs/fedrexDoc'
import { FxPaidSidebar, PAID_GREEN } from '../../components/cfs/FxPaidSidebar'
import { TdsHoldNote } from '../../components/cfs/FxTds'
import { useTdsHold } from '../../lib/cfs/tds'
import { callName, decider, FX_APPROVALS, sendProforma, takeBackProforma, useProformaRequest, waitsFor } from '../../lib/cfs/proformaApproval'
import { useCredits } from '../../lib/cfs/useCredits'
import { SalePurchase } from '../../components/cfs/FxPurchase'
import { extensionDate, tillDates, unbilledTo, useStorageTill } from '../../lib/cfs/storageTill'
import { noBlText, useHasBl } from '../../lib/cfs/blFirst'
import { SMALL, toReceive } from '../../lib/cfs/money'
import { nextNumber, seriesKey } from '../../lib/cfs/numbers'
import { mergeSameItems } from '../../lib/cfs/mergeLines'
import { gstModeFor, gstPlace, supplyPlace } from '../../lib/cfs/gst'
import { jobTariff, storageFor, tariffCharges, tariffRate, type TTariff } from '../../lib/cfs/tariff'
import { Modal } from '../../components/ui/Modal'
import { Chip } from '../../components/cfs/ui'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'

interface DLine { description: string; charge_code: string; qty: string; rate: string; note: string; container_id: string | null }
interface Branch { id: string; name: string; gstin: string | null; address: string | null; city: string | null; state: string | null }
interface Cust { id: string; name: string; gstin: string | null; address: string | null; pan: string | null; state: string | null }
const Row = ({ l, v, bold }: { l: string; v: number; bold?: boolean }) => <div className={`flex justify-between ${bold ? 'border-t border-line pt-1 font-semibold' : ''}`}><span>{l}</span><span>{inr(v)}</span></div>

/** One sales invoice, Fedrex shape (FJ6 + FJ7). Lines are one per service (qty = containers); any line can be taken off; the billing party is picked from the customer master only. */
export function CfsInvoicePage() {
  const { id } = useParams(); const isNew = !id || id === 'new'
  const nav = useNavigate(); const can = useCan(); const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const partners = usePartners(); const y = useYard()
  const invs = useRows<{ id: string; partner_code: string; invoice_no: string; proforma_no: string | null; status: string; deleted_at: string | null; job_order_id: string | null; paid_amount: number }>('cfs_invoices', { select: 'id, partner_code, invoice_no, proforma_no, status, deleted_at, job_order_id, paid_amount', limit: 20000 })
  const cfg = useConfig(); const { credits } = useCredits()
  const tariffs = useRows<TTariff>('cfs_tariffs', { select: 'id, customer_id, customer_name, partner_code, version, start_date, status, storage_rate, free_days, source, storage_from, standard_for', limit: 3000 }); const slabs = useRows<Slab>('cfs_tariff_slabs', { limit: 5000 })
  const tLines = useRows<TLineD>('cfs_tariff_lines', { limit: 5000 }); const tAdd = useRows<TAddonD>('cfs_tariff_addons', { limit: 5000 })
  const defs = useRows<ChargeDef>('cfs_charges', { order: 'sort', asc: true })
  const customers = useRows<Cust>('cfs_customers', { select: 'id, name, gstin, address, pan, state', order: 'name', asc: true, limit: 3000 })
  const [inv, setInv] = useState<InvFull | null>(null); const [saved, setSaved] = useState<InvLineV[]>([]); const [savedC, setSavedC] = useState<InvContV[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ proforma_no: '', branch: '', partner_code: '', invoice_no: '', invoice_date: todayIso(), delivery: todayIso(), jo: '', lot: '', party: '', gst_mode: 'intra', place: 'Maharashtra (27)', irn: '', remarks: '', rcm: 'No', payment_mode: 'NEFT/RTGS' })
  const [lines, setLines] = useState<DLine[]>([]); const [conts, setConts] = useState<InvContV[]>([]); const [notes, setNotes] = useState<string[]>([])
  const [lots, setLots] = useState<{ id: string; lot_no: number }[]>([])
  const [loaded, setLoaded] = useState(''); const openedFor = useRef('') // which saved state is on the screen
  const [editing, setEditing] = useState(false); const [rev, setRev] = useState(0); const [addPick, setAddPick] = useState('')
  // 20 Dec: "+ Add new" from the billing party and charge pickers
  const [addCust, setAddCust] = useState<string | null>(null); const [addChg, setAddChg] = useState<string | null>(null)

  useEffect(() => { if (isNew) return; void (async () => {
    const a = await supabase.from('cfs_invoices').select('*').eq('id', id).maybeSingle(); setInv(a.data as InvFull | null)
    const b = await supabase.from('cfs_invoice_lines').select('*').eq('invoice_id', id).order('sr'); setSaved((b.data as InvLineV[]) ?? [])
    const c = await supabase.from('cfs_invoice_containers').select('*').eq('invoice_id', id).order('sr'); setSavedC((c.data as InvContV[]) ?? []); setLoaded(`${id}:${rev}`)
  })() }, [id, isNew, rev])
  const jo = y.list.find((j) => j.id === f.jo)
  const hasBl = useHasBl(isNew || editing ? f.jo || null : inv?.job_order_id ?? null)
  // From a job order's Invoicing tab: /cfs/invoices/new?jo=<id> opens the new invoice with that job order and its customer picked
  const [qs] = useSearchParams()
  const preJo = isNew ? qs.get('jo') : null
  const ext = !!preJo && qs.get('ext') === '1' && f.jo === preJo // Storage extension: only the storage days after the ones already billed
  const till = useStorageTill(isNew && f.jo ? f.jo : undefined)
  useEffect(() => {
    // waits for the customer list: picked before it was here, the billing party stayed empty
    if (!preJo || f.jo || customers.loading) return
    const j = y.list.find((x) => x.id === preJo); if (!j) return
    setF((p) => ({ ...p, partner_code: j.partner_code, jo: j.id }))
    const c = customers.rows.find((x) => x.id === j.customer_id) ?? customers.rows.find((x) => x.name === j.customer_name); if (c) pickParty(c.id)
  }, [preJo, y.list, customers.rows, customers.loading]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (jo) void supabase.from('cfs_lots').select('id, lot_no').eq('job_order_id', jo.id).order('lot_no').then((r) => setLots((r.data as { id: string; lot_no: number }[]) ?? [])) }, [jo?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // the proforma number fills itself with the next one of the CFS's series (Settings); the tax invoice gets its own number when it is issued, as RKS
  const nextPi = f.partner_code ? nextNumber(cfg.map[seriesKey('pi', f.partner_code)], invs.rows.map((i) => i.proforma_no), f.invoice_date) : ''
  const piNo = isNew || editing ? (f.proforma_no || (editing ? '' : nextPi)) : ''
  const oldTaxNo = editing && inv && inv.invoice_no !== inv.proforma_no ? inv.invoice_no : ''
  const branches = useRows<Branch>('cfs_party_branches', { select: 'id, name, gstin, address, city, state', build: (q) => q.eq('owner_table', 'cfs_customers').eq('owner_id', f.party || '00000000-0000-0000-0000-000000000000').eq('active', true), deps: [f.party] })
  const branch = branches.rows.find((b) => b.id === f.branch)
  const dup = !!piNo && invs.rows.some((i) => i.partner_code === f.partner_code && !i.deleted_at && i.id !== inv?.id && (i.proforma_no ?? '').trim().toLowerCase() === piNo.trim().toLowerCase())
  const party = customers.rows.find((c) => c.id === f.party)
  const defName = (code: string) => defs.rows.find((d) => d.code === code)?.name ?? code
  // Rates come from the tariff of the customer on the job order (Sandesh, 27 Dec). The billing party decides only whose name, GSTIN and place of supply are printed.
  const joCust = jo ? jo.customer_id ?? customers.rows.find((c) => c.name === jo.customer_name)?.id ?? null : null
  const tariffNow = jobTariff(tariffs.rows, jo ? { ...jo, customer_id: joCust } : null, f.partner_code, f.invoice_date)
  const tid = tariffNow?.id ?? null
  const boxesOf = () => (jo ? y.rows.filter((r) => r.jo.id === jo.id && (!f.lot || r.c.lot_id === f.lot)).map((r) => r.c) : [])
  const rateOf = (code: string, size: string | null) => {
    const r = tariffRate(tid, code, { lines: tLines.rows, addons: tAdd.rows, size, delivery: (boxesOf()[0]?.delivery_type ?? jo?.delivery_type ?? null) as 'loaded' | 'destuff' | null, joType: jo?.jo_type, storageRate: tariffNow?.storage_rate ?? null })
    const dflt = standardRate(defs.rows.find((d) => d.code === code), size)
    return r != null ? { rate: String(r), note: '' } : dflt != null ? { rate: String(dflt), note: STANDARD_NOTE } : { rate: '', note: 'not in the tariff: type the rate' }
  }
  /** quantity and rate: a charge per TEU counts a 40 ft twice */
  const teu = (code: string, size: string | null, boxes: number) => { const r = rateOf(code, size); const two = perTeu(tAdd.rows, tid, code, size) && teuOf(size) === 2; return { ...r, qty: String(two ? boxes * 2 : boxes), note: two ? TEU_NOTE : r.note } }
  /** a charge picked by hand: one line, or one per size when 20 and 40 ft boxes are together (a charge per BL or per document stays one line) */
  const linesFor = (d: { code: string; name: string }): DLine[] => {
    const n = new Map<string, number>(); boxesOf().forEach((b) => { const k = /^4/.test(b.size ?? '') ? '40' : '20'; n.set(k, (n.get(k) ?? 0) + 1) })
    if (/BL|DOC|SHIP|JOB/i.test(uomOf(d.code))) return [{ description: d.name, charge_code: d.code, qty: '1', ...rateOf(d.code, [...n.keys()][0] ?? null), container_id: null }]
    if (n.size < 2) return [{ description: d.name, charge_code: d.code, ...teu(d.code, [...n.keys()][0] ?? null, Math.max(1, boxesOf().length)), container_id: null }]
    return [...n].sort().map(([k, q]) => ({ description: `${d.name} (${k}')`, charge_code: d.code, ...teu(d.code, k, q), container_id: null }))
  }
  const [tariffOpen, setTariffOpen] = useState(false)

  const pickParty = (pid: string) => {
    const c = customers.rows.find((x) => x.id === pid)
    setF((p) => ({ ...p, party: pid, branch: '', ...(c ? { gst_mode: gstModeFor(c.gstin, c.state), place: supplyPlace(c.gstin, c.state) } : {}) }))
  }
  const pickBranch = (bid: string) => {
    const b = branches.rows.find((x) => x.id === bid); const st = b?.state || party?.state
    setF((p) => ({ ...p, branch: bid, gst_mode: p.gst_mode === 'none' ? 'none' : gstModeFor(b?.gstin || party?.gstin, st), place: supplyPlace(b?.gstin || party?.gstin, st) }))
  }
  const taxPlace = party ? gstPlace(branch?.gstin || party.gstin, branch?.state || party.state) : null
  // a customer added here, or an older draft: outside Maharashtra is IGST at once
  useEffect(() => { if ((isNew || editing) && taxPlace === 'outside' && f.gst_mode === 'intra') setF((p) => ({ ...p, gst_mode: 'inter', place: p.place === 'Maharashtra (27)' ? supplyPlace(branch?.gstin || party?.gstin, branch?.state || party?.state) : p.place })) }, [isNew, editing, taxPlace, f.gst_mode]) // eslint-disable-line react-hooks/exhaustive-deps
  // earlier invoices of this job order (Sandesh, 27 Dec: a box that leaves after the billed date gets a second invoice for the extra days and anything done since)
  const earlier = jo ? invs.rows.filter((i) => i.job_order_id === jo.id && i.status !== 'cancelled' && !i.deleted_at && i.id !== (editing ? inv?.id : '')) : []
  /** all lines from the tariff; with `storageOnly` (the delivery date changed) only the storage lines and the container days */
  const draft = async (upto = f.delivery, storageOnly = false) => {
    if (!jo) return
    const billed = new Map<string, Billed>()
    if (earlier.length) {
      const { data, error } = await supabase.from('cfs_invoice_containers').select('container_id, storage_to, scan_type, examine').in('invoice_id', earlier.map((i) => i.id))
      if (error) { setErr(error.message); return }
      ;((data as { container_id: string | null; storage_to: string | null; scan_type: string | null; examine: string | null }[]) ?? []).forEach((r) => {
        if (!r.container_id) return
        const b = billed.get(r.container_id)
        billed.set(r.container_id, { storage_to: [b?.storage_to, r.storage_to].filter((x): x is string => !!x).sort().pop() ?? null, scanned: !!b?.scanned || (!!r.scan_type && r.scan_type !== 'NA'), below25: !!b?.below25 || r.examine === 'Below 25%', above25: !!b?.above25 || r.examine === 'Above 25%' })
      })
    }
    const boxes = boxesOf().map((c) => (jo.jo_type === 'Enbloc' ? { ...c, free_days: 0 } : c)) // En-Block has no free days
    const st = storageFor(tariffNow, jo.jo_type, f.partner_code, f.invoice_date, { tariffs: tariffs.rows, slabs: slabs.rows, addons: tAdd.rows, lines: tLines.rows })
    const ctx = { lines: tLines.rows, addons: tAdd.rows, defs: defs.rows, storageRate: st.tariff?.storage_rate ?? null, slabs: slabs.rows, storageFrom: st.tariff?.storage_from, freeDays: st.free, storageTid: st.tariff?.id, storageName: st.tariff?.customer_name, today: upto, billed }
    const freeOf = (c: (typeof boxes)[number]) => storageFor(tariffNow, jo.jo_type, f.partner_code, f.invoice_date, { tariffs: tariffs.rows, slabs: slabs.rows, addons: tAdd.rows, lines: tLines.rows }, { size: c.size, delivery: c.delivery_type ?? jo.delivery_type }).free
    const res = boxes.map((c) => ({ c, s: containerServices(c as unknown as SvcBox, { ...jo, tariff_id: tid }, { ...ctx, freeDays: freeOf(c) }) })).filter((r) => (ext ? r.s.rows.some((x) => x.code === 'storage_per_day') : !billed.has(r.c.id) || r.s.rows.length))
    const fresh = mergeSameItems(groupServices(res.flatMap((r) => r.s.rows)).map((g) => ({ description: g.description, charge_code: g.code, qty: String(g.qty), rate: g.rate == null ? '' : String(g.rate), note: g.note, container_id: null })))
    setLines((p) => (storageOnly ? [...p.filter((l) => l.charge_code !== 'storage_per_day'), ...fresh.filter((l) => l.charge_code === 'storage_per_day')] : fresh))
    const names = (l: typeof earlier) => l.map((i) => i.proforma_no || i.invoice_no).join(', ')
    const unpaid = earlier.filter((i) => i.status === 'draft' && i.paid_amount <= 0)
    const early = boxes.filter((c) => !c.cfs_out_date && c.cfs_in_date && c.cfs_in_date > upto); const ahead = daysBetween(todayIso(), upto) ?? 0
    const otherFree = res.filter(({ c }) => { const t = freeOf(c); return tid && c.cfs_in_date && c.free_days != null && t != null && c.free_days !== t })
    setNotes([...new Set([...(early.length ? [`The expected delivery date, ${fmtDate(upto)}, is before CFS IN of ${early.map((c) => `${c.container_no} (${fmtDate(c.cfs_in_date)})`).join(', ')}, so there is no storage on ${early.length === 1 ? 'it' : 'them'}. Correct the date.`] : []),
      ...(ahead > 60 ? [`The expected delivery date is ${ahead} days ahead. Storage is counted up to it.`] : []),
      ...otherFree.map(({ c }) => `${c.container_no} has ${c.free_days} free days; the tariff gives ${freeOf(c)}. The ${c.free_days} on the box are used. Change them under In CFS, Details, if that is not what was agreed.`),
      ...res.flatMap((r) => r.s.notes),
      ...(billed.size ? [res.some((r) => billed.has(r.c.id)) ? ext ? `Already invoiced: ${names(earlier)}. Only the storage days after it are here.` : `Already invoiced: ${names(earlier)}. Only what came after it is here: more storage days, and any scan or examination not billed yet.` : `Already invoiced: ${names(earlier)}. Nothing new on these containers up to ${fmtDate(upto)}. Choose a later delivery date, or add a charge.`] : []),
      ...(ext && res.some((r) => !billed.has(r.c.id)) ? [`${res.filter((r) => !billed.has(r.c.id)).map((r) => r.c.container_no).join(', ')} has no invoice yet. An extension bills storage only: make the normal proforma for the other charges.`] : []),
      ...(unpaid.length && !ext ? [`${names(unpaid)} is not paid yet. If the customer has not paid it, edit that proforma instead of making a second one.`] : [])])])
    setConts(res.map(({ c, s }, i) => {
      const st = storageDays(c, upto); const was = billed.get(c.id)?.storage_to; const from = was && st.from ? addDays(was, 1) : st.from
      const days = from && st.to ? Math.max(0, (daysBetween(from, st.to) ?? -1) + 1) : 0
      return { id: c.id, sr: i + 1, container_no: c.container_no, size: c.size, cargo: c.cargo, scan_type: c.scan_type, examine: c.rms ? 'RMS' : c.below25 ? 'Below 25%' : c.above25 ? 'Above 25%' : 'None', weight: c.weight, gate_in: c.cfs_in_date, storage_from: days ? from : null, storage_to: days ? st.to : was ?? null, total_days: days || null, free_days: jo.jo_type === 'Enbloc' ? 0 : c.free_days ?? freeOf(c), paid_days: s.rows.filter((x) => x.code === 'storage_per_day').reduce((a, x) => a + x.qty, 0), storage_charges: s.rows.filter((x) => x.code === 'storage_per_day').reduce((a, x) => a + (x.rate ?? 0) * x.qty, 0) }
    }))
  }
  /** paid days as they print: they follow the storage lines, so a storage line taken off or changed by hand is not contradicted by the container table */
  const paidNow = (c: InvContV) => { const st = lines.filter((l) => l.charge_code === 'storage_per_day'); return !st.length ? 0 : conts.length === 1 ? st.reduce((a, l) => a + (Number(l.qty) || 0), 0) : c.paid_days ?? null }
  const charged = lines.filter((l) => l.charge_code === 'storage_per_day').reduce((a, l) => a + (Number(l.qty) || 0), 0); const due_ = conts.reduce((a, c) => a + (c.paid_days ?? 0), 0)
  // the storage invoice before this one, not paid yet: its date is changed, no second one is made (the database refuses it too)
  const openStorage = isNew ? conts.map((c) => till.map.get(c.id)).find((t) => t?.open_id || t?.open_till) ?? null : null
  const openText = openStorage ? `Storage till ${fmtDate(openStorage.open_till)} is on ${openStorage.open_no ?? 'another invoice'}, which is not paid in full yet. Change the Storage upto date on that one, or record its payment first.` : ''
  const paidTill = tillDates(conts.map((c) => till.map.get(c.id)).map((t) => (t && t.paid_till && t.free_till && t.paid_till > t.free_till ? t.paid_till : null)))
  const [drafting, setDrafting] = useState(false) // Save waits: right after the date is changed the storage lines are still being worked out
  const redo = async (d?: string) => { setDrafting(true); try { await draft(d ?? f.delivery, d !== undefined) } finally { setDrafting(false) } }
  // with nothing drafted yet (a second proforma opens empty when today is billed already) a new date drafts it all
  const setDelivery = (d: string) => { setF((p) => ({ ...p, delivery: d })); if (!d || !jo) return; if (ext || lines.length || conts.length) void redo(d); else { setDrafting(true); void draft(d).finally(() => setDrafting(false)) } }
  // opened from a job order: the charges of the tariff are there at once
  const drafted = useRef(false); const ready = !tariffs.loading && !tLines.loading && !tAdd.loading && !defs.loading && !slabs.loading && !invs.loading
  useEffect(() => { if (!preJo || drafted.current || !ready || f.jo !== preJo || !jo || lines.length || !boxesOf().length || (ext && !till.ready)) return; drafted.current = true; if (ext) setDelivery(extensionDate(boxesOf().filter((c) => !c.cfs_out_date).map((c) => till.map.get(c.id)).filter((x) => !!x), todayIso())); else void redo() }, [preJo, ready, f.jo, f.party, y.rows, till.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  // a container's free days or CFS IN changed after the draft was saved: the edit opens with the days worked out again, the other charges as they were
  const stale = useRef(false)
  useEffect(() => { if (!editing || !stale.current || !ready || !jo || !tid && !lines.length) return; stale.current = false; void redo(f.delivery) }, [editing, ready, jo?.id, tid]) // eslint-disable-line react-hooks/exhaustive-deps
  const addCharge = () => { const d = defs.rows.find((x) => x.code === addPick); if (!d) return; setLines((p) => mergeSameItems([...p, ...linesFor(d)])); setAddPick('') }

  // 2440 (RKS way): GST rate per line from the charge master, split per line, total rounded to the rupee with the round-off shown
  const gstOf = (code: string) => { const d = defs.rows.find((x) => x.code === code); return f.gst_mode === 'none' ? 0 : Number(d?.gst_rate ?? 18) }
  const uomOf = (code: string) => (defs.rows.find((x) => x.code === code) as { uom?: string } | undefined)?.uom ?? 'NOS'
  const calc = fxLines(lines.map((l) => ({ description: l.description, sac: null, qty: Number(l.qty || 0), rate: Number(l.rate || 0), amount: Math.round(Number(l.qty || 0) * Number(l.rate || 0) * 100) / 100, gst_rate: gstOf(l.charge_code) })), f.gst_mode as 'intra' | 'inter' | 'none')
  const sub = calc.reduce((s, l) => s + l.taxable, 0)
  const cg = calc.reduce((s, l) => s + l.cgst, 0); const sg = calc.reduce((s, l) => s + l.sgst, 0); const ig = calc.reduce((s, l) => s + l.igst, 0)
  const raw = Math.round((sub + cg + sg + ig) * 100) / 100
  const total = Math.round(raw); const roundOff = Math.round((total - raw) * 100) / 100
  const gstSummary = fxSummary(calc)
  const merged = lines.length !== mergeSameItems(lines).length

  // typed and not saved yet: leaving asks first. A new proforma opened from a job order and not touched is no work lost
  const base = useRef(''); const [touched, setTouched] = useState(false); const state = JSON.stringify([f, lines, conts])
  useEffect(() => { if (!editing) base.current = ''; else if (!base.current) base.current = state }, [editing, state])
  useLeaveGuard(editing ? !!base.current && base.current !== state : isNew && (touched || (!!f.jo && f.jo !== preJo)))
  const saving = useRef(false)
  const save = async () => { if (saving.current) return; saving.current = true; try { await saveNow() } finally { saving.current = false } }
  const saveNow = async () => {
    if (stopAtBadDate(document)) return
    setErr(null)
    if (!tenant || !jo) { setErr('Choose a CFS and a job order.'); return }
    if (hasBl === false) { setErr(noBlText(jo.jo_no)); return }
    if (!piNo.trim() && !oldTaxNo) { setErr('Type the proforma number.'); return }
    if (dup) { setErr(`Proforma number ${piNo} is already used.`); return }
    if (!party) { setErr('Pick the billing party from the customer list.'); return }
    if (taxPlace === 'outside' && f.gst_mode === 'intra') { setErr(`${party.name} is outside Maharashtra: choose IGST.`); return }
    if (!lines.length) { setErr('The invoice has no lines.'); return }
    const lines_ = mergeSameItems(lines)
    if (lines.some((l) => !l.description.trim())) { setErr('Every line needs a description.'); return }
    const noRate = lines.filter((l) => l.rate.trim() === '' || !(Number(l.rate) >= 0) || !(Number(l.qty) > 0))
    if (noRate.length) { setErr(`No rate or quantity: ${noRate.map((l) => l.description).join(', ')}. Type it (0 only if it is free of charge), or remove the line.`); return }
    if (!f.delivery) { setErr('Give the expected delivery date: storage is counted up to it.'); return }
    const early = boxesOf().find((c) => !c.cfs_out_date && c.cfs_in_date && c.cfs_in_date > f.delivery && conts.some((x) => x.id === c.id))
    if (early) { setErr(`The expected delivery date is before CFS IN of ${early.container_no} (${fmtDate(early.cfs_in_date)}).`); return }
    if (f.delivery > addDays(todayIso(), 366)) { setErr('The expected delivery date is more than a year ahead.'); return }
    if (openStorage && charged > 0) { setErr(openText); return }
    const noStorage = !lines.some((l) => l.charge_code === 'storage_per_day')
    const s = editing && inv ? inv : null
    const { data, error } = await supabase.rpc('cfs_save_invoice', {
      p_invoice: { id: editing ? inv?.id : undefined, proforma_no: piNo.trim() || null, branch_id: f.branch || null, partner_code: f.partner_code, invoice_no: oldTaxNo, invoice_date: f.invoice_date, delivery_date: f.delivery, job_order_id: jo.id, lot_id: f.lot || null, customer_id: party.id, place_of_supply: f.place, bl_no: jo.bl_no, sac: '996711', gst_mode: f.gst_mode, irn: f.irn || null, remarks: f.remarks || null, rcm: f.rcm, payment_mode: f.payment_mode, created_by_name: me,
        cha_name: s ? s.cha_name : jo.cha, consignee_name: s ? s.consignee_name : jo.consignee, vessel: s ? s.vessel : jo.vessel, line_name: s ? s.line_name : jo.line, igm_no: s ? s.igm_no : jo.igm_no, igm_date: s ? s.igm_date : jo.igm_date, item_no: s ? s.item_no : jo.item_no, boe_no: s ? s.boe_no : jo.boe_no, boe_date: s ? s.boe_date : jo.boe_date, item_desc: s ? s.item_desc : jo.cargo_desc },
      p_lines: lines_.map((l) => ({ description: l.description, uom: perTeu(tAdd.rows, tid, l.charge_code) ? 'TEU' : uomOf(l.charge_code), charge_code: l.charge_code || null, container_id: l.container_id, qty: Number(l.qty || 1), rate: Number(l.rate || 0), note: l.note })),
      p_containers: conts.map((c) => ({ container_id: c.id || null, container_no: c.container_no, size: c.size, cargo: c.cargo, scan_type: c.scan_type, examine: c.examine, weight: c.weight, gate_in: c.gate_in, storage_from: c.storage_from, storage_to: noStorage && (c.paid_days ?? 0) > 0 ? unbilledTo(c) : c.storage_to, total_days: c.total_days, free_days: c.free_days ?? null, paid_days: paidNow(c), storage_charges: c.storage_charges })),
    })
    if (error) { setErr(error.message.includes('duplicate') ? `Proforma number ${piNo} is already used.` : error.message); return }
    toast('Proforma saved'); if (editing) { setEditing(false); setRev((x) => x + 1); return }
    nav(`/cfs/invoices/${data as string}`, { replace: true })
  }
  const cancel = async () => {
    if (!inv) return
    // the database keeps the money as an advance (cfs_invoice_cancelled); say so before, not after
    const { data } = await supabase.from('cfs_receipts').select('amount, tds_amount, advance_id').eq('invoice_id', inv.id).is('voided_at', null)
    const got = (data as { amount: number; tds_amount: number; advance_id: string | null }[] | null) ?? []; const plus = (a: number[]) => a.reduce((s, x) => s + Number(x), 0)
    const cash = plus(got.filter((r) => !r.advance_id).map((r) => r.amount)); const adv = plus(got.filter((r) => r.advance_id).map((r) => r.amount)); const tds = plus(got.map((r) => r.tds_amount))
    const money = [cash > 0 ? `₹ ${inr(cash)} received on it stays with ${inv.customer_name} as an advance, to use on the next proforma or give back.` : '', adv > 0 ? `₹ ${inr(adv)} paid from an advance goes back to that advance.` : '', tds > 0 ? `TDS of ₹ ${inr(tds)} no longer counts.` : ''].filter(Boolean).join(' ')
    const why = await askText(`Cancel tax invoice ${inv.invoice_no}?`, { label: `${money ? `${money} ` : ''}Type the reason.`, okLabel: 'Cancel invoice' })
    if (!why) return
    const { error } = await supabase.from('cfs_invoices').update({ status: 'cancelled', cancel_reason: why }).eq('id', inv.id)
    if (error) setErr(error.message); else { toast(cash > 0 ? `Invoice cancelled. ₹ ${inr(cash)} is under Advances and deposits.` : 'Invoice cancelled'); nav('/cfs/invoices') }
  }
  const [issueOpen, setIssueOpen] = useState(false); const tdsHold = useTdsHold(inv?.id, inv?.status === 'draft', rev)
  const [payOpen, setPayOpen] = useState(false)
  const admin = useIsAdminView()
  const delDraft = async () => {
    if (!inv) return
    const why = await askText('Reason for deleting this draft (an Admin can restore it)')
    if (!why) return
    const { error } = await supabase.rpc('cfs_delete_invoice', { p_id: inv.id, p_reason: why })
    if (error) setErr(error.message); else { toast('Draft deleted. It stays under Deleted drafts.'); nav('/cfs/invoices') }
  }
  const asked = useProformaRequest(isNew ? undefined : id, rev)
  const [sending, setSending] = useState<string | null>(null)
  const send = async () => {
    if (!inv || sending === null) return
    const e = await sendProforma(inv.id, sending)
    if (e) { setErr(e); setSending(null); return }
    setErr(null); setSending(null); toast('Sent for approval'); setRev((v) => v + 1)
  }
  const takeBack = async () => {
    if (!asked) return
    const e = await takeBackProforma(asked.id)
    if (e) setErr(e); else { setErr(null); toast('Taken back'); setRev((v) => v + 1) }
  }
  const restore = async () => {
    if (!inv) return
    const { error } = await supabase.rpc('cfs_restore_invoice', { p_id: inv.id })
    if (error) setErr(error.message); else { toast('Draft restored'); setRev((x) => x + 1) }
  }
  const startEdit = () => {
    if (!inv) return
    const boxOfNo = new Map(y.rows.filter((r) => r.jo.id === inv.job_order_id).map((r) => [r.c.container_no, r.c.id]))
    setF({ branch: (inv as InvFull & { branch_id?: string | null }).branch_id ?? '', proforma_no: (inv as InvFull & { proforma_no?: string | null }).proforma_no ?? '', partner_code: inv.partner_code, invoice_no: inv.invoice_no, invoice_date: inv.invoice_date, delivery: inv.delivery_date ?? savedC.map((c) => c.storage_to ?? '').sort().pop() ?? todayIso(), jo: inv.job_order_id ?? '', lot: inv.lot_id ?? '', party: inv.customer_id ?? '', gst_mode: inv.gst_mode, place: inv.place_of_supply ?? '', irn: inv.irn ?? '', remarks: inv.remarks ?? '', rcm: inv.rcm ?? 'No', payment_mode: inv.payment_mode ?? 'NEFT/RTGS' })
    setLines(saved.map((l) => ({ description: l.description, charge_code: l.charge_code ?? '', qty: String(l.qty), rate: String(l.rate), note: '', container_id: null })))
    // here a row's id is the container's own id; a saved row has an id of its own beside it
    setConts(savedC.map((c) => ({ ...c, id: c.container_id ?? boxOfNo.get(c.container_no) ?? '' }))); setNotes([]); setEditing(true)
    stale.current = savedC.some((c) => { const b = y.rows.find((r) => r.c.id === (c.container_id ?? boxOfNo.get(c.container_no)))?.c; return !!b && !b.cfs_out_date && ((b.free_days != null && b.free_days !== c.free_days) || b.cfs_in_date !== c.gate_in) })
  }
  // Siddharth, 1 Jan: an invoice opens on the invoice screen, as at RKS, ready to change; the PDF is behind its button. Approved, with the approvers or with money on it, it opens to read.
  const mayEdit = !!inv && inv.status === 'draft' && !(inv as InvFull & { deleted_at?: string | null }).deleted_at && inv.paid_amount <= 0 && can('cfs.invoices.use')
  const opensToEdit = mayEdit && !inv?.approved_at && asked !== undefined && asked?.status !== 'Waiting'
  const byItself = useRef(false)
  useEffect(() => { setEditing(false) }, [id, rev]) // sent, paid, taken back: read again first
  useEffect(() => { if (editing && byItself.current && !opensToEdit) setEditing(false) }, [editing, opensToEdit]) // with the approvers since
  useEffect(() => {
    if (isNew || loaded !== `${id}:${rev}` || inv?.id !== id || y.loading || openedFor.current === loaded || !opensToEdit || editing) return
    openedFor.current = loaded; byItself.current = true; startEdit()
  }, [loaded, opensToEdit, y.loading, editing]) // eslint-disable-line react-hooks/exhaustive-deps
  const fx = useFedrexCompany()
  // drawn once, when all it prints is there: each redraw holds the page for a moment
  const doc = useMemo(() => {
    if (!inv || fx.loading || y.loading) return null
    const j = y.all.find((x) => x.id === inv.job_order_id)
    return fedrexInvoiceDoc({ ...(inv as unknown as Parameters<typeof fedrexInvoiceDoc>[0]), jo_no: j?.jo_no ?? null, jo_type: j?.jo_type ?? null }, saved as unknown as Parameters<typeof fedrexInvoiceDoc>[1], savedC, fx.co, fx.partner(inv.partner_code))
  }, [inv, saved, savedC, fx.co, fx.loading, y.loading, y.all]) // eslint-disable-line react-hooks/exhaustive-deps

  const changed = editing && !!base.current && base.current !== state
  const opened = (sheet: ReactNode) => {
    if (!inv || inv.id !== id) return <ErrorLine msg={err} />
    const x = inv as InvFull & { deleted_at?: string | null; delete_reason?: string | null; deleted_by_name?: string | null; proforma_no?: string | null }
    const due = toReceive(inv, credits); const credited = credits.get(inv.id) ?? 0
    const title = x.deleted_at ? `Deleted draft ${x.proforma_no || inv.invoice_no}` : inv.status === 'draft' ? `Proforma ${x.proforma_no || inv.invoice_no}` : `Tax invoice ${inv.invoice_no}`
    const useIt = can('cfs.invoices.use')
    // Sandesh, 27 Dec: a proforma is approved before it goes to the customer
    const waits = inv.status === 'draft' && !x.deleted_at && !inv.approved_at && cfg.map.proforma_approval !== 'off'
    const held = tdsHold.rows.length > 0
    const open = waits && asked?.status === 'Waiting' ? asked : null; const no = asked?.status === 'Rejected' ? decider(asked) : null
    return (
      <>
        <div className="mb-1 text-[13px] text-mut"><Link to="/cfs/invoices" className="hover:underline">Sales invoices</Link> / {inv.status === 'draft' ? x.proforma_no || inv.invoice_no : inv.invoice_no}</div>
        <PageHeader title={title} subtitle={`${inv.customer_name} · ${inv.partner_code}${inv.status === 'draft' && !x.deleted_at ? ` · the tax invoice number is given when it is issued` : ''}`} actions={<>
          {open?.for_me && <Button onClick={() => nav(`${FX_APPROVALS}?open=${open.id}`)}>Approve or reject</Button>}
          {open && useIt && <Button variant="secondary" onClick={() => void takeBack()}>Take back</Button>}
          {waits && !open && asked !== undefined && useIt && <Button disabled={changed} title={changed ? 'Save the draft first' : undefined} onClick={() => setSending('')}>{asked && asked.status !== 'Withdrawn' ? 'Send again' : 'Send for approval'}</Button>}
          {editing && <Button variant={changed ? 'primary' : 'secondary'} onClick={save} disabled={!changed || drafting || hasBl === false}>Save draft</Button>}
          {!x.deleted_at && inv.status === 'draft' && useIt && <>{!editing && !opensToEdit && inv.paid_amount <= 0 && <Button variant="secondary" onClick={() => { byItself.current = false; startEdit() }}>Edit draft</Button>}{due >= SMALL ? <Button className={PAID_GREEN} disabled={changed} title={changed ? 'Save the draft first' : undefined} onClick={() => setPayOpen(true)}>Paid</Button> : <><Button variant="secondary" onClick={() => setPayOpen(true)}>Payments</Button>{!waits && <Button disabled={held} title={held ? 'Waits for a TDS declaration, see below' : undefined} onClick={() => setIssueOpen(true)}>Issue tax invoice</Button>}</>}</>}
          {!x.deleted_at && inv.status === 'issued' && (due >= SMALL && useIt ? <Button className={PAID_GREEN} onClick={() => setPayOpen(true)}>Paid</Button> : <Button variant="secondary" onClick={() => setPayOpen(true)}>Payments</Button>)}
          {!x.deleted_at && inv.status === 'issued' && useIt && <Button variant="secondary" onClick={cancel}>Cancel invoice</Button>}
          {!x.deleted_at && inv.status === 'draft' && admin && <Button variant="secondary" onClick={() => void delDraft()}>Delete draft</Button>}
          {x.deleted_at && admin && <Button onClick={() => void restore()}>Restore draft</Button>}
          {/* Ameya, 31 Dec: every staff login may view and download a proforma before it is approved; approving, editing and sending stay as they were */}
          {doc && <FxPdfButtons make={() => doc} name={x.proforma_no && inv.status === 'draft' ? x.proforma_no : inv.invoice_no} label={inv.status === 'draft' ? 'Proforma' : 'Tax invoice'} />}
        </>} />
        <ErrorLine msg={err} />
        {x.deleted_at && <Note tone="red">Deleted by {x.deleted_by_name ?? 'an Admin'}: {x.delete_reason}. Its number is free again. An Admin can restore it while the number is still free.</Note>}
        {waits && asked !== undefined && (open
          ? <Note tone="amber">Waiting for {waitsFor(open)}. One yes is enough. Sent by {open.sent_by} on {fmtDate(open.sent_at)}. It can go to the customer after that. A change now means it has to be sent again.</Note>
          : asked?.status === 'Changed' ? <Note tone="red">Changed after it was sent. Send it again.</Note>
          : no || inv.approve_note ? <Note tone="red">Rejected by {callName(no?.name ?? inv.approved_by_name ?? 'the approver')}: {inv.approve_note ?? 'No reason was given.'} Correct it if needed and send it again.</Note>
          : <Note tone="amber">Not sent for approval yet. It can go to the customer once it is approved.</Note>)}
        {!x.deleted_at && inv.status === 'draft' && inv.approved_at && <Note tone="green">Approved by {inv.approved_by_name} on {fmtDate(inv.approved_at)}. A change to the draft needs a new approval.</Note>}
        {!x.deleted_at && inv.status === 'draft' && !waits && <Note tone="amber">Proforma: send this to the customer for payment. {held && due < 0.5 ? 'Paid in full. The tax invoice can be issued once the TDS declaration below is in.' : due >= 0.5 ? `₹ ${inr(due)} still to receive${inv.paid_amount > 0 ? ` (₹ ${inr(inv.paid_amount)} received)` : ''}. Press Paid and give the UTR and payment advice. The tax invoice can be issued once it is paid in full.` : 'Paid in full. Issue the tax invoice: it gets its number and is frozen.'}</Note>}
        {!x.deleted_at && inv.status === 'draft' && inv.needs_refresh && <Note tone="red">The free days, dates or customs of a container changed after this proforma was made. {opensToEdit ? 'The days are worked out again below: check them and press Save draft.' : 'Press Edit draft, check the days and the charges, and save it again.'}</Note>}
        {!x.deleted_at && inv.status === 'draft' && hasBl === false && inv.job_order_id && <Note tone="red">The BL is not on the job order. Upload it first: without it this proforma cannot be changed or approved, and no tax invoice is made. <Link className="font-semibold underline" to={`/cfs/job-orders/${inv.job_order_id}`}>Open the job order</Link></Note>}
        {!x.deleted_at && inv.status === 'draft' && <TdsHoldNote late={tdsHold.rows} />}
        {inv.status === 'cancelled' && <Note tone="red">Cancelled: {inv.cancel_reason}</Note>}
        {inv.status === 'issued' && <Note>{due < 0.5 ? 'Paid in full.' : `₹ ${inr(due)} due of ₹ ${inr(inv.total)}${inv.paid_amount > 0 ? `, ₹ ${inr(inv.paid_amount)} received` : ''}${credited ? `, ₹ ${inr(Math.abs(credited))} ${credited > 0 ? 'credited' : 'debited'} by notes` : ''}.`}</Note>}
        {!x.deleted_at && inv.status !== 'cancelled' && fx.missing.length > 0 && <Note tone="amber">Not on the invoice yet: {fx.missing.join(', ')}. {can('cfs.settings.use') ? <>Type them once in <Link className="font-semibold underline" to="/cfs/settings?tab=company">Settings, Company</Link>.</> : 'An Admin types them once in Settings, Company.'}</Note>}
        {changed && <Note tone="amber">Changed, not saved yet. The PDF shows what is saved.{inv.approved_at || open ? ' Saving means it has to be approved again.' : ''}</Note>}
        {editing ? sheet : <InvoiceSheet inv={inv} jo={y.all.find((j) => j.id === inv.job_order_id)?.jo_no ?? null} joId={inv.job_order_id} lines={saved} conts={savedC} />}
        <div className="mt-5">{!x.deleted_at && <SalePurchase inv={inv} lines={saved} boxes={savedC.map((c) => c.container_no)} closed={!!y.all.find((j) => j.id === inv.job_order_id)?.closed} />}</div>
        {sending !== null && <Modal open onClose={() => setSending(null)} title="Send for approval" subtitle="It goes to all approvers. The first yes or no counts." footer={<div className="flex gap-2"><Button variant="secondary" onClick={() => setSending(null)}>Cancel</Button><Button onClick={() => void send()}>Send</Button></div>}>
          <Lab label="Note for the approver, optional"><Area rows={3} maxLength={1000} value={sending} onChange={(e) => setSending(e.target.value)} /></Lab></Modal>}
        {payOpen && <FxPaidSidebar what={{ side: 'in', inv: { ...inv, proforma_no: x.proforma_no ?? null }, credit: credited }} onClose={() => setPayOpen(false)} onChanged={() => setRev((r) => r + 1)} />}
        {issueOpen && <IssueModal inv={inv} first={cfg.map[seriesKey('inv', inv.partner_code)]} used={invs.rows.filter((i) => i.id !== inv.id && !i.deleted_at).map((i) => i.invoice_no)} missing={fx.missing} onClose={() => setIssueOpen(false)} onDone={(no) => { setIssueOpen(false); toast(`Tax invoice ${no} issued`); invs.reload(); setRev((r) => r + 1) }} />}
      </>
    )
  }

  const partnerList = partners.rows.filter((x) => x.active)
  const candidates = y.list.filter((j) => (!f.partner_code || j.partner_code === f.partner_code) && !j.closed && !j.cancelled_at)
  const poor = (l: DLine) => l.rate === '' || l.note
  const sheet = (
    <div onInput={() => setTouched(true)}>
      {jo && hasBl === false && <Note tone="red">{noBlText(jo.jo_no)} <Link className="font-semibold underline" to={`/cfs/job-orders/${jo.id}`}>Open the job order</Link></Note>}
      {dup && <Note tone="red">Proforma number {piNo} is already used.</Note>}
      {openStorage && charged > 0 && <Note tone="red">{openText} {openStorage.open_id && <Link className="font-semibold underline" to={`/cfs/invoices/${openStorage.open_id}`}>Open {openStorage.open_no}</Link>}</Note>}
      {isNew && paidTill.length > 0 && <Note tone="green">Storage paid till {paidTill.map(fmtDate).join(', ')}. This proforma bills the days after it.</Note>}
      {charged < due_ && conts.length > 0 && !drafting && <Note tone="amber">{charged ? `The storage lines have ${charged} day${charged === 1 ? '' : 's'}; the containers have ${due_}. The days left out are not billed later.` : `No storage is charged here, so the ${due_} storage day${due_ === 1 ? '' : 's'} stay open for the next invoice. To give them free of charge, keep the line and put the rate at 0.`}</Note>}
      {notes.map((n) => <Note key={n} tone="amber">{n}</Note>)}
      <Card title="Invoice">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Lab label="CFS"><Pick noun="CFS" none="Choose…" disabled={editing} value={f.partner_code} onChange={(v) => setF({ ...f, partner_code: v, jo: '', proforma_no: '' })} opts={partnerList.map((p) => ({ id: p.code, name: p.code }))} addNote="A CFS is added in Settings, with its address and mail list." /></Lab>
          <Lab label="Proforma number"><Input value={piNo} onChange={(e) => setF({ ...f, proforma_no: e.target.value })} placeholder="Pick the CFS first" /></Lab>
          <Lab label="Proforma date"><Input type="date" max={todayIso()} value={f.invoice_date} onChange={(e) => setF({ ...f, invoice_date: e.target.value })} /></Lab>
          <Lab label="Storage upto (expected delivery date, can be a future date)"><Input type="date" value={f.delivery} onChange={(e) => setDelivery(e.target.value)} /></Lab>
          <Lab label="Job order"><Pick noun="job order" none="Choose…" disabled={editing} value={f.jo} onChange={(v) => { const j = y.list.find((x) => x.id === v); setF({ ...f, jo: v, lot: '' }); if (j) { const c = customers.rows.find((x) => x.id === j.customer_id) ?? customers.rows.find((x) => x.name === j.customer_name); if (c) pickParty(c.id) } setLines([]); setConts([]) }} opts={candidates.map((j) => ({ id: j.id, name: j.jo_no, sub: [j.customer_name, j.invoiced ? 'already invoiced' : ''].filter(Boolean).join(' · ') }))} /></Lab>
          <Lab label="Lot (partial delivery)"><Select value={f.lot} onChange={(e) => setF({ ...f, lot: e.target.value })}><option value="">Whole job order</option>{lots.map((l) => <option key={l.id} value={l.id}>Lot {l.lot_no}</option>)}</Select></Lab>
          <Lab label="Billing party (customer master only)"><Pick noun="customer" none="Choose…" value={f.party} onChange={pickParty} opts={customers.rows.map((c) => ({ id: c.id, name: c.name, sub: c.gstin }))} onAdd={(t) => setAddCust(t)} /></Lab>
          {branches.rows.length > 0 && <Lab label="Branch (its GSTIN goes on the invoice)"><Select value={f.branch} onChange={(e) => pickBranch(e.target.value)}><option value="">Main address</option>{branches.rows.map((b) => <option key={b.id} value={b.id}>{b.name}{b.gstin ? ` · ${b.gstin}` : ''}</option>)}</Select></Lab>}
          <Lab label="GST"><Select value={f.gst_mode} onChange={(e) => setF({ ...f, gst_mode: e.target.value })}><option value="intra" disabled={taxPlace === 'outside'}>CGST + SGST</option><option value="inter">IGST</option><option value="none">No GST</option></Select></Lab>
          <Lab label="Place of supply"><Input value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} /></Lab>
          <Lab label="Whether tax on RCM"><Select value={f.rcm} onChange={(e) => setF({ ...f, rcm: e.target.value })}><option>No</option><option>Yes</option></Select></Lab>
          <Lab label="Payment mode"><Input value={f.payment_mode} onChange={(e) => setF({ ...f, payment_mode: e.target.value })} /></Lab>
          <Lab label="IRN (optional)"><Input value={f.irn} onChange={(e) => setF({ ...f, irn: e.target.value })} /></Lab>
        </div>
        {party && <p className="mt-3 text-[12.5px] text-mut">{party.name}{branch ? `, ${branch.name}` : ''} · GSTIN {branch?.gstin || party.gstin || '-'} · PAN {party.pan || '-'} · {(branch && [branch.address, branch.city].filter(Boolean).join(', ')) || party.address}. These come from the customer master and print on the invoice.</p>}
        {taxPlace === 'unknown' && f.gst_mode === 'intra' && <p className="mt-1 text-[12.5px] text-wa" data-testid="fx-no-state">{party?.name} has no GSTIN and no state in the customer master, so CGST + SGST is used. Outside Maharashtra it must be IGST: fill in the state.</p>}
        {jo && <p className="mt-1 text-[12.5px] text-mut">CHA {jo.cha || '-'} · Consignee {jo.consignee || '-'} · Vessel {jo.vessel || '-'} · IGM {jo.igm_no || '-'} · printed from the job order.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2"><Button variant="secondary" onClick={() => void redo(ext ? f.delivery : undefined)} disabled={!jo || drafting}>{ext ? 'Work out the storage again' : 'Draft lines from the tariff'}</Button><Button variant="secondary" onClick={() => setTariffOpen(true)} disabled={!tid}>Add tariff</Button>
          {jo && (tariffNow ? <span className="text-[12.5px] text-mut">Rates from <Chip tone="green" dot={false}>{tariffNow.customer_name} · {tariffNow.partner_code} v{tariffNow.version}</Chip>{party && joCust && party.id !== joCust ? `, the customer on the job order. Billed to ${party.name}.` : ''}</span> : <span className="text-[12.5px] text-wa">{jo.customer_name ? `${jo.customer_name}, the customer on the job order, has no ${f.partner_code} tariff. Add one in Masters, Customers, Tariff, or type the rates.` : 'The job order has no customer, so there is no tariff to read.'}</span>)}</div>
      </Card>
      {(lines.length > 0 || conts.length > 0 || notes.length > 0) && (
        <Card className="mt-5" title="Charges (one line per service)" right={`${conts.length} container${conts.length === 1 ? '' : 's'}. Quantity is containers, days for storage, or TEU where the tariff is per TEU (a 40 ft is 2). Any line can be removed.`} pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-[13.5px]"><thead><tr className="border-b border-line text-left text-[11.5px] uppercase text-mut"><th className="px-4 py-3">Service</th><th>Qty</th><th>Rate</th><th>GST</th><th className="text-right">Taxable</th><th className="text-right">Total</th><th /></tr></thead>
            <tbody>{lines.map((l, i) => { const up = (k: keyof DLine, v: string) => setLines(lines.map((x, j) => (j === i ? { ...x, [k]: v, ...(k === 'rate' ? { note: '' } : {}) } : x)))
              return <tr key={i} className="border-b border-line"><td className="px-4 py-2"><Input value={l.description} onChange={(e) => up('description', e.target.value)} />{poor(l) && l.note && <span className="text-[12px] text-wa">{l.note}</span>}</td><td className="px-1"><Input className="w-[70px]" value={l.qty} onChange={(e) => up('qty', e.target.value)} /></td><td className="px-1"><Input className="w-[110px]" value={l.rate} onChange={(e) => up('rate', e.target.value)} /></td><td className="px-2 text-mut">{calc[i]?.gstRate ?? 0}%</td><td className="px-4 text-right">{inr(calc[i]?.taxable ?? 0)}</td><td className="px-4 text-right">{inr(calc[i]?.amount ?? 0)}</td><td className="px-2"><button className="text-[12px] text-mut hover:underline" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></td></tr> })}</tbody></table></div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line p-3"><Pick className="w-full max-w-[320px]" noun="charge" placeholder="+ Add charge from the charge master…" value={addPick} onChange={setAddPick} opts={defs.rows.filter((d) => d.active && d.applies_to !== 'purchase').map((d) => ({ id: d.code, name: d.name }))} onAdd={(t) => setAddChg(t)} /><Button variant="secondary" size="sm" disabled={!addPick} onClick={addCharge}>Add</Button><Button variant="secondary" size="sm" disabled={!tid} onClick={() => setTariffOpen(true)}>Add tariff</Button><span className="text-[12px] text-mut">A charge picked here comes with the customer’s tariff rate. The same item twice becomes one line.</span>{merged && <Button variant="secondary" size="sm" onClick={() => setLines(mergeSameItems(lines))}>Merge same items</Button>}</div>
          <div className="space-y-1 border-t border-line p-4 text-[13.5px] sm:ml-auto sm:max-w-[340px]"><Row l="Taxable value" v={sub} />{cg > 0 && <Row l="CGST" v={cg} />}{sg > 0 && <Row l="SGST" v={sg} />}{ig > 0 && <Row l="IGST" v={ig} />}{roundOff !== 0 && <Row l="Round-off" v={roundOff} />}<Row l="Total" v={total} bold />
            {gstSummary.length > 1 && <p className="pt-1 text-[12px] text-mut">{gstSummary.map((g) => `${g.rate}% on ₹ ${inr(g.taxable)}`).join(' · ')}</p>}<p className="pt-1 text-[12px] text-mut">{inWords(total)}</p></div>
        </Card>
      )}
      {conts.length > 0 && (
        <Card className="mt-5" title="Container details (printed on the invoice)" pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-[13px]"><thead><tr className="border-b border-line text-left text-[11.5px] uppercase text-mut"><th className="px-4 py-2">Container</th><th>Size</th><th>Cargo</th><th>Scan</th><th>Examine</th><th>Weight</th><th>Gate in</th><th>Storage upto</th><th>Free days</th><th>Paid days</th><th className="text-right">Storage</th></tr></thead>
            <tbody>{conts.map((c) => <tr key={c.id || c.container_no} className="border-b border-line"><td className="px-4 py-2 font-mono">{c.container_no}</td><td>{c.size}</td><td>{c.cargo}</td><td>{c.scan_type}</td><td>{c.examine}</td><td>{c.weight}</td><td>{fmtDate(c.gate_in)}</td><td>{fmtDate(c.gate_in ? c.storage_to ?? f.delivery : null)}</td><td>{c.free_days}</td><td>{paidNow(c)}</td><td className="text-right">{inr(c.storage_charges)}</td></tr>)}</tbody></table></div>
        </Card>
      )}
      {addCust !== null && <AddZohoPartyModal table="cfs_customers" initial={addCust} onClose={() => setAddCust(null)} onDone={(id) => { setF((p) => ({ ...p, party: id })); customers.reload(); setAddCust(null) }} />}
      {addChg !== null && <AddChargeModal initial={addChg} onClose={() => setAddChg(null)} onDone={(d) => { setLines((p) => mergeSameItems([...p, ...linesFor(d)])); defs.reload(); setAddChg(null) }} />}
      {tariffOpen && tid && <AddTariffModal title={tariffNow ? `${tariffNow.customer_name} · ${tariffNow.partner_code} v${tariffNow.version}` : 'Tariff'} charges={tariffCharges(tid, { lines: tLines.rows, addons: tAdd.rows, boxes: boxesOf(), delivery: (jo?.delivery_type ?? null) as 'loaded' | 'destuff' | null, joType: jo?.jo_type, names: defName })} have={lines.map((l) => l.description)} onClose={() => setTariffOpen(false)} onAdd={(add) => { setLines((p) => mergeSameItems([...p, ...add.map((c) => ({ description: c.label, charge_code: c.code, qty: String(c.qty), rate: c.rate == null ? '' : String(c.rate), note: c.rate == null ? 'no price in the tariff: type it' : c.note ?? '', container_id: null }))])); setTariffOpen(false) }} />}
    </div>
  )
  if (!isNew) return opened(sheet)
  return (
    <>
      <div className="mb-1 text-[13px] text-mut"><Link to="/cfs/invoices" className="hover:underline">Sales invoices</Link> / New</div>
      <PageHeader title={editing ? `Edit proforma ${inv?.proforma_no || inv?.invoice_no}` : ext ? 'Storage extension' : 'New proforma'} subtitle={ext ? 'Pick the new Storage upto date. Only the days after the last billed day are charged.' : 'Charges come from the customer’s tariff. The tax invoice follows once it is paid.'} actions={<Button onClick={save} disabled={drafting || (!!jo && hasBl === false)}>Save proforma</Button>} />
      <ErrorLine msg={err} />
      {sheet}
    </>
  )
}

/** Change 9 (21 Dec): "Add tariff" in a sales invoice: the customer's tariff, charge by charge, ticked ones go onto the invoice with their rate (editable after). */
function AddTariffModal({ title, charges, have, onClose, onAdd }: { title: string; charges: ReturnType<typeof tariffCharges>; have: string[]; onClose: () => void; onAdd: (c: ReturnType<typeof tariffCharges>) => void }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(charges.map((c) => [c.key, false])))
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(charges.map((c) => [c.key, String(c.qty)])))
  const picked = charges.filter((c) => on[c.key]).map((c) => ({ ...c, qty: Number(qty[c.key]) || 1 }))
  return (
    <Modal open wide onClose={onClose} title="Add tariff" subtitle={`${title}. Tick what was done: only that goes on the invoice, with the tariff rate, which you can still change after.`}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => onAdd(picked)} disabled={!picked.length}>Add {picked.length} charge{picked.length === 1 ? '' : 's'}</Button></div>}>
      {!charges.length ? <Note>This tariff has no charges yet.</Note> : (
        <div className="overflow-x-auto"><table className="w-full text-[13.5px]"><thead><tr className="border-b border-line text-left text-[11.5px] uppercase text-mut"><th className="px-2 py-2" /><th>Charge</th><th>Qty</th><th className="text-right">Rate</th><th className="pr-2 text-right">Amount</th></tr></thead>
          <tbody>{charges.map((c) => (
            <tr key={c.key} className="border-b border-line"><td className="px-2 py-2"><input type="checkbox" className="accent-[var(--acc)]" checked={!!on[c.key]} onChange={(e) => setOn({ ...on, [c.key]: e.target.checked })} /></td>
              <td>{c.label}{have.includes(c.label) && <span className="ml-2 text-[12px] text-mut">already on the invoice</span>}</td>
              <td><div className="w-[80px]"><Input value={qty[c.key]} onChange={(e) => setQty({ ...qty, [c.key]: e.target.value })} /></div></td>
              <td className="text-right">{c.rate == null ? <span className="text-wa">no price</span> : inr(c.rate)}</td><td className="pr-2 text-right">{c.rate == null ? '' : inr(c.rate * (Number(qty[c.key]) || 1))}</td></tr>
          ))}</tbody></table></div>
      )}
    </Modal>
  )
}

/** Proforma to tax invoice (RKS way): the number is the next one of the series and can be changed before it is given; after that the invoice is frozen. */
function IssueModal({ inv, first, used, missing, onClose, onDone }: { inv: InvFull & { proforma_no?: string | null }; first: string | undefined; used: string[]; missing: string[]; onClose: () => void; onDone: (no: string) => void }) {
  const had = inv.invoice_no !== inv.proforma_no ? inv.invoice_no : ''
  const [date, setDate] = useState(todayIso()); const [typed, setTyped] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const no = typed ?? (had || nextNumber(first, used, date))
  const taken = used.some((u) => u.trim().toLowerCase() === no.trim().toLowerCase())
  const long = no.trim().length > 16; const back = daysBetween(date, todayIso()) ?? 0
  const go = async () => {
    if (stopAtBadDate()) return
    if (!date) { setErr('Give the tax invoice date.'); return }
    if (date > todayIso()) { setErr('The tax invoice date cannot be in the future.'); return }
    if (date < inv.invoice_date) { setErr(`The tax invoice date cannot be before the proforma date (${fmtDate(inv.invoice_date)}).`); return }
    if (long) { setErr(`GST allows at most 16 characters in a tax invoice number. This one has ${no.trim().length}.`); return }
    if (!no.trim()) { setErr('Type the tax invoice number.'); return }
    if (taken) { setErr(`Invoice number ${no} is already used.`); return }
    setBusy(true); const { error } = await supabase.rpc('cfs_issue_invoice', { p_id: inv.id, p_no: no.trim(), p_date: date }); setBusy(false)
    if (error) setErr(error.message); else onDone(no.trim())
  }
  return (
    <Modal open onClose={onClose} title="Issue tax invoice" subtitle={`${inv.customer_name} · ₹ ${inr(inv.total)}. After this nothing on it can change; a correction is a credit or debit note.`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void go()}>{busy ? 'Issuing…' : 'Issue tax invoice'}</Button></div>}>
      <ErrorLine msg={err} />
      {missing.length > 0 && <Note tone="red">The invoice will print without {missing.join(', ')}. An Admin types them in Settings, Company.</Note>}
      <div className="grid gap-4 sm:grid-cols-2"><Lab label="Tax invoice number"><Input value={no} onChange={(e) => setTyped(e.target.value)} /></Lab><Lab label="Tax invoice date"><Input type="date" min={inv.invoice_date} max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></Lab></div>
      {long && <Note tone="red">GST allows at most 16 characters in a tax invoice number. This one has {no.trim().length}.</Note>}
      {back > 31 && <Note tone="amber">This date is {back} days back. The GST return of that month may be filed already.</Note>}
    </Modal>
  )
}
