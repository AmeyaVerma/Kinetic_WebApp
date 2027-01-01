import { useSeesProfit } from '../../lib/cfs/profitView'
import { useFlip, useFull, useStack } from '../../components/ui/useTouches'
import { stopAtBadDate } from '../../lib/badDate'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Paperclip, Mail } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { MoreMenu } from '../../components/rks-booking/BookingHeader'
import { LifecycleVesselLine } from '../../components/ff/LifecycleVesselLine'
import { lifecycle, summary } from '../../lib/cfs/lifecycle'
import { useJoExtras, missingColumn } from './jo/data'
import { OtherBillingCard } from '../../components/cfs/FxOtherBilling'
import { otherTotal, useOtherBilling } from '../../lib/cfs/otherBilling'
import { LifecycleTab } from './jo/LifecycleTab'
import { OverviewTab, InvoicingTab, CommentsTab, HistoryTab, type Ev } from './jo/Tabs'
import { isoCheck, pasteContainers, MAX_BOX_KG } from './jo/containers'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { playMoment } from '../../lib/moments'
import { FreeDaysBar } from '../../components/ui/Moments'
import { useCfsTenant, useConfig, usePartners, useRows, stageOf, stageTone, validContainer, cleanContainer, fmtDate, fmtDT, istDay, freeDays, daysBetween, todayIso, type Container, type JobOrder, type Partner } from '../../lib/cfs/core'
import { buildMail, mailKindOf, REQUIRED_FILES, FILE_KINDS, isBlFile, isEdiFile, type MailKind } from '../../lib/cfs/mail'
import { AddLookupModal, AddNameModal, AddPartyModal, AddVesselVoyageModal, AddZohoPartyModal, MasterPick, Pick, TerminalPick, usePartyOpts, vvLabel, type Voyage } from '../../components/cfs/Pickers'
import { Area, Card, Chip, ErrorLine, Input, Lab, Note, Select, useCan } from '../../components/cfs/ui'
import { DocFields, JoCustoms, useDocTick, type DocFlag } from '../../components/cfs/JoPapers'
import { FxPdfButtons, fedrexPdf, useFedrexCompany } from '../../components/cfs/FxPdf'
import { fedrexJobOrderDoc, type FxJob } from '../../lib/cfs/fedrexDoc'
import { blSlot, doubt, mergeBoxes, ownBl, pickBl, sameName, sameVoyage, type JoRead, type OnJob } from '../../lib/cfs/joRead'
import { readPaper, ReadPaperModal } from './jo/ReadPaper'
import { BackLink } from '../../components/ui/BackLink'
import { fileProblem, mergeSave, numProblem, toNum } from '../../lib/cfs/checks'
import { useLeaveGuard } from '../../lib/cfs/leaveGuard'

interface CRow { id?: string; container_no: string; size: string; cargo: string; seal_no: string; weight: string; packages: string; delivery_type: string; err?: string }
const emptyRow = (): CRow => ({ container_no: '', size: '20GP', cargo: 'General', seal_no: '', weight: '', packages: '', delivery_type: '' })
/** boxes and files the last save refused, by job order: kept until the next save */
let carry: { id: string; rows: CRow[]; why: string[] } | null = null
const blank = { partner_code: '', customer_id: '', customer_name: '', hbl_no: '', hbl_date: '', mbl_no: '', mbl_date: '', etb: '', bl_no: '', bl_date: '', edi_ref: '', jo_type: 'DPD', line: '', vessel: '', voyage: '', port_of_loading: '', port_of_discharge: '', igm_no: '', igm_date: '', item_no: '', eta: '', cha: '', consignee: '', shipper: '', cha_id: '', consignee_id: '', shipper_id: '', line_id: '', vessel_id: '', voyage_id: '', cargo_desc: '', packages: '', weight: '', delivery: 'full', delivery_type: '', edi_count: '', non_dpd_papers: '' }
type Form = typeof blank
const num = toNum
const BOX: [keyof CRow, string][] = [['container_no', 'number'], ['size', 'size'], ['cargo', 'cargo'], ['seal_no', 'seal'], ['weight', 'weight'], ['packages', 'packages'], ['delivery_type', 'delivery']]
const NAMES: Partial<Record<keyof Form, string>> = { partner_code: 'CFS', customer_name: 'Customer', hbl_no: 'HBL', hbl_date: 'HBL date', mbl_no: 'MBL', mbl_date: 'MBL date', line: 'Shipping line', voyage_id: 'Vessel and voyage', eta: 'ETA', etb: 'ETB', igm_no: 'IGM', igm_date: 'IGM date', port_of_discharge: 'Terminal', item_no: 'Item number', port_of_loading: 'Port of loading', cha: 'CHA', consignee: 'Consignee', shipper: 'Shipper', cargo_desc: 'Cargo', packages: 'Packages', weight: 'Weight', delivery: 'Delivery', delivery_type: 'Delivery type', edi_count: 'Containers in the EDI', non_dpd_papers: 'Non-DPD papers' }
const formOf = (row: unknown) => Object.fromEntries(Object.keys(blank).map((k) => [k, String((row as Record<string, unknown>)[k] ?? '')])) as Form
const rowOf = (x: Container): CRow => ({ id: x.id, container_no: x.container_no, size: x.size ?? '', cargo: x.cargo ?? 'General', seal_no: x.seal_no ?? '', weight: x.weight == null ? '' : String(x.weight), packages: x.packages == null ? '' : String(x.packages), delivery_type: x.delivery_type ?? '' })
const sameBox = (a: CRow, b: CRow) => BOX.every(([k]) => (a[k] ?? '') === (b[k] ?? ''))
const words = (v: unknown) => { const s = String(v ?? '').trim(); return !s ? 'blank' : /^\d{4}-\d\d-\d\d$/.test(s) ? fmtDate(s) : s }
function missingOf(f: Form, rows: CRow[]): string[] {
  const m: string[] = []
  if (!f.partner_code) m.push('CFS')
  if (!f.customer_name) m.push('customer')
  if (!f.hbl_no.trim() && !f.mbl_no.trim()) m.push('HBL or MBL number')
  if (!f.eta) m.push('ETA')
  if (!f.line) m.push('shipping line')
  if (!f.voyage_id) m.push('vessel and voyage')
  if (!rows.some((r) => r.container_no.trim())) m.push('at least one container')
  return m
}

const filledIn = (f: Form, rows: CRow[]) => (Object.keys(blank) as (keyof Form)[]).some((k) => f[k] !== blank[k]) || rows.some((r) => !!r.container_no.trim())
interface Mail { id: string; kind: string; to_list: string[]; subject: string; status: string; error: string | null; resend: boolean; by_name: string | null; at: string; files: { name: string }[]; attempts: number }
interface JFile { id: string; kind: string; file_name: string; storage_path: string; at: string }

/** One job order: new or open. CFS first, segregation on the same screen, containers, EDI check, attachments, Send to CFS next to Save, history. Saving never loses what was typed. */
export function CfsJobOrderPage() {
  const { id } = useParams()
  const isNew = !id || id === 'new'
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  // RKS model: the open tab lives in ?tab=, so a reload or a shared link opens the same tab
  const tab = isNew ? 'details' : (sp.get('tab') ?? 'overview')
  const go = (t: string) => { const n = new URLSearchParams(sp); n.set('tab', t); setSp(n, { replace: true }) }
  const tenant = useCfsTenant()
  const can = useCan(); const tickDoc = useDocTick()
  const me = useAuthStore((s) => s.profile?.name ?? null)
  const isAdmin = useCurrentUser()?.role === 'admin'
  const partners = usePartners()
  const cfg = useConfig()
  const customers = useRows<{ id: string; name: string; gstin: string | null }>('cfs_customers', { select: 'id, name, gstin', order: 'name', asc: true, limit: 2000 })
  const lookups = useRows<{ kind: string; name: string }>('cfs_lookups', { order: 'sort', asc: true })
  const [jo, setJo] = useState<JobOrder | null>(null)
  const [source, setSource] = useState<'BL' | 'EDI'>(sp.get('source') === 'EDI' ? 'EDI' : 'BL')
  const [f, setF] = useState<Form>(blank)
  const [rows, setRows] = useState<CRow[]>([emptyRow()])
  const [cs, setCs] = useState<Container[]>([])
  const [evs, setEvs] = useState<Ev[]>([])
  const [mails, setMails] = useState<Mail[]>([])
  const [files, setFiles] = useState<JFile[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string[]>([])
  const [loaded, setLoaded] = useState(isNew)
  const [typeOpen, setTypeOpen] = useState(false)
  const [mailOpen, setMailOpen] = useState(false)
  const fx = useFedrexCompany()
  // a BL or EDI file given before the first save: read at once, attached when the job order is saved
  const [waiting, setWaiting] = useState<{ file: File; kind: string }[]>([])
  // files read and not yet on the job order, oldest first; the first one waits in the window only when it may be the wrong file
  const [queue, setQueue] = useState<JoRead[]>([]); const [asking, setAsking] = useState<JoRead | null>(null); const [reading, setReading] = useState('')
  const [autoSave, setAutoSave] = useState<string[] | null>(null)
  const [adding, setAdding] = useState<null | 'cha' | 'shipper' | 'consignee' | 'line' | 'voyage' | 'customer'>(null)
  // 20 Dec: what was typed in the picker, so the add form opens with it filled in; the container row the size or cargo is being added for
  const [addText, setAddText] = useState('')
  const [addLk, setAddLk] = useState<null | { kind: 'size' | 'cargo'; row: number; text: string }>(null)
  const startAdd = (k: NonNullable<typeof adding>) => (t: string) => { setAddText(t); setAdding(k) }
  const cha = usePartyOpts('cha'); const shipper = usePartyOpts('shipper'); const consignee = usePartyOpts('consignee')
  const lines = useRows<{ id: string; name: string; active: boolean }>('cfs_lines', { order: 'name', asc: true, limit: 2000 })
  const vessels = useRows<{ id: string; name: string; active: boolean }>('cfs_vessels', { order: 'name', asc: true, limit: 3000 })
  const voyages = useRows<Voyage>('cfs_voyages', { limit: 5000 })
  const ex = useJoExtras(isNew ? undefined : id)
  // what the page held when it was opened or last saved: what differs from it is typed and not saved yet
  const opened = useRef<{ id: string; f: Form; rows: CRow[] } | null>(null); const now = useRef({ f, rows }); now.current = { f, rows }
  const saving = useRef(false)
  const vName = useMemo(() => new Map(vessels.rows.map((v) => [v.id, v.name])), [vessels.rows])
  const voyOpts = useMemo(() => voyages.rows.map((v) => ({ id: v.id, name: vvLabel(vName.get(v.vessel_id) ?? '', v.voyage), sub: [v.eta && `ETA ${fmtDate(v.eta)}`, v.igm_no && `IGM ${v.igm_no}`].filter(Boolean).join(' · ') || undefined })).sort((a, b) => a.name.localeCompare(b.name)), [voyages.rows, vName])

  const load = useCallback(async () => {
    if (isNew || !tenant) return
    const [j, c, e, m, fl] = await Promise.all([
      supabase.from('cfs_job_orders').select('*').eq('id', id).maybeSingle(),
      supabase.from('cfs_containers').select('*').eq('job_order_id', id).order('created_at'),
      supabase.from('cfs_jo_events').select('*').eq('job_order_id', id).order('at', { ascending: false }),
      supabase.from('cfs_mail_log').select('*').eq('job_order_id', id).order('at', { ascending: false }),
      supabase.from('cfs_jo_files').select('*').eq('job_order_id', id).order('at', { ascending: false }),
    ])
    const row = j.data as JobOrder | null
    if (!row) { setErr('Job order not found, or you may not open it.'); setLoaded(true); return }
    setJo(row); setSource(row.source)
    // loaded again (a comment, a hold, a file): what was typed meanwhile stays on top of it
    const was = opened.current?.id === id ? opened.current : null; const mine = now.current; const fresh = formOf(row)
    setF({ ...fresh, ...(was ? Object.fromEntries((Object.keys(blank) as (keyof Form)[]).filter((k) => mine.f[k] !== was.f[k]).map((k) => [k, mine.f[k]])) : {}) })
    const list = (c.data as Container[]) ?? []
    setCs(list)
    // boxes the last save could not take stay on the screen with the reason, also when the page moved from New to the saved job order
    const left = carry?.id === id ? carry : null
    const saved = list.map(rowOf)
    const typed = was ? mine.rows.filter((r) => (r.id ? was.rows.some((x) => x.id === r.id && !sameBox(x, r)) : r.container_no.trim())) : left?.rows ?? []
    const all = [...saved.map((x) => typed.find((k) => k.id === x.id) ?? x), ...typed.filter((k) => !k.id)]
    opened.current = { id: row.id, f: fresh, rows: saved }
    setRows(all.length ? all : [emptyRow()])
    if (left) setMsg(left.why)
    setEvs((e.data as Ev[]) ?? []); setMails((m.data as Mail[]) ?? []); setFiles((fl.data as JFile[]) ?? [])
    setLoaded(true)
  }, [id, isNew, tenant])
  useEffect(() => { void load() }, [load])

  const set = (k: keyof Form, v: string) => setF((p) => ({ ...p, [k]: v }))
  const partner = partners.rows.find((p) => p.code === f.partner_code)
  const opts = (k: string) => lookups.rows.filter((l) => l.kind === k).map((l) => l.name)
  const locked = !!jo && (!can('cfs.jo.use') || jo.closed)
  const afterIn = cs.some((c) => c.cfs_in_date)

  const missing = useMemo(() => {
    return missingOf(f, rows)
  }, [f, rows])
  const dirty = loaded && !locked && (isNew ? waiting.length > 0 || filledIn(f, rows) : !!opened.current && (waiting.length > 0 || (Object.keys(blank) as (keyof Form)[]).some((k) => f[k] !== opened.current!.f[k]) || rows.some((r) => (r.id ? opened.current!.rows.some((x) => x.id === r.id && !sameBox(x, r)) : !!r.container_no.trim()))))
  useLeaveGuard(dirty)

  const filled = rows.filter((r) => r.container_no.trim())
  const warns = useMemo(() => {
    const w: string[] = []
    const n = filled.length
    if (f.edi_count && Number(f.edi_count) !== n) w.push(`EDI says ${f.edi_count} container(s) but the job order lists ${n}.`)
    const seen = new Set<string>()
    filled.forEach((r) => { const c = cleanContainer(r.container_no); if (seen.has(c)) w.push(`Container ${c} is listed twice.`); seen.add(c) })
    if (f.packages && filled.length && filled.every((r) => r.packages) && filled.reduce((s, r) => s + Number(r.packages || 0), 0) !== Number(f.packages)) w.push('Package total of the containers differs from the BL packages.')
    if (f.weight && filled.length && filled.every((r) => r.weight) && Math.abs(filled.reduce((s, r) => s + Number(r.weight || 0), 0) - Number(f.weight)) > 1) w.push('Weight total of the containers differs from the BL weight.')
    return w
  }, [f.edi_count, f.packages, f.weight, filled])

  // one save at a time: a second click while the first is on its way would make a second job order
  const save = async (keep: string[] = []) => {
    if (saving.current) return
    saving.current = true
    try { await saveNow(keep) } finally { saving.current = false }
  }
  const sure = async (text: string, okLabel: string) => (await askText(text, { confirmOnly: true, okLabel })) !== null
  const saveNow = async (keep: string[]) => {
    if (stopAtBadDate(document)) return
    setErr(null); setMsg(keep)
    if (!tenant) return
    const badNum = numProblem('Packages (BL)', f.packages, true) ?? numProblem('Gross weight (BL)', f.weight) ?? numProblem('Containers in the EDI file', f.edi_count, true)
    if (badNum) { setErr(`${badNum}. Nothing was saved.`); return }
    // somebody else, or another tab, may have saved this job order since it was opened: only what was changed here goes on top of it
    let g = f; let cur = jo; let list = rows; let boxesNow: CRow[] = []
    if (jo) {
      const [a, b] = await Promise.all([supabase.from('cfs_job_orders').select('*').eq('id', jo.id).maybeSingle(), supabase.from('cfs_containers').select('*').eq('job_order_id', jo.id).order('created_at')])
      if (a.error || b.error || !a.data) { setErr(a.error?.message ?? b.error?.message ?? 'This job order can no longer be opened. Nothing was saved.'); return }
      cur = a.data as JobOrder; boxesNow = (b.data as Container[]).map(rowOf)
      const was = opened.current ?? { f, rows }; const nowF = formOf(cur)
      const m = mergeSave(was.f, f, nowF); g = { ...nowF, ...m.patch } as Form
      const clash = m.clash.filter((k) => NAMES[k as keyof Form]).map((k) => `${NAMES[k as keyof Form]}: ${words(k === 'voyage_id' ? vvLabel(nowF.vessel, nowF.voyage) : nowF[k as keyof Form])} (you typed ${words(k === 'voyage_id' ? vvLabel(f.vessel, f.voyage) : f[k as keyof Form])})`)
      list = rows.map((r) => {
        const o = was.rows.find((x) => x.id === r.id); const n = boxesNow.find((x) => x.id === r.id); if (!r.id || !o || !n) return r
        const pick = (x: CRow) => Object.fromEntries(BOX.map(([k]) => [k, x[k]])); const mb = mergeSave(pick(o), pick(r), pick(n))
        clash.push(...mb.clash.map((k) => `${n.container_no} ${BOX.find(([x]) => x === k)![1]}: ${words(n[k as keyof CRow])} (you typed ${words(r[k as keyof CRow])})`))
        return { ...n, ...mb.patch, err: r.err } as CRow
      }).filter((r) => !r.id || boxesNow.some((n) => n.id === r.id))
      if (clash.length && !(await sure(`Somebody saved this job order after you opened it. It now says ${clash.join('; ')}. Save yours over it?`, 'Save mine'))) { setErr('Not saved. What you typed is still here; open the job order again to see the other version.'); return }
    }
    if (!g.partner_code) { setErr('Choose the CFS first (MSWC or DRT).'); return }
    // an invalid container stays on the screen with its message; everything else is saved
    const seen = new Set<string>()
    const checked = list.map((r) => {
      const no = cleanContainer(r.container_no); if (!no) return { ...r, err: undefined }
      const err = !validContainer(no) ? 'Must be 4 letters and 7 digits' : seen.has(no) ? 'Twice in this list' : numProblem('Weight', r.weight) ?? numProblem('Packages', r.packages, true) ?? undefined
      seen.add(no); return { ...r, err }
    })
    const gone = checked.find((r) => r.id && !r.container_no.trim())
    if (gone) { setErr(`The number of container ${boxesNow.find((x) => x.id === gone.id)?.container_no ?? ''} is empty. Type it, or use Remove to take the box off.`); return }
    setRows(checked)
    const digit = checked.filter((r) => !r.err && isoCheck(r.container_no) && boxesNow.find((x) => x.id === r.id)?.container_no !== cleanContainer(r.container_no))
    if (digit.length && !(await sure(`The check digit does not match: ${digit.map((r) => `${cleanContainer(r.container_no)} (${isoCheck(r.container_no)!.replace(/\. Please.*/, '').toLowerCase()})`).join(', ')}. Mostly one digit was typed wrong. Save anyway?`, 'Number is right'))) { setErr('Not saved. Correct the container number first.'); return }
    if (!(await askFirst(g, cur))) return
    const missing = missingOf(g, checked)
    const status = missing.length === 0 && checked.every((r) => !r.err) ? 'ready' : 'draft'
    const type = isNew ? (source === 'EDI' ? 'Enbloc' : f.jo_type === 'Non-DPD' ? 'Non-DPD' : 'DPD') : undefined
    const cust = customers.rows.find((c) => c.name === g.customer_name)
    let tariff_id: string | null = cur && cur.customer_name === (g.customer_name || null) && cur.partner_code === g.partner_code ? cur.tariff_id : null // another customer: never the tariff of the one before
    if (g.customer_name && g.partner_code) {
      // the customer's own tariff for this CFS (change 7); a name match only for customers not in the master
      const t = cust ? await supabase.from('cfs_tariffs').select('id').eq('tenant_id', tenant).eq('partner_code', g.partner_code).eq('customer_id', cust.id).eq('status', 'active').order('version', { ascending: false }).limit(1)
        : await supabase.from('cfs_tariffs').select('id').eq('tenant_id', tenant).eq('partner_code', g.partner_code).ilike('customer_name', g.customer_name.trim().replace(/[%_\\]/g, '\\$&')).eq('status', 'active').order('version', { ascending: false }).limit(1)
      if (t.data?.[0]) tariff_id = t.data[0].id as string
    }
    let change_reason: string | null | undefined
    if (afterIn && cur && (cur.bl_no !== (g.hbl_no.trim() || g.mbl_no.trim() || null) || cur.consignee !== (g.consignee || null) || cur.customer_name !== (g.customer_name || null))) {
      change_reason = await askText('Reason for changing the BL number, consignee or customer after CFS IN')
      if (!change_reason) { setErr('A reason is needed for that change after CFS IN.'); return }
    }
    const payload = {
      tenant_id: tenant, partner_code: g.partner_code, customer_id: cust?.id ?? null, customer_name: g.customer_name || null, hbl_no: g.hbl_no.trim() || null, hbl_date: g.hbl_date || null, mbl_no: g.mbl_no.trim() || null, mbl_date: g.mbl_date || null, etb: g.etb || null,
      line: g.line || null, vessel: g.vessel || null, voyage: g.voyage || null, port_of_loading: g.port_of_loading || null, port_of_discharge: g.port_of_discharge || null, igm_no: g.igm_no || null, item_no: g.item_no || null,
      eta: g.eta || null, cha: g.cha || null, consignee: g.consignee || null, shipper: g.shipper || null, igm_date: g.igm_date || null, cha_id: g.cha_id || null, consignee_id: g.consignee_id || null, shipper_id: g.shipper_id || null, line_id: g.line_id || null, vessel_id: g.vessel_id || null, voyage_id: g.voyage_id || null, cargo_desc: g.cargo_desc || null, packages: num(g.packages), weight: num(g.weight),
      delivery: g.delivery, delivery_type: g.delivery_type || null, edi_count: num(g.edi_count), non_dpd_papers: g.non_dpd_papers || null, tariff_id, status, ...(type ? { source, jo_type: type } : {}),
      ...(change_reason ? { change_reason } : {}),
    }
    let joId = jo?.id
    if (isNew) {
      const { data, error } = await supabase.from('cfs_job_orders').insert(payload).select('id, jo_no').single()
      if (error) { setErr(error.message); return }
      joId = data.id as string
      await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: joId, kind: 'created', detail: `${source} job order ${data.jo_no} for ${g.partner_code}`, by_name: me })
    } else {
      const { error } = await supabase.from('cfs_job_orders').update(payload).eq('id', joId!)
      if (error) { setErr(error.message); return }
      await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: joId, kind: 'saved', detail: status === 'ready' ? 'Saved as Ready' : `Saved as draft (missing: ${missing.join(', ') || 'a container number fix'})`, by_name: me })
    }
    const problems: string[] = []; const left = checked.filter((x) => x.container_no.trim() && x.err)
    if (left.length) problems.push(...left.map((x) => `${x.container_no}: ${x.err}. Not saved.`))
    const good = checked.filter((x) => x.container_no.trim() && !x.err)
    const boxOf = (r: CRow) => ({ tenant_id: tenant, job_order_id: joId, container_no: cleanContainer(r.container_no), size: r.size || null, ctype: r.size.replace(/^\d+/, '') || null, cargo: r.cargo || 'General', seal_no: r.seal_no || null, weight: num(r.weight), packages: num(r.packages), delivery_type: r.delivery_type || null })
    // new boxes go together in one call; only if the database refuses one are they sent one by one, to name the box and keep the others
    const fresh = good.filter((x) => !x.id); const together = fresh.length > 1 && !(await supabase.from('cfs_containers').insert(fresh.map(boxOf))).error
    for (const r of good) {
      if (r.id ? sameBox(r, boxesNow.find((x) => x.id === r.id)!) : together) continue
      const c = boxOf(r)
      const res = r.id ? await supabase.from('cfs_containers').update(c).eq('id', r.id) : await supabase.from('cfs_containers').insert(c)
      if (res.error) { problems.push(`${c.container_no}: ${res.error.message} Not saved.`); left.push({ ...r, err: res.error.message }) }
    }
    if (left.length && status === 'ready') await supabase.from('cfs_job_orders').update({ status: 'draft' }).eq('id', joId!)
    const lost: string[] = []
    for (const w of waiting) { const bad = await attach(w.file, w.kind, joId!); if (bad) lost.push(bad) }
    if (lost.length) problems.push(...lost, `Upload ${lost.length === 1 ? 'it' : 'them'} again under Documents.`)
    carry = problems.length ? { id: joId!, rows: left, why: [...problems, ...keep] } : null
    setWaiting([]); opened.current = null // the next load shows what is saved, with the refused boxes on top
    toast(lost.length && !left.length ? `Saved, but ${lost.length} file${lost.length > 1 ? 's were' : ' was'} not attached: see the message` : left.length ? `Saved, but ${left.length} container${left.length > 1 ? 's were' : ' was'} not: see the message` : status === 'ready' ? 'Saved: Ready' : 'Saved as a draft: nothing typed is lost')
    if (isNew) nav(`/cfs/job-orders/${joId}${left.length ? '?tab=containers' : ''}`, { replace: true }); else await load()
  }

  /** what else a save would touch is asked first: the same BL twice, and a voyage that other job orders are on. False = do not save. */
  const askFirst = async (g: Form, cur: JobOrder | null): Promise<boolean> => {
    const was = cur ? formOf(cur) : blank; const none = '00000000-0000-0000-0000-000000000000'; const mine = cur?.id ?? none
    const hbl = g.hbl_no.trim(); const no = hbl || g.mbl_no.trim(); const col = hbl ? 'hbl_no' : 'mbl_no'
    if (no && no.toLowerCase() !== was[col].trim().toLowerCase()) {
      let q = supabase.from('cfs_job_orders').select('jo_no, customer_name').ilike(col, no.replace(/[%_\\]/g, '\\$&')).is('cancelled_at', null).neq('id', mine); if (!hbl) q = q.is('hbl_no', null)
      const { data } = await q.limit(5); const on = (data as { jo_no: string; customer_name: string | null }[] | null) ?? []
      if (on.length && !(await sure(`${hbl ? 'HBL' : 'MBL'} ${no} is already on ${on.map((j) => [j.jo_no, j.customer_name].filter(Boolean).join(', ')).join(' and ')}. Save this one too?`, 'Save it too'))) { setErr(`Not saved: ${no} already has a job order.`); return false }
    }
    if (!g.voyage_id) return true
    const V = [['eta', 'ETA'], ['etb', 'ETB'], ['igm_no', 'IGM'], ['igm_date', 'IGM date'], ['port_of_discharge', 'terminal']] as const
    const mineNew = V.filter(([k]) => g[k].trim() && (g.voyage_id !== was.voyage_id || g[k] !== was[k])); if (!mineNew.length) return true
    const [v, o] = await Promise.all([supabase.from('cfs_voyages').select('eta, etb, igm_no, igm_date, terminal').eq('id', g.voyage_id).maybeSingle(), supabase.from('cfs_job_orders').select('jo_no, customer_name').eq('voyage_id', g.voyage_id).eq('closed', false).is('cancelled_at', null).neq('id', mine).order('jo_no').limit(200)])
    const m = v.data as Record<string, string | null> | null; const others = (o.data as { jo_no: string; customer_name: string | null }[] | null) ?? []; if (!m || !others.length) return true
    const diff = mineNew.map(([k, l]) => ({ l, from: m[k === 'port_of_discharge' ? 'terminal' : k] ?? '', to: g[k].trim() })).filter((x) => x.from.trim() !== x.to && !(x.l === 'terminal' && /^(nhava ?sheva|jnpt|innsa1?)$/i.test(x.to)))
    if (!diff.length) return true
    const ok = await sure(`This changes ${vvLabel(g.vessel, g.voyage)} itself: ${diff.map((x) => `${x.l} ${words(x.from)} to ${words(x.to)}`).join(', ')}. ${others.length} other job order${others.length === 1 ? ' is' : 's are'} on it and will follow: ${others.slice(0, 8).map((j) => [j.jo_no, j.customer_name].filter(Boolean).join(', ')).join('; ')}${others.length > 8 ? ` and ${others.length - 8} more` : ''}. A job order whose boxes have reached the port keeps its ETA and ETB.`, `Change for all ${others.length + 1}`)
    if (!ok) setErr('Not saved. If only this job order is on another ship or voyage, pick that voyage instead.')
    return ok
  }
  const dropBox = async (r: CRow) => {
    const why = await askText(`Take ${r.container_no} off this job order?`, { label: 'Reason (kept in the history)', okLabel: 'Take it off' }); if (!why) return
    const { error } = await supabase.rpc('cfs_box_remove', { p_box: r.id, p_reason: why })
    if (error) { setErr(error.message); return }
    setErr(null); toast(`${r.container_no} taken off`); void load()
  }

  const setHold = async () => {
    if (!jo) return
    const reason = jo.hold ? 'released' : await askText('Reason for holding this job order')
    if (reason === null || reason === undefined) return
    const { error } = await supabase.from('cfs_job_orders').update({ hold: !jo.hold, hold_reason: jo.hold ? null : reason }).eq('id', jo.id)
    if (error) { setErr(error.message); return }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: jo.hold ? 'release' : 'hold', reason: jo.hold ? null : reason, by_name: me })
    void load()
  }

  const allOut = cs.length > 0 && cs.every((c) => c.cfs_out_date)
  const closeJob = async () => {
    if (!jo || !window.confirm('Close this job order? After this nobody can edit it. Only an Admin can reopen it, with a reason.')) return
    const { error } = await supabase.from('cfs_job_orders').update({ closed: true }).eq('id', jo.id)
    if (error) setErr(error.message); else { toast('Job closed'); void load() }
  }
  const reopenJob = async () => {
    if (!jo) return
    const why = await askText('Reason for reopening this closed job order (logged)')
    if (!why) return
    const { error } = await supabase.from('cfs_job_orders').update({ closed: false, reopen_reason: why }).eq('id', jo.id)
    if (error) setErr(error.message); else { toast('Job reopened and logged'); void load() }
  }

  /** null = attached, otherwise what went wrong */
  const attach = async (file: File, kind: string, joId: string): Promise<string | null> => {
    const path = `${tenant}/${joId}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`
    const up = await supabase.storage.from('cfs-files').upload(path, file)
    if (up.error) return `${file.name} was not attached: ${up.error.message}`
    const { error } = await supabase.from('cfs_jo_files').insert({ tenant_id: tenant, job_order_id: joId, kind, file_name: file.name, storage_path: path, size_bytes: file.size })
    return error ? `${file.name} was not attached: ${error.message}` : null
  }
  // a paper from the checklist: attached, then ticked as received, the same tick as on CFS OUT (which the gate asks for)
  const uploadDoc = async (file: File, kind: string, flag: DocFlag | null, label: string) => {
    if (!jo || !(await upload(file, kind)) || !flag || jo[flag]) return
    const { error } = await supabase.from('cfs_job_orders').update({ [flag]: true }).eq('id', jo.id)
    if (error) { setErr(`The file is attached, but ${label} could not be ticked as received: ${error.message}`); return }
    setJo((p) => (p ? { ...p, [flag]: true } : p))
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'docs', detail: `${label} received (file uploaded)`, by_name: me })
  }
  const upload = async (file: File, kind: string): Promise<boolean> => {
    if (!tenant) return false
    setErr(null); const no = fileProblem(file); if (no) { setErr(no); return false }
    if (!jo) setWaiting((p) => [...p, { file, kind }])
    else {
      const bad = await attach(file, kind, jo.id); if (bad) { setErr(bad); return false }
      if (carry && !carry.rows.length) { carry = null; setMsg([]) }
      toast('File attached')
      const { data } = await supabase.from('cfs_jo_files').select('*').eq('job_order_id', jo.id).order('at', { ascending: false }); setFiles((data as JFile[]) ?? [])
    }
    if ((kind === 'BL' || kind === 'EDI') && !locked) await readFile(file, kind)
    return true
  }
  const readFile = async (file: File, kind: 'BL' | 'EDI') => {
    setReading(`Reading ${file.name}…`)
    try { const got = await readPaper(file, kind, setReading); setQueue((p) => [...p, got]) } catch (e) { setErr(`${file.name} could not be read${e instanceof Error && e.message ? `: ${e.message}` : ''}. Type the details instead.`) } finally { setReading('') }
  }
  const readStored = async (x: JFile) => {
    const { data, error } = await supabase.storage.from('cfs-files').download(x.storage_path)
    if (error || !data) { setErr(error?.message ?? 'The file could not be opened.'); return }
    await readFile(new File([data], x.file_name, { type: data.type }), x.kind === 'EDI' ? 'EDI' : 'BL')
  }
  const job: OnJob = { mine: f.partner_code, hbl: f.hbl_no, mbl: f.mbl_no, boxes: filled.map((r) => cleanContainer(r.container_no)), cfs: partners.rows.filter((p) => p.active) }
  // 27 Dec: what was read goes on the job order at once. One file at a time, so a BL and an EDI given together both see what the other brought
  const next = queue[0]; const ready = loaded && !partners.loading && !lookups.loading
  useEffect(() => {
    if (!next || asking || autoSave || !ready) return
    const own = next.bls ? ownBl(next.bls, job) : null; const one = next.bls ? (own ? pickBl(next, own) : null) : next
    setQueue((p) => p.slice(1))
    if (!one || doubt(one, job)) setAsking(one ?? next); else putRead(one, blSlot(one, job))
  }, [next, asking, autoSave, ready]) // eslint-disable-line react-hooks/exhaustive-deps
  // the save runs on the next drawing, when the form holds what was just read
  useEffect(() => { if (autoSave) { void save(autoSave).finally(() => setAutoSave(null)) } }, [autoSave]) // eslint-disable-line react-hooks/exhaustive-deps
  // only empty boxes are filled: what a person typed is never replaced
  const putRead = (r: JoRead, blIs: 'hbl' | 'mbl') => {
    const voy = voyages.rows.find((v) => sameVoyage(r.vessel, r.voyage, { vessel: vName.get(v.vessel_id) ?? '', voyage: v.voyage }))
    const con = sameName(r.consignee, consignee.opts); const shp = sameName(r.shipper, shipper.opts)
    setF((p) => ({ ...p, [`${blIs}_no`]: p[`${blIs}_no`] || (r.bl ?? ''), [`${blIs}_date`]: p[`${blIs}_date`] || (r.bl_date ?? ''),
      port_of_loading: p.port_of_loading || (r.pol ?? ''), cargo_desc: p.cargo_desc || (r.cargo ?? ''), packages: p.packages || String(r.packages ?? ''), weight: p.weight || String(r.weight ?? ''), igm_no: p.igm_no || (r.igm_no ?? ''), igm_date: p.igm_date || (r.igm_date ?? ''), item_no: p.item_no || (r.item_no ?? ''),
      ...(!p.partner_code && r.cfs_code ? { partner_code: partners.rows.find((x) => x.active && (x.edi_code ?? '').trim().toUpperCase() === r.cfs_code!.toUpperCase())?.code ?? '' } : {}),
      ...(con && !p.consignee ? { consignee: con.name, consignee_id: con.id } : {}), ...(shp && !p.shipper ? { shipper: shp.name, shipper_id: shp.id } : {}),
      ...(voy && !p.voyage_id ? { voyage_id: voy.id, voyage: voy.voyage, vessel_id: voy.vessel_id, vessel: vName.get(voy.vessel_id) ?? '', eta: voy.eta ?? p.eta, etb: voy.etb ?? p.etb, igm_no: voy.igm_no ?? p.igm_no, igm_date: voy.igm_date ?? p.igm_date, port_of_discharge: voy.terminal || p.port_of_discharge } : {}),
      ...(r.from === 'EDI' ? { edi_count: String(r.boxes.length) } : {}) }))
    const m = mergeBoxes(rows.filter((x) => x.container_no.trim() || x.id), r.boxes, opts('size'), emptyRow)
    if (m.rows.length) setRows(m.rows)
    if (isNew && r.from === 'EDI') setSource('EDI') // an EDI file makes it an Enbloc job order
    setAsking(null)
    const todo = [!r.vessel && r.imo && !f.voyage_id && `the vessel (the file gives only IMO ${r.imo}${r.voyage ? `, voyage ${r.voyage}` : ''})`, r.vessel && !voy && !f.voyage_id && `vessel ${[r.vessel, r.voyage].filter(Boolean).join(' ')}`, r.consignee && !con && !f.consignee && `consignee ${r.consignee}`, r.shipper && !shp && !f.shipper && `shipper ${r.shipper}`].filter(Boolean) as string[]
    const badNo = r.boxes.map((b) => b.container_no).filter((c) => isoCheck(c)); const had = job.boxes.length > 0
    const notes = [!r.boxes.length && 'No container number was found in the file. Type or paste them in the list.', r.how === 'scan' && 'This was a scan: check every container number against the paper, then save.', badNo.length && `Check digit does not match, look at the paper: ${badNo.join(', ')}.`, m.differ.length && `The papers differ, what was there first is kept: ${m.differ.join('; ')}.`, had && m.added && `${m.added} container(s) in the file were not on the job order before: check, then save.`, r.unread?.length && `${r.unread.length} line${r.unread.length === 1 ? '' : 's'} of the file left out, the container number is not 4 letters and 7 digits: ${r.unread.slice(0, 10).join(', ')}${r.unread.length > 10 ? ' and more' : ''}.`, r.repeated.length && `Listed more than once in the file, taken once: ${r.repeated.join(', ')}.`, todo.length && `Not in the masters yet, pick or add: ${todo.join('; ')}.`].filter(Boolean) as string[]
    setMsg(notes)
    const what = [m.added && `${m.added} container${m.added === 1 ? '' : 's'} added`, m.filled && `${m.filled} completed`].filter(Boolean).join(', ') || 'No new container in the file'
    // a job order that is saved already takes them straight away; a doubtful number waits for a person, because a saved box is taken off only with a reason
    const certain = !!jo && !!f.partner_code && !!r.boxes.length && r.how !== 'scan' && !badNo.length && !(had && m.added)
    if (certain) setAutoSave(notes)
    toast(certain ? `${what}. Saving…` : `${what}. Save to keep ${m.added === 1 ? 'it' : 'them'}.`)
  }
  const openFile = async (p: string) => {
    const { data } = await supabase.storage.from('cfs-files').createSignedUrl(p, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  const seesOther = useSeesProfit(); const other = useOtherBilling(seesOther && !!jo, jo?.id)
  const steps = useMemo(() => (jo ? lifecycle({ jo, cs, files, invoices: ex.invoices, bills: ex.bills, nocs: ex.nocs, eta: jo.eta, ...(seesOther ? { other: other.rows.map((o) => o.spent_on) } : {}) }, ex.steps, todayIso()) : []), [jo, cs, files, ex.invoices, ex.bills, ex.nocs, ex.steps, seesOther, other.rows])
  const sum = useMemo(() => summary(steps), [steps])

  const cancelJob = async () => {
    if (!jo) return
    const why = await askText('Reason for cancelling this job order (kept; a cancelled job order is never deleted)')
    if (!why) return
    const { error } = await supabase.from('cfs_job_orders').update({ cancelled_at: new Date().toISOString(), cancel_reason: why, cancelled_by_name: me }).eq('id', jo.id)
    if (error) { setErr(missingColumn(error) ? 'Cancel needs the Fedrex database update (SQL 2240).' : error.message); return }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'cancelled', reason: why, by_name: me })
    toast('Job order cancelled and logged'); void load()
  }
  const pasteIn = (text: string) => {
    const got = pasteContainers(text)
    if (!got.length) { toast('No container numbers found in what was pasted'); return }
    setRows((p) => {
      const have = new Set(p.map((r) => cleanContainer(r.container_no)))
      const keep = p.filter((r) => r.container_no.trim() || r.id)
      return [...keep, ...got.filter((c) => !have.has(c)).map((c) => ({ ...emptyRow(), container_no: c }))]
    })
    toast(`${got.length} container number(s) added`)
  }

  const stageChip = useRef<HTMLSpanElement>(null), papers = useRef<HTMLDivElement>(null)
  useFlip(stageChip, jo ? stageOf(jo, cs) : null, jo?.id)
  useFull(papers, jo && tab === 'documents' ? { done: [jo.doc_boe, jo.doc_duty, jo.doc_do, jo.doc_ooc].filter(Boolean).length, of: 4 } : null, 'Every delivery paper is in', jo?.id)
  const pile = useRef<HTMLDivElement>(null)
  useStack(pile, filled.length, loaded && (isNew || tab === 'containers'))
  if (!loaded) return <p className="text-sm text-mut">Loading…</p>
  const stage = jo ? stageOf(jo, cs) : 'Draft'
  const cancelled = !!(jo as (JobOrder & { cancelled_at?: string | null }) | null)?.cancelled_at
  const docUse = can('cfs.docs.use') && !!jo && !jo.closed && !cancelled
  const tick = async (k: DocFlag, v: boolean) => { if (!jo) return; const e = await tickDoc(jo, k, v); setErr(e); if (!e) { if (k === 'doc_do' && v) playMoment('unlocked', 'Delivery order is in', jo.jo_no); await load() } }
  const canFile = !locked && !cancelled && can('cfs.jo.use')
  const kind: MailKind = mailKindOf({ source, jo_type: (jo?.jo_type ?? (source === 'EDI' ? 'Enbloc' : f.jo_type)) as JobOrder['jo_type'] })
  const lateDays = sum.current?.late && sum.current.planned ? daysBetween(sum.current.planned, todayIso()) : null
  const more = jo ? [
    { label: 'Copy job order number', run: () => { void navigator.clipboard?.writeText(jo.jo_no); toast(`${jo.jo_no} copied`) }, show: true },
    { label: jo.hold ? 'Release hold' : 'Put on hold', run: () => void setHold(), show: !jo.closed && !cancelled && can('cfs.jo.hold.use') },
    { label: 'Change type', run: () => setTypeOpen(true), show: !jo.closed && !cancelled && (can('cfs.jo.change_type.use') || can('cfs.jo.use')) },
    { label: 'Close job', run: () => void closeJob(), show: !jo.closed && !cancelled && can('cfs.jo.close') && allOut && jo.invoiced },
    { label: 'Reopen (Admin)', run: () => void reopenJob(), show: jo.closed && isAdmin },
    { label: 'Cancel job order (Admin)', run: () => void cancelJob(), show: isAdmin && !cancelled && !jo.closed && !afterIn },
  ] : []
  const tabs = [
    { key: 'overview', label: 'Overview' }, { key: 'details', label: 'Job order' }, { key: 'containers', label: 'Containers', badge: filled.length || undefined },
    { key: 'documents', label: 'Documents', badge: files.length || undefined }, { key: 'lifecycle', label: 'Lifecycle' },
    ...(can('cfs.invoices.view') ? [{ key: 'invoicing', label: 'Invoicing', badge: ex.invoices.length || undefined }] : []),
    { key: 'mail', label: 'Mail log', badge: mails.length || undefined }, { key: 'comments', label: 'Comments', badge: evs.filter((e) => e.kind === 'comment').length || undefined }, { key: 'history', label: 'History' },
  ]
  const show = (k: string) => isNew || tab === k

  return (
    <>
      <PageHeader title={jo?.jo_no ?? 'New job order'} subtitle={[f.customer_name, jo ? `${jo.jo_type} (${jo.source})` : source === 'EDI' ? 'Enbloc (EDI)' : `${f.jo_type} (BL)`, f.partner_code && `${f.partner_code} CFS`, f.hbl_no && `HBL ${f.hbl_no}`, f.mbl_no && `MBL ${f.mbl_no}`].filter(Boolean).join(' · ')} />
      {/* RKS booking header for a CFS: breadcrumb, chips, More, then the ship with the next step */}
      <section className="fx-card m-rise mb-5 rounded-[16px] border border-line bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {/* UI review (Ameya, 21 Dec): the job order number is already the page title in the band above, so this card no longer repeats it */}
            <div className="flex flex-wrap items-center gap-2">
              <BackLink to="/cfs/job-orders" className="mr-1 text-[13px] text-mut hover:underline">← Job orders</BackLink>
              {jo && <span ref={stageChip} className="inline-flex"><Chip tone={cancelled ? 'gray' : jo.hold ? 'amber' : stageTone(stage)}>{cancelled ? 'Cancelled' : jo.hold ? 'On hold' : jo.status === 'draft' ? 'Draft' : stage}</Chip></span>}
              {jo && <Chip tone="blue" dot={false}>{jo.jo_type}</Chip>}
              {f.partner_code && <Chip dot={false}>{f.partner_code} CFS</Chip>}
            </div>
          </div>
          {jo && <div className="flex flex-wrap items-center gap-2"><FxPdfButtons compact label="Job order PDF" name={jo.jo_no} make={() => ({ paper: fedrexJobOrderDoc(jo as unknown as FxJob, cs, fx.co, fx.partner(jo.partner_code), me) })} /><MoreMenu items={more.filter((m) => m.show)} /></div>}
        </div>
        {jo && (
          <div className="mt-4">
            <LifecycleVesselLine stepsDone={sum.done} totalSteps={sum.total} optionalSteps={steps.filter((x) => x.optional && !x.skip).length} mode="sea"
              status={cancelled ? 'cancelled' : jo.hold ? 'hold' : lateDays ? 'overdue' : 'normal'} originLabel={jo.port_of_loading ?? 'Port of loading'} destinationLabel={f.partner_code ? `${f.partner_code} CFS` : 'CFS'}
              currentStepName={sum.current?.name ?? null} nextStepName={sum.next?.name ?? null} holdReason={jo.hold_reason} cancelledReason={(jo as JobOrder & { cancel_reason?: string | null }).cancel_reason ?? null}
              overdueDays={lateDays} onOverdueClick={() => go('lifecycle')} nameLateStep compact vehicle="truck" />
          </div>
        )}
      </section>
      <ErrorLine msg={err} />
      {msg.map((m) => <Note key={m} tone="red">{m}</Note>)}
      {cancelled && <Note tone="gray">Cancelled: {(jo as JobOrder & { cancel_reason?: string | null }).cancel_reason}. Kept for the record, never deleted.</Note>}
      {jo?.closed && <Note tone="gray">Job closed {fmtDT(jo.closed_at)} by {jo.closed_by_name}. Nobody can edit it. Only an Admin can reopen it, with a reason.</Note>}
      {jo && !jo.closed && jo.invoiced && !allOut && can('cfs.jo.close') && <Note>Close job unlocks once every container is out (CFS OUT).</Note>}
      {jo && !jo.closed && jo.invoiced && allOut && can('cfs.jo.close') && can('cfs.bills.view') && ex.loaded && !ex.bills.some((b) => b.status !== 'rejected') && <Note tone="amber">Close job needs its purchase bill. None is entered yet.</Note>}
      {jo && !jo.closed && jo.invoiced && allOut && can('cfs.jo.close') && can('cfs.bills.view') && ex.bills.some((b) => b.status === 'entered') && <Note tone="amber">Close job waits for the approval of its purchase bill.</Note>}
      {jo?.hold && <Note tone="amber">On hold: {jo.hold_reason}. A job order is held, never deleted.</Note>}
      {jo?.status === 'draft' && <Note tone="amber">Draft. Still missing: {missing.join(', ') || 'nothing'}. Everything typed is kept.</Note>}
      {warns.map((w) => <Note key={w} tone="amber">{w}</Note>)}

      {jo && <div className="mb-5"><Tabs tabs={tabs} active={tab} onChange={go} /></div>}

      <div role="tabpanel" key={tab} className="space-y-4">
        {jo && tab === 'overview' && <OverviewTab jo={jo} cs={cs} steps={steps} invoices={ex.invoices} bills={ex.bills} files={files} admin={isAdmin} profit={seesOther} other={seesOther ? otherTotal(other.rows) : 0} go={go} />}

        {show('details') && (<>
          <Card title="Job order" right={jo ? `Saved ${fmtDT(jo.updated_at)}` : 'Not saved yet'}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Lab label="CFS (choose first)"><Pick noun="CFS" none="Choose…" value={f.partner_code} disabled={locked || !!jo?.mailed_at} onChange={(v) => set('partner_code', v)} opts={partners.rows.filter((p) => p.active).map((p) => ({ id: p.code, name: `${p.code} CFS` }))} addNote="A CFS is added in Settings, with its address and mail list." /></Lab>
              <Lab label="Source">{isNew ? <Select value={source} onChange={(e) => setSource(e.target.value as 'BL' | 'EDI')}><option value="BL">BL (DPD or Non-DPD)</option><option value="EDI">EDI (Enbloc)</option></Select> : <Input disabled value={source === 'EDI' ? 'EDI file attached' : 'BL'} />}</Lab>
              <Lab label="Type (segregation)">{isNew ? (source === 'EDI' ? <Input disabled value="Enbloc" /> : <Select value={f.jo_type} onChange={(e) => set('jo_type', e.target.value)}><option>DPD</option><option>Non-DPD</option></Select>) : <Input disabled value={jo?.jo_type ?? ''} />}</Lab>
              <MasterPick label="Customer" wide disabled={locked} value={f.customer_name} opts={customers.rows.map((c) => ({ id: c.id, name: c.name, sub: c.gstin ?? undefined }))} hint={customers.rows.find((c) => c.name === f.customer_name)?.gstin ?? undefined} onPick={(_id, n) => set('customer_name', n)} onAdd={startAdd('customer')} noun="customer" />
              <MasterPick label="CHA" disabled={locked} value={f.cha} opts={cha.opts} onPick={(id, n) => setF((p) => ({ ...p, cha: n, cha_id: id }))} onAdd={startAdd('cha')} />
              <Lab label="HBL number"><Input disabled={locked} value={f.hbl_no} onChange={(e) => set('hbl_no', e.target.value)} placeholder="HBL or MBL is needed" /></Lab>
              <Lab label="HBL date"><Input type="date" disabled={locked} value={f.hbl_date} onChange={(e) => set('hbl_date', e.target.value)} /></Lab>
              <Lab label="MBL number"><Input disabled={locked} value={f.mbl_no} onChange={(e) => set('mbl_no', e.target.value)} placeholder="HBL or MBL is needed" /></Lab>
              <Lab label="MBL date"><Input type="date" disabled={locked} value={f.mbl_date} onChange={(e) => set('mbl_date', e.target.value)} /></Lab>
              <MasterPick label="Shipping line" disabled={locked} value={f.line} opts={lines.rows.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name }))} onPick={(id, n) => setF((p) => ({ ...p, line: n, line_id: id }))} onAdd={startAdd('line')} />
              <MasterPick label="Vessel and voyage" wide disabled={locked} value={vvLabel(f.vessel, f.voyage)} opts={voyOpts} hint="ETA, ETB, terminal, IGM number and IGM date are kept on this vessel-voyage in the master: what you save here updates it, and every job order on it shows the same"
                onPick={(id) => { const v = voyages.rows.find((x) => x.id === id); if (v) setF((p) => ({ ...p, voyage_id: v.id, voyage: v.voyage, vessel_id: v.vessel_id, vessel: vName.get(v.vessel_id) ?? p.vessel, eta: v.eta ?? '', etb: v.etb ?? '', igm_no: v.igm_no ?? '', igm_date: v.igm_date ?? '', port_of_discharge: v.terminal || (p.voyage_id ? '' : p.port_of_discharge) })) }} onAdd={startAdd('voyage')} noun="vessel and voyage" />
              <Lab label="ETA Nhava Sheva"><Input type="date" disabled={locked} value={f.eta} onChange={(e) => set('eta', e.target.value)} /></Lab>
              <Lab label="ETB"><Input type="date" disabled={locked} value={f.etb} onChange={(e) => set('etb', e.target.value)} /></Lab>
              <Lab label="IGM number"><Input disabled={locked} value={f.igm_no} onChange={(e) => set('igm_no', e.target.value)} /></Lab>
              <Lab label="IGM date"><Input type="date" disabled={locked} value={f.igm_date} onChange={(e) => set('igm_date', e.target.value)} /></Lab>
              <Lab label="Item number"><Input disabled={locked} value={f.item_no} onChange={(e) => set('item_no', e.target.value)} /></Lab>
              <Lab label="Port of loading"><Input disabled={locked} value={f.port_of_loading} onChange={(e) => set('port_of_loading', e.target.value)} /></Lab>
              <TerminalPick disabled={locked} value={f.port_of_discharge} onChange={(v) => set('port_of_discharge', v)} />
              <MasterPick label="Consignee" wide disabled={locked} value={f.consignee} opts={consignee.opts} hint={consignee.opts.find((o) => o.id === f.consignee_id)?.sub} onPick={(id, n) => setF((p) => ({ ...p, consignee: n, consignee_id: id }))} onAdd={startAdd('consignee')} />
              <MasterPick label="Shipper" disabled={locked} value={f.shipper} opts={shipper.opts} hint={shipper.opts.find((o) => o.id === f.shipper_id)?.sub} onPick={(id, n) => setF((p) => ({ ...p, shipper: n, shipper_id: id }))} onAdd={startAdd('shipper')} />
              <Lab label="Cargo description" wide><Input disabled={locked} value={f.cargo_desc} onChange={(e) => set('cargo_desc', e.target.value)} /></Lab>
              <Lab label="Packages (BL)"><Input inputMode="numeric" disabled={locked} value={f.packages} onChange={(e) => set('packages', e.target.value)} /></Lab>
              <Lab label="Gross weight (BL, kg)"><Input inputMode="decimal" disabled={locked} value={f.weight} onChange={(e) => set('weight', e.target.value)} /></Lab>
              <div><span className="mb-1 block text-[12px] font-medium text-mut">Delivery type (one choice)</span><div className="flex gap-4 pt-2 text-[13.5px]">{([['loaded', 'Loaded'], ['destuff', 'Destuff']] as const).map(([v, l]) => <label key={v} className="flex items-center gap-1.5"><input type="radio" name="delivery_type" className="accent-[var(--acc)]" disabled={locked} checked={f.delivery_type === v} onChange={() => set('delivery_type', v)} />{l}</label>)}</div><p className="mt-1 text-[12px] text-mut">Loaded uses the Factory destuff handling rate, Destuff the Destuff at CFS rate. Each container can override it.</p></div>
              <Lab label="Delivery (lots)"><Select value={f.delivery} disabled={locked} onChange={(e) => set('delivery', e.target.value)}><option value="full">Full</option><option value="partial">Partial (lots)</option></Select></Lab>
              <Lab label="Containers in the EDI file"><Input inputMode="numeric" disabled={locked} value={f.edi_count} onChange={(e) => set('edi_count', e.target.value)} placeholder="for the EDI check" /></Lab>
              {(f.jo_type === 'Non-DPD' || jo?.jo_type === 'Non-DPD') && <Lab label="Non-DPD papers (LOI or bond)" wide><Input disabled={locked} value={f.non_dpd_papers} onChange={(e) => set('non_dpd_papers', e.target.value)} /></Lab>}
            </div>
          </Card>
          <JoDocs waiting={waiting} reading={reading} onRead={readStored} jo={jo} files={files} canUse={!locked && !cancelled && can('cfs.jo.use')} onUpload={(x, k) => void (jo && k === 'BL' ? uploadDoc(x, 'BL', 'doc_bl', 'BL copy') : upload(x, k))} onOpen={openFile} />
        </>)}

        {show('containers') && (<>
          <Card title="Containers" right={`${filled.length} on this job order${f.packages ? ` · BL ${f.packages} pkgs` : ''}${f.weight ? ` · BL ${f.weight} kg` : ''}`} pad={false}>
            <div className="overflow-x-auto">
              <table className="cfs-table w-full min-w-[860px] text-[13.5px]">
                <thead><tr className="border-b border-line text-left text-[11.5px] uppercase tracking-[0.06em] text-mut">{['Container', 'Size', 'Cargo', 'Seal', 'Weight kg', 'Packages', 'Delivery override', jo ? 'CFS IN · free days' : '', ''].map((h, i) => <th key={i} className="px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
                <tbody>
                  {rows.map((r, i) => {
                    const c = cs.find((x) => x.id === r.id)
                    const fd = c && jo && c.free_days != null ? freeDays(c.cfs_in_date, c.free_days) : null
                    const upd = (k: keyof CRow, v: string) => setRows((p) => p.map((x, j) => (j === i ? { ...x, [k]: v, err: undefined } : x)))
                    const iso = r.err ? null : isoCheck(r.container_no)
                    const heavy = Number(r.weight) > MAX_BOX_KG
                    return (
                      <tr key={i} className="border-b border-line align-top last:border-0">
                        <td className="px-4 py-2"><Input className="font-mono uppercase" disabled={locked || !!c?.cfs_out_date} value={r.container_no} onChange={(e) => upd('container_no', e.target.value.toUpperCase())} placeholder="ABCD1234567" />{r.err && <p className="mt-1 text-[12px] text-er">{r.err}</p>}{iso && <p className="mt-1 text-[12px] text-wa">{iso}</p>}</td>
                        <td className="px-2 py-2"><Pick className="min-w-[110px]" noun="container size" disabled={locked} value={r.size} onChange={(v) => upd('size', v)} opts={opts('size').map((x) => ({ id: x, name: x }))} onAdd={(t) => setAddLk({ kind: 'size', row: i, text: t })} /></td>
                        <td className="px-2 py-2"><Pick className="min-w-[140px]" noun="cargo type" disabled={locked} value={r.cargo} onChange={(v) => upd('cargo', v)} opts={opts('cargo').map((x) => ({ id: x, name: x }))} onAdd={(t) => setAddLk({ kind: 'cargo', row: i, text: t })} /></td>
                        <td className="px-2 py-2"><Input disabled={locked} value={r.seal_no} onChange={(e) => upd('seal_no', e.target.value)} /></td>
                        <td className="px-2 py-2"><Input inputMode="decimal" disabled={locked} value={r.weight} onChange={(e) => upd('weight', e.target.value)} />{heavy && <p className="mt-1 text-[12px] text-wa">Over {MAX_BOX_KG.toLocaleString('en-IN')} kg. Please check.</p>}</td>
                        <td className="px-2 py-2"><Input inputMode="numeric" disabled={locked} value={r.packages} onChange={(e) => upd('packages', e.target.value)} /></td>
                        <td className="px-2 py-2"><Select disabled={locked || !!c?.cfs_out_date} value={r.delivery_type} onChange={(e) => upd('delivery_type', e.target.value)}><option value="">Same as job order</option><option value="loaded">Loaded</option><option value="destuff">Destuff</option></Select></td>
                        <td className="px-4 py-3 text-[12.5px] text-mut">{c?.cfs_in_date ? <>{fmtDate(c.cfs_in_date)} · {fd && (fd.left >= 0 ? <Chip tone={fd.left <= 3 ? 'amber' : 'green'}>{fd.left} left</Chip> : <Chip tone="red">{-fd.left} over</Chip>)}{fd && !!c.free_days && !c.cfs_out_date && <FreeDaysBar left={fd.left} total={c.free_days} warn={3} />}</> : ''}</td>
                        <td className="px-2 py-2">{c && !locked && !cancelled && !c.port_in_date && !c.cfs_in_date && !c.cfs_out_date && <button type="button" className="text-[12px] text-mut hover:underline" onClick={() => void dropBox(r)}>Remove</button>}{!c && rows.length > 1 && <button type="button" className="text-[12px] text-mut hover:underline" onClick={() => setRows((p) => p.filter((_, j) => j !== i))}>Remove</button>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!locked && <div ref={pile} className="flex flex-wrap items-center gap-2 border-t border-line p-3"><Button variant="secondary" size="sm" onClick={() => setRows((p) => [...p, emptyRow()])}>+ Add container</Button>
              <Button variant="secondary" size="sm" onClick={() => { void navigator.clipboard?.readText().then(pasteIn).catch(() => { const t = window.prompt('Paste container numbers (any separator)'); if (t) pasteIn(t) }) }}>Paste numbers</Button>
              <span className="text-[12px] text-mut">Paste a list from a mail or Excel; each number gets the check-digit test.</span></div>}
          </Card>
          {jo && cs.length > 0 && (
            <Card title="Journey per container" right="Received · Port in · CFS IN · CFS OUT">
              <div className="space-y-4">{cs.map((c) => {
                const pts = [['Received', istDay(jo.created_at)], ['Port in', c.port_in_date], ['Port out', c.port_out_date ?? null], ['CFS IN', c.cfs_in_date], ['CFS OUT', c.cfs_out_date]] as [string, string | null][]
                const last = pts.reduce((a, p, i) => (p[1] ? i : a), 0)
                const d = c.cfs_in_date ? (daysBetween(c.cfs_in_date, c.cfs_out_date ?? todayIso()) ?? 0) + 1 : null
                return (
                  <div key={c.id}><div className="mb-2 flex items-center justify-between text-[12.5px]"><b className="font-mono text-ink">{c.container_no}</b><span className="text-mut">{d ? `day ${d} in CFS` : ''}</span></div>
                    <div className="relative flex justify-between">
                      <div className="absolute left-2 right-2 top-[7px] h-[3px] rounded bg-line"><div className="m-scale-x h-full origin-left rounded bg-acc" style={{ width: `${(last / 3) * 100}%` }} /></div>
                      {pts.map(([l, dt], i) => (<div key={l} className="relative z-10 flex flex-col items-center gap-1"><span className={`h-[17px] w-[17px] rounded-full border-2 ${dt ? 'border-acc bg-acc' : 'border-line bg-card'}`} /><span className="text-[11.5px] font-semibold text-ink">{l}</span><span className="text-[11px] text-mut">{dt ? fmtDate(dt).slice(0, 6) : i === 3 ? 'pending' : ''}</span></div>))}
                    </div></div>
                )
              })}</div>
              <p className="mt-4 text-[12.5px] text-mut">Port in, CFS IN, customs and CFS OUT dates are entered on the Ops screens (one box, picked boxes or all boxes at once).</p>
            </Card>
          )}
        </>)}

        {jo && tab === 'documents' && (
          <div className="g12-66 grid items-start">
            <div ref={papers} className="rounded-card"><Card title="Delivery documents">
              {reading ? <Note tone="blue">{reading}</Note> : null}
              <ul className="text-[13.5px]">
                {([['BL copy', 'BL', 'doc_bl'], ...(jo.source === 'EDI' ? [['EDI or IGM file', 'EDI', null]] : []), ['Bill of Entry', 'Bill of Entry', 'doc_boe'], ['Duty paid', 'Duty paid', 'doc_duty'], ['Delivery order', 'Delivery order', 'doc_do'], ['Out of charge', 'Out of charge', 'doc_ooc']] as [string, string, DocFlag | null][]).map(([l, k, flag]) => {
                  const mine = files.filter((x) => (k === 'BL' ? isBlFile(x.kind) : k === 'EDI' ? isEdiFile(x.kind) : x.kind === k)); const ok = mine.length > 0 || (!!flag && jo[flag])
                  return (
                    <li key={l} className="border-b border-line py-2.5 last:border-0"><div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                      <span className="min-w-0 flex-1"><span className="block text-ink">{l}</span>{mine.map((x) => <FileLink key={x.id} x={x} onOpen={openFile} />)}{ok && !mine.length && <span className="text-[12px] text-mut">Received, no file here</span>}</span>
                      <span className="flex items-center gap-2">{flag && docUse && <label className="flex items-center gap-1.5 text-[12.5px] text-mut"><input type="checkbox" aria-label={`${l} received`} className="accent-[var(--acc)]" checked={jo[flag]} onChange={(e) => void tick(flag, e.target.checked)} />Tick</label>}<Chip tone={ok ? 'green' : 'red'}>{ok ? 'Received' : 'Missing'}</Chip>{canFile && <FilePick label={mine.length ? 'Add another' : 'Upload'} aria={`Upload ${l}`} onPick={(x) => void uploadDoc(x, k, flag, l)} />}</span></div>
                      {flag && <DocFields jo={jo} k={flag} lock={!docUse} warn={cs.some((c) => c.cfs_in_date && !c.cfs_out_date)} onSaved={() => void load()} onError={setErr} />}
                    </li>)
                })}
              </ul>
              <p className="mt-3 text-[12.5px] text-mut">The same ticks, numbers and dates as on CFS OUT. Uploading a paper ticks it.</p>
            </Card></div>
            <div className="space-y-4"><JoCustoms rows={cs.map((c) => ({ c, jo }))} locked={jo.closed || cancelled} reload={() => void load()} />
            <Card title="Other files" right={`${files.filter(otherFile).length}`}>
              <ul className="mb-4 text-[13.5px]">{files.filter(otherFile).map((x) => <li key={x.id} className="flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-0"><span className="min-w-0 flex-1"><span className="block break-words text-ink">{x.kind}</span><FileLink x={x} onOpen={openFile} /></span><span className="text-[12px] text-mut">{fmtDate(x.at)}</span></li>)}{!files.some(otherFile) && <li className="text-mut">No other files yet.</li>}</ul>
              {canFile && <Uploader onPick={(x, k) => void upload(x, k)} />}
            </Card></div>
          </div>
        )}

        {jo && tab === 'lifecycle' && <LifecycleTab steps={steps} ready={ex.stepsReady} joId={jo.id} tenant={tenant!} me={me} canEdit={!locked && !cancelled} onChanged={ex.reload} />}

        {jo && tab === 'invoicing' && <InvoicingTab jo={jo} invoices={ex.invoices} bills={ex.bills} receipts={ex.receipts} receiptsReady={ex.receiptsReady} canUse={can('cfs.invoices.use')} canBills={can('cfs.bills.view')} onChanged={() => { ex.reload(); void load() }} />}
        {jo && tab === 'invoicing' && seesOther && <OtherBillingCard jo={jo} boxes={cs.length} rows={other.rows} error={other.error} onChanged={other.reload} />}

        {jo && tab === 'mail' && (
          <Card title="Mail log" right={cfg.map.mail_from ? `Sent from ${cfg.map.mail_from}` : ''}>
            {cfg.map.mail_sending !== 'on' && <Note>Sending is switched off. Mails are logged here and nothing leaves the system.</Note>}
            <ul className="space-y-3 text-[13px]">
              {mails.map((m) => (
                <li key={m.id} className="border-b border-line pb-2 last:border-0"><b className="block text-ink">{m.subject}</b>
                  <span className="text-mut">{fmtDT(m.at)} · {m.by_name} · {m.files?.length ?? 0} file(s) · to {m.to_list.length}</span><br />
                  <Chip tone={m.status === 'sent' ? 'green' : m.status === 'failed' ? 'red' : 'gray'}>{m.status === 'blocked' ? 'Not sent: sending is off' : m.status === 'test' ? 'Test' : m.status}</Chip> {m.resend && <Chip tone="amber">Resend</Chip>}
                  {m.error && <span className={`block ${m.status === 'test' ? 'text-mut' : 'text-er'}`}>{m.error}</span>}
                </li>
              ))}
              {!mails.length && <li className="text-mut">Nothing mailed yet.</li>}
            </ul>
          </Card>
        )}

        {jo && tab === 'comments' && <CommentsTab jo={jo} evs={evs} tenant={tenant!} me={me} onChanged={() => void load()} />}
        {jo && tab === 'history' && <HistoryTab evs={evs} />}
      </div>

      {!jo?.closed && !cancelled && (can('cfs.jo.use') || isNew) && (isNew || tab === 'details' || tab === 'containers') && (
        <div className="m-savebar-in sticky bottom-0 z-20 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-card/95 px-4 py-3 backdrop-blur">
          {jo && can('cfs.jo.mail.use') && <Button variant="secondary" onClick={() => setMailOpen(true)} disabled={jo.status !== 'ready'}><Mail size={14} /> Send to CFS</Button>}
          <Button onClick={() => save()}>Save</Button>
        </div>
      )}
      {jo && !jo.closed && !cancelled && !isNew && tab !== 'details' && tab !== 'containers' && can('cfs.jo.mail.use') && jo.status === 'ready' && !jo.mailed_at && (
        <div className="mt-4 flex justify-end"><Button variant="secondary" onClick={() => setMailOpen(true)}><Mail size={14} /> Send to CFS</Button></div>
      )}
      {adding === 'cha' && <AddPartyModal kind="cha" initial={addText} label="CHA" onClose={() => setAdding(null)} onDone={(id, n) => { setF((p) => ({ ...p, cha: n, cha_id: id })); cha.reload(); setAdding(null) }} />}
      {adding === 'shipper' && <AddPartyModal kind="shipper" initial={addText} label="shipper" onClose={() => setAdding(null)} onDone={(id, n) => { setF((p) => ({ ...p, shipper: n, shipper_id: id })); shipper.reload(); setAdding(null) }} />}
      {adding === 'consignee' && <AddPartyModal kind="consignee" initial={addText} label="consignee" onClose={() => setAdding(null)} onDone={(id, n) => { setF((p) => ({ ...p, consignee: n, consignee_id: id })); consignee.reload(); setAdding(null) }} />}
      {adding === 'line' && <AddNameModal table="cfs_lines" initial={addText} label="shipping line" onClose={() => setAdding(null)} onDone={(id, n) => { setF((p) => ({ ...p, line: n, line_id: id })); lines.reload(); setAdding(null) }} />}
      {adding === 'customer' && <AddZohoPartyModal table="cfs_customers" initial={addText} onClose={() => setAdding(null)} onDone={(_id, n) => { set('customer_name', n); customers.reload(); setAdding(null) }} />}
      {addLk && <AddLookupModal kind={addLk.kind} initial={addLk.text} onClose={() => setAddLk(null)} onDone={(n) => { const k = addLk.kind; const at = addLk.row; setRows((p) => p.map((x, j) => (j === at ? { ...x, [k]: n } : x))); lookups.reload(); setAddLk(null) }} />}
      {adding === 'voyage' && <AddVesselVoyageModal initial={addText} onClose={() => setAdding(null)} onDone={(v, vessel) => { setF((p) => ({ ...p, voyage: v.voyage, voyage_id: v.id, vessel_id: v.vessel_id, vessel, eta: v.eta ?? p.eta, etb: v.etb ?? p.etb, igm_no: v.igm_no ?? p.igm_no, igm_date: v.igm_date ?? p.igm_date, port_of_discharge: v.terminal || (p.voyage_id ? '' : p.port_of_discharge) })); voyages.reload(); vessels.reload(); setAdding(null) }} />}
      {asking && <ReadPaperModal r={asking} sizes={opts('size')} job={job} onClose={() => setAsking(null)} onUse={putRead} />}
      {typeOpen && jo && <TypeModal jo={jo} afterIn={afterIn} tenant={tenant!} me={me} onClose={() => setTypeOpen(false)} onDone={() => { setTypeOpen(false); void load() }} />}
      {mailOpen && jo && partner && <MailModal attach={async (...a) => !(await attach(...a))} jobPdf={() => fedrexPdf({ paper: fedrexJobOrderDoc(jo as unknown as FxJob, cs, fx.co, fx.partner(jo.partner_code), me) })} jo={jo} cs={cs} files={files} partner={partner} kind={kind} cfg={cfg.map} prior={mails} tenant={tenant!} me={me} onClose={() => setMailOpen(false)} onDone={() => { setMailOpen(false); void load() }} />}
    </>
  )
}


const NEEDED = ['Bill of Entry', 'Duty paid', 'Delivery order', 'Out of charge']
const otherFile = (x: { kind: string }) => !isBlFile(x.kind) && !isEdiFile(x.kind) && !NEEDED.includes(x.kind)
const FileLink = ({ x, onOpen }: { x: JFile; onOpen: (path: string) => void }) => <button type="button" className="flex max-w-full items-center gap-1.5 text-left text-[12.5px] text-mut hover:underline" onClick={() => void onOpen(x.storage_path)}><Paperclip size={13} className="shrink-0" /><span className="truncate">{x.file_name}</span></button>
const FilePick = ({ label, aria, onPick }: { label: string; aria: string; onPick: (f: File) => void }) => <label className="cursor-pointer whitespace-nowrap rounded-[8px] border border-line bg-card px-3 py-1.5 text-[13px] font-medium focus-within:outline focus-within:outline-2 focus-within:outline-[var(--acc)] hover:bg-hov">{label}<input type="file" aria-label={aria} className="sr-only" onChange={(e) => { const x = e.target.files?.[0]; if (x) onPick(x); e.target.value = '' }} /></label>

/** Any other paper, under the name the person gives it; the usual names are offered. Without a name it is kept under its file name. */
function Uploader({ onPick }: { onPick: (f: File, kind: string) => void }) {
  const [name, setName] = useState('')
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-[200px] flex-1"><Lab label="Name of the file"><Input list="cfs-file-names" maxLength={60} placeholder="For example Survey report" value={name} onChange={(e) => setName(e.target.value)} /></Lab></div>
      <datalist id="cfs-file-names">{FILE_KINDS.filter((k) => otherFile({ kind: k }) && k !== 'Other').map((k) => <option key={k} value={k} />)}</datalist>
      <FilePick label="Upload file" aria="Upload other file" onPick={(x) => { onPick(x, name.trim() || x.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Other'); setName('') }} />
    </div>
  )
}

function TypeModal({ jo, afterIn, tenant, me, onClose, onDone }: { jo: JobOrder; afterIn: boolean; tenant: string; me: string | null; onClose: () => void; onDone: () => void }) {
  const admin = useCan()('cfs.approvals.use')
  const [to, setTo] = useState(jo.jo_type === 'Enbloc' ? 'DPD' : jo.jo_type === 'DPD' ? 'Non-DPD' : 'DPD')
  const [reason, setReason] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const needsApproval = afterIn && !admin
  const go = async () => {
    if (!reason.trim()) { setErr('A reason is needed.'); return }
    if (needsApproval) {
      const { error } = await supabase.from('cfs_approvals').insert({ tenant_id: tenant, kind: 'type_change', title: `Change type of ${jo.jo_no}: ${jo.jo_type} to ${to}`, entity_id: jo.id, payload: { to }, reason: reason.trim(), requested_by_name: me })
      if (error) { setErr(error.message); return }
      toast('Sent to Admin for approval (the cargo is already in the CFS)'); onDone(); return
    }
    const { error } = await supabase.from('cfs_job_orders').update({ jo_type: to, change_reason: reason.trim() }).eq('id', jo.id)
    if (error) { setErr(error.message); return }
    toast('Type changed and logged'); onDone()
  }
  return (
    <Modal open onClose={onClose} title="Change type" subtitle={`${jo.jo_no} is ${jo.jo_type}. The change is logged with who, when, from, to and the reason.`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go}>{needsApproval ? 'Ask Admin to approve' : 'Change type'}</Button></div>}>
      <ErrorLine msg={err} />
      {needsApproval && <Note tone="amber">After CFS IN a type change needs Admin approval.</Note>}
      <div className="grid gap-4"><Lab label="New type"><Select value={to} onChange={(e) => setTo(e.target.value)}>{['Enbloc', 'DPD', 'Non-DPD'].filter((t) => t !== jo.jo_type).map((t) => <option key={t}>{t}</option>)}</Select></Lab><Lab label="Reason (required)"><Area rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Lab></div>
    </Modal>
  )
}

function MailModal({ attach, jobPdf, jo, cs, files, partner, kind, cfg, prior, tenant, me, onClose, onDone }: { attach: (f: File, kind: string, joId: string) => Promise<boolean>; jobPdf: () => Promise<Blob>; jo: JobOrder; cs: Container[]; files: JFile[]; partner: Partner; kind: MailKind; cfg: Record<string, string>; prior: Mail[]; tenant: string; me: string | null; onClose: () => void; onDone: () => void }) {
  const built = useMemo(() => buildMail(kind, jo, cs, partner, cfg, me ?? ''), [kind, jo, cs, partner, cfg, me])
  const [to, setTo] = useState(built.to.join(', '))
  const [cc, setCc] = useState(built.cc.join(', '))
  const [subject, setSubject] = useState(built.subject)
  const [body, setBody] = useState(built.body)
  const [pick, setPick] = useState<Record<string, boolean>>(() => Object.fromEntries(files.map((x) => [x.id, REQUIRED_FILES[kind].includes(x.kind) && x.kind !== 'Job order PDF'])))
  // the job order PDF is made from the job order as it is now, so the CFS never gets an old one
  const [pdf, setPdf] = useState(true); const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const sentBefore = jo.mail_count > 0 || prior.some((m) => m.status === 'sent')
  const chosen = files.filter((x) => pick[x.id])
  const lacking = REQUIRED_FILES[kind].filter((k) => !(k === 'Job order PDF' && pdf) && !chosen.some((x) => x.kind === k))
  const list = (s: string) => s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)
  const send = async () => {
    if (lacking.length && !window.confirm(`Missing attachment: ${lacking.join(', ')}. Send anyway?`)) return
    if (sentBefore && !window.confirm('A mail for this job order was already sent. Send it again?')) return
    const bad = [...list(to), ...list(cc)].filter((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))
    if (!list(to).length || bad.length) { setErr(bad.length ? `Not an email address: ${bad.join(', ')}` : 'Type who it goes to.'); return }
    setBusy(true); setErr(null)
    const on = cfg.mail_sending === 'on'
    const going = chosen.map((x) => ({ file_name: x.file_name, kind: x.kind, storage_path: x.storage_path }))
    if (pdf) {
      try {
        const name = `${jo.jo_no.replace(/[^\w.-]+/g, '-')}.pdf`
        if (!(await attach(new File([await jobPdf()], name, { type: 'application/pdf' }), 'Job order PDF', jo.id))) { setBusy(false); setErr('The job order PDF could not be attached. Nothing was sent.'); return }
        const { data } = await supabase.from('cfs_jo_files').select('file_name, kind, storage_path').eq('job_order_id', jo.id).eq('kind', 'Job order PDF').order('at', { ascending: false }).limit(1)
        going.unshift(...((data as typeof going | null) ?? []))
      } catch { setBusy(false); setErr('The job order PDF could not be made. Nothing was sent.'); return }
    }
    let status: 'sent' | 'failed' | 'test' | 'blocked' = on ? 'sent' : cfg.test_mail_to ? 'test' : 'blocked'
    let error: string | null = null
    if (on || cfg.test_mail_to) {
      // the function reads the switch itself: while sending is off, a mail can only go to the test address of Settings
      const r = await supabase.functions.invoke('cfs-send-mail', { body: { job_order_id: jo.id, to: list(to), cc: list(cc), subject, body, files: going.map((x) => x.storage_path) } })
      const d = (r.data ?? {}) as { sent?: boolean; error?: string }
      const why = d.error ?? 'The mail account is not connected yet. Nothing was sent.'
      if (on) { if (r.error || !d.sent) { status = 'failed'; error = `${why} You can retry.` } } else error = d.sent && !r.error ? 'Sent to the test address only.' : why
    }
    const rec = { tenant_id: tenant, job_order_id: jo.id, kind, partner_code: partner.code, to_list: on ? list(to) : cfg.test_mail_to ? [cfg.test_mail_to] : list(to), cc_list: on ? list(cc) : [], subject, body, files: going.map((x) => ({ name: x.file_name, kind: x.kind })), status, error, resend: sentBefore, by_name: me }
    const { error: e1 } = await supabase.from('cfs_mail_log').insert(rec)
    setBusy(false)
    if (e1) { setErr(status === 'sent' ? `The mail was sent, but the log was not written: ${e1.message}` : e1.message); if (status !== 'sent') return }
    if (status === 'sent') {
      await supabase.from('cfs_job_orders').update({ mailed_at: new Date().toISOString(), mail_count: jo.mail_count + 1 }).eq('id', jo.id)
      await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'mailed', detail: `${subject} to ${partner.code}`, by_name: me })
    }
    if (status === 'sent') playMoment('mailed', `Mailed to ${partner.code}`, jo.jo_no)
    toast(status === 'sent' ? 'Mail sent and logged' : status === 'failed' ? 'Failed: logged, you can retry' : status === 'test' ? (error ?? 'Logged as a test') : 'Sending is off: logged only, nothing left the system')
    onDone()
  }
  return (
    <Modal open wide onClose={onClose} title={`Send to ${partner.code} CFS`} subtitle={kind === 'enbloc' ? 'Enbloc line job order: the EDI.IGM file goes with it.' : 'BL job order: the job order PDF and the BL copy go with it.'} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={send} disabled={busy}>{busy ? 'Sending…' : cfg.mail_sending === 'on' ? 'Send' : cfg.test_mail_to ? 'Send test' : 'Log (sending is off)'}</Button></div>}>
      <ErrorLine msg={err} />
      {cfg.mail_sending !== 'on' && <Note>Sending is switched off until Ameya turns it on. {cfg.test_mail_to ? `A test goes only to ${cfg.test_mail_to}, never to the CFS.` : 'This only writes the mail log; nothing leaves the system.'}</Note>}
      {sentBefore && <Note tone="amber">A mail for this job order was already sent. Sending again is a resend.</Note>}
      <div className="grid gap-3">
        <Lab label="To"><Area rows={2} value={to} onChange={(e) => setTo(e.target.value)} /></Lab>
        <Lab label="Copy"><Area rows={2} value={cc} onChange={(e) => setCc(e.target.value)} /></Lab>
        <Lab label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Lab>
        <Lab label="Body"><Area rows={9} value={body} onChange={(e) => setBody(e.target.value)} /></Lab>
        <div><span className="mb-1 block text-[12px] font-medium text-mut">Attachments</span>
          <label className="flex items-center gap-2 py-1 text-[13.5px]"><input type="checkbox" className="accent-[var(--acc)]" checked={pdf} onChange={(e) => setPdf(e.target.checked)} />Job order PDF <Chip dot={false}>made when you send</Chip></label>
          {files.map((x) => <label key={x.id} className="flex items-center gap-2 py-1 text-[13.5px]"><input type="checkbox" className="accent-[var(--acc)]" checked={!!pick[x.id]} onChange={(e) => setPick({ ...pick, [x.id]: e.target.checked })} />{x.file_name} <Chip dot={false}>{x.kind}</Chip></label>)}
          {!files.length && <p className="text-[13px] text-mut">No files attached to the job order yet.</p>}
          {lacking.length > 0 && <p className="mt-1 text-[12.5px] text-wa">Not ticked or missing: {lacking.join(', ')}</p>}</div>
      </div>
    </Modal>
  )
}

/** Change 3 (Siddharth 21 Dec): documents on the job order itself, with a place for the BL and the EDI file. Other papers go on the Documents tab. */
function JoDocs({ waiting, reading, onRead, jo, files, canUse, onUpload, onOpen }: { waiting: { file: File; kind: string }[]; reading: string; onRead: (x: JFile) => void; jo: JobOrder | null; files: JFile[]; canUse: boolean; onUpload: (f: File, kind: string) => void; onOpen: (path: string) => void }) {
  const slots: [string, string][] = [['BL', 'BL copy (HBL or MBL)'], ['EDI', 'EDI, IGM or CSN file']]
  return (
    <Card title="Documents" right={jo ? `${files.length} attached` : ''}>
      {reading ? <Note tone="blue">{reading}</Note> : null}
      {!jo && <Note>Add the BL or the EDI file first: it is read and its containers go in the list at once. The files are attached when you save.</Note>}
      {(
        <div className="grid gap-4 md:grid-cols-2">
          {slots.map(([kind, label]) => {
            const mine = files.filter((x) => x.kind === kind); const wait = waiting.filter((w) => w.kind === kind)
            return (
              <div key={kind} className="rounded-[12px] border border-line p-3">
                <div className="mb-2 flex items-center justify-between"><b className="text-[13.5px] text-ink">{label}</b><Chip tone={mine.length ? 'green' : 'amber'}>{mine.length ? 'Attached' : wait.length ? 'Attached on save' : 'Not attached'}</Chip></div>
                <ul className="mb-2 space-y-1 text-[13px]">{mine.map((x) => <li key={x.id}><button type="button" className="flex min-w-0 items-center gap-1.5 text-left hover:underline" onClick={() => onOpen(x.storage_path)}><Paperclip size={13} className="shrink-0 text-mut" /><span className="truncate">{x.file_name}</span><span className="text-[12px] text-mut">· {fmtDate(x.at)}</span></button>{canUse && <button type="button" className="ml-5 text-[12px] font-medium text-acc hover:underline" disabled={!!reading} onClick={() => onRead(x)}>Read it</button>}</li>)}{wait.map((w) => <li key={w.file.name} className="text-mut">{w.file.name}</li>)}</ul>
                {canUse && <label className="inline-block cursor-pointer rounded-[8px] border border-line bg-card px-3 py-1.5 text-[13px] font-medium hover:bg-hov">{mine.length ? `Attach another ${kind}` : `Attach ${kind}`}<input type="file" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; if (x) onUpload(x, kind); e.target.value = '' }} /></label>}
              </div>
            )
          })}
        </div>
      )}
      {jo && <p className="mt-3 text-[12.5px] text-mut">Invoices, packing lists and customs papers go on the Documents tab.</p>}
    </Card>
  )
}
