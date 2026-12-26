import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check, Lock, Upload } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { SaveScope, useStaged } from '../../components/ui/SaveScope'
import { DateInput } from '../../components/ui/DateInput'
import { PdfPages } from '../../components/ui/PdfPages'
import { BlPop } from '../../components/kinetic/bl/parts'
import '../../components/kinetic/bl/blMaker.css'
import type { KlBacksideFile } from '../../lib/pdf/blSnapshot'
import { klBacksideBlob, sha256Of } from '../../lib/pdf/blPdf'
import { StagedInput, StagedTextarea } from '../../components/ui/Staged'
import { StateSelect } from '../../components/ui/GeoPicker'
import { COMPANY_PUBLIC_COLS } from '../../lib/identity'
import { supabase } from '../../lib/supabaseClient'
import { forgetBrand } from '../../lib/useCompanyBrand'
import { useRksLook, useCompanyKind } from '../../lib/company'
import { gstinProblem } from '../../lib/gstin'
import { InvoiceIdentitySection } from '../../components/settings/InvoiceIdentitySection'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'

/**
 * Company settings: the static text and artwork every generated document
 * prints.
 *
 * The artwork goes into the `company-assets` bucket, which is write-only
 * from the browser: an admin can upload a stamp but cannot read one back,
 * and neither can anyone else. Only the server-side signing function fetches
 * them, after a PIN. The BL backside is the one exception — it is DG
 * Shipping's published standard conditions, printed on every BL, so it is
 * readable and the preview can show it.
 */

type Settings = Record<string, string | null>

interface AssetSlot {
  key: string
  label: string
  hint: string
  /** RKS's own plainer wording (audit F184) */
  plain?: string
  accept: string
  /** False for the stamps: uploaded, never readable back. */
  readable: boolean
  /**
   * Column holding the black-and-white variant. When set, uploading a
   * colour file also generates and stores the greyscale copy Scan Copy
   * prints, so nobody has to make two versions of the same stamp by hand.
   */
  greyKey?: string
  /** File-name prefix inside the company folder, when it must differ from the column name. The read rule only lets a
      browser read names starting "logo" or "bl-backside", so the sidebar mark is stored as logo-mark-<time>. */
  namePrefix?: string
}

const ASSETS: AssetSlot[] = [
  {
    key: 'bl_backside_path',
    label: 'BL backside (terms)',
    hint: 'Printed as the last page of every BL except a Draft.',
    accept: 'image/png,image/jpeg',
    readable: true,
  },
  {
    key: 'logo_path',
    greyKey: 'logo_grey_path',
    label: 'Company logo',
    hint: 'Printed in the BL header. Without it the name prints in type.',
    accept: 'image/png',
    readable: false,
  },
  {
    key: 'brand_mark_path',
    namePrefix: 'logo-mark',
    label: 'Sidebar brand mark',
    hint: 'A wide version of the logo without the tagline, shown top-left in the menu (about 28 px high). Without it the logo is used.',
    accept: 'image/png',
    readable: false,
  },
  {
    key: 'signature_path',
    greyKey: 'signature_grey_path',
    label: 'Authorised signature (with company stamp)',
    hint: 'May be one combined image. Composited server-side after a signing PIN; never sent to a browser.',
    plain: 'One image with the signature and the stamp. It is put on a document only after the signing PIN is entered.',
    accept: 'image/png',
    readable: false,
  },
  {
    key: 'stamp_path',
    greyKey: 'stamp_grey_path',
    label: 'Company stamp (separate)',
    hint: 'Only needed if the stamp is not already part of the signature image.',
    accept: 'image/png',
    readable: false,
  },
  {
    key: 'surrender_stamp_path',
    greyKey: 'surrender_stamp_grey_path',
    label: 'Surrender stamp',
    hint: 'Only for a Surrender BL.',
    accept: 'image/png',
    readable: false,
  },
]

const ADDRESS_FIELDS: { key: string; label: string }[] = [
  { key: 'corporate_address', label: 'Corporate address' },
  { key: 'gst_address', label: 'GST address' },
]

/** 138: the tax and registration details, on the same one Company page at RKS (the columns already exist in company_settings). */
const TAX_FIELDS: { key: string; label: string }[] = [
  { key: 'gstin', label: 'GSTIN' },
  { key: 'pan', label: 'PAN' },
  { key: 'cin', label: 'CIN' },
  { key: 'tan', label: 'TAN' },
  { key: 'state', label: 'State' },
  { key: 'state_code', label: 'State code' },
]

const TEXT_FIELDS: { key: string; label: string }[] = [
  { key: 'legal_name', label: 'Legal name' },
  { key: 'principal_name', label: 'Principal name (CRO, Off Loading)' },
  { key: 'tagline', label: 'Tagline' },
  { key: 'mto_registration', label: 'MTO registration' },
  { key: 'tel', label: 'Telephone' },
  { key: 'email', label: 'Email' },
  { key: 'website', label: 'Website' },
  { key: 'place_of_issue', label: 'Place of issue' },
]

/**
 * Black-and-white copy of an uploaded stamp, for Scan Copy mode.
 *
 * Done here rather than at render time because desaturating a signature on
 * the fly produces a muddy grey that reproduces badly on a scan or fax --
 * which is exactly what Scan Copy exists for. Alpha is carried through
 * untouched so the stamp overlays the form.
 */
/**
 * Writes an asset under a fresh, unique name and returns the path.
 *
 * Not upsert, and not delete-then-write either. Supabase Storage has to look
 * an object up before it can overwrite OR delete it, and the stamps have no
 * read policy at all -- that is precisely what makes them write-only. So an
 * upsert is refused as an RLS violation, and a remove() silently matches
 * nothing and reports success, which would have made "Replace" fail on the
 * second upload while appearing to work.
 *
 * Writing a new object each time sidesteps the lookup entirely: the settings
 * row points at the newest file and the previous one is simply unreferenced.
 * Superseded files are left in the bucket rather than granting read access
 * to a signature in order to tidy up.
 */
async function putAsset(prefix: string, body: Blob, contentType: string): Promise<string> {
  const path = prefix + '-' + Date.now() + '.png'
  const { error } = await supabase.storage
    .from('company-assets')
    .upload(path, body, { contentType, upsert: false })
  if (error) throw new Error(error.message)
  return path
}

async function toGreyscale(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not process the image')
  ctx.drawImage(bitmap, 0, 0)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    // Rec. 601 luma, which keeps ink dark rather than washing it out.
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    d[i] = d[i + 1] = d[i + 2] = y
  }
  ctx.putImageData(img, 0, 0)
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Greyscale failed'))), 'image/png'),
  )
}

export function CompanySettingsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? user?.role) === 'admin'
  const rks = useRksLook()
  const kind = useCompanyKind()

  const [settings, setSettings] = useState<Settings | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})

  const load = useCallback(async () => {
    const { data } = await supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).limit(1).maybeSingle()
    setSettings((data as Settings) ?? null)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const upload = async (slot: AssetSlot, file: File) => {
    if (!settings) return
    setBusyKey(slot.key)
    setError(null)
    setNote(null)
    try {
      const tenantId = String(settings.tenant_id)
      // The name keeps its slot prefix so the backside read policy
      // (bl-backside*) still matches, with a timestamp making each upload a
      // distinct object -- see putAsset.
      const prefix = tenantId + '/' + (slot.namePrefix ?? slot.key.replace('_path', '').replace(/_/g, '-'))
      const path = await putAsset(prefix, file, file.type)

      const patch: Record<string, string> = { [slot.key]: path }

      if (slot.greyKey) {
        // Desaturate the colour channels and keep the alpha, so the stamp
        // still sits over the form instead of printing on a white box.
        const grey = await toGreyscale(file)
        patch[slot.greyKey] = await putAsset(prefix + '-grey', grey, 'image/png')
      }

      const { error: setErr } = await supabase
        .from('company_settings')
        .update(patch)
        .eq('tenant_id', tenantId)
      if (setErr) throw new Error(setErr.message)

      if (slot.key === 'brand_mark_path' || slot.key === 'logo_path') forgetBrand(tenantId)
      setNote(slot.label + ' uploaded.' + (slot.key === 'brand_mark_path' || slot.key === 'logo_path' ? ' Reload the page to see it in the menu.' : ''))
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed')
    }
    setBusyKey(null)
  }

  const saveText = async (key: string, value: string) => {
    if (!settings) return
    if (String(settings[key] ?? '') === value) return
    if (key === 'gstin' || key === 'pan') {
      const g = key === 'gstin' ? value : String(settings.gstin ?? '')
      const problem = gstinProblem(g, key === 'pan' ? value : String(settings.pan ?? ''))
      if (problem) throw new Error(problem)
      value = value.trim().toUpperCase()
    }
    setError(null)
    // Dec 17: changes wait for the Save bar, which shows "Saved at" or the reason (a bad GSTIN, no access).
    const res = await supabase
      .from('company_settings')
      .update({ [key]: value })
      .eq('tenant_id', String(settings.tenant_id))
      .select('tenant_id')
    if (res.error) throw new Error(res.error.message)
    if (!res.data || res.data.length === 0) throw new Error('you do not have access to change this.')
    await load()
  }

  if (!settings) {
    return <Card className="p-4 text-sm text-muted">Loading company settings…</Card>
  }

  return (
    <SaveScope className="space-y-5">
      {/* 20 Dec (page plan): at RKS this is Settings > Company; shown there without the Master Data link and page title */}
      {!embedded && <div>
        <Link
          to="/master"
          className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
        >
          <ArrowLeft size={14} /> Master Data
        </Link>
        <h1 className="mt-1 text-2xl font-bold">{rks ? 'Company' : 'Company settings'}</h1>
        <p className="text-sm text-muted">
          {rks ? 'Everything about the company in one place: tax and registration details, the LUT number, invoice details, addresses and the artwork every document prints. Admin only.' : 'The text and artwork every generated document prints. Admin only.'}
        </p>
      </div>}

      {error && (
        <p className="rounded-btn border border-border bg-surface p-2 text-sm text-danger">{error}</p>
      )}
      {note && (
        <p className="rounded-btn border border-border bg-surface p-2 text-sm text-success">
          {note}
        </p>
      )}

      <Card className="space-y-4 p-4">
        <h2 className="font-display text-sm">Document artwork</h2>
        <div className="space-y-3">
          {ASSETS.filter((slot) => (kind !== 'rks' || slot.key !== 'brand_mark_path') && (kind !== 'kinetic' || slot.key !== 'bl_backside_path')).map((slot) => { // RKS has no side menu since 21 Dec
            const current = settings[slot.key]
            return (
              <div
                key={slot.key}
                className="flex flex-wrap items-center gap-3 border-b border-line pb-3 last:border-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-medium">
                    {slot.label}
                    {current ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                        <Check size={13} /> uploaded
                      </span>
                    ) : (
                      <span className="text-xs text-amber-700">not uploaded</span>
                    )}
                    {!slot.readable && (
                      <span
                        className="inline-flex items-center gap-1 text-xs text-muted"
                        title={kind === 'rks' ? 'You can replace this file, but nobody can open or download it from here' : 'Write-only: can be uploaded, never read back by any browser'}
                      >
                        <Lock size={12} /> {kind === 'rks' ? 'kept locked' : 'write-only'}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted">{(kind === 'rks' && slot.plain) || slot.hint}</p>
                </div>

                <input
                  id={'file-' + slot.key}
                  ref={(el) => {
                    inputs.current[slot.key] = el
                  }}
                  type="file"
                  accept={slot.accept}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) upload(slot, file)
                    e.target.value = ''
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!isAdmin || busyKey === slot.key}
                  onClick={() => inputs.current[slot.key]?.click()}
                >
                  <Upload size={14} />
                  {busyKey === slot.key ? 'Uploading…' : current ? 'Replace' : 'Upload'}
                </Button>
              </div>
            )
          })}
        </div>
        <p className="text-xs text-muted">
          PNG or JPEG, up to 5 MB. A multi-page or vector original should be
          exported to a single image first — {kind === 'rks' ? 'a PDF cannot be used here.' : 'documents embed images, not PDFs.'}
        </p>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-display text-sm">Printed addresses</h2>
        <p className="text-xs text-muted">
          Shared by every document — the BL and all five letters — so a change
          here lands on all of them. The same shipment printing two different
          company addresses would read as an error.
        </p>
        <div className="space-y-3">
          {ADDRESS_FIELDS.map((f) => (
            <label key={f.key} className="block space-y-1">
              <span className="block font-mono text-[10px] uppercase tracking-wide text-muted">
                {f.label}
              </span>
              <StagedTextarea
                rows={3}
                className="w-full px-3 py-2 text-sm"
                value={String(settings[f.key] ?? '')}
                label={f.label}
                disabled={!isAdmin}
                onSave={(v) => saveText(f.key, v)}
              />
            </label>
          ))}
        </div>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-display text-sm">Printed company details</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {TEXT_FIELDS.map((f) => (
            <label key={f.key} className="space-y-1">
              <span className="block font-mono text-[10px] uppercase tracking-wide text-muted">
                {f.label}
              </span>
              <StagedInput
                value={String(settings[f.key] ?? '')}
                label={f.label}
                disabled={!isAdmin}
                onSave={(v) => saveText(f.key, v)}
              />
            </label>
          ))}
        </div>
      </Card>

      {kind === 'kinetic' && <KlBackside tenantId={String(settings.tenant_id)} disabled={!isAdmin} />}
      {kind === 'kinetic' && <MtoDates tenantId={String(settings.tenant_id)} disabled={!isAdmin} />}

      {rks && (
        <Card className="space-y-4 p-4">
          <h2 className="font-display text-sm">Tax and registration</h2>
          <p className="text-xs text-muted">Printed on invoices. The GSTIN is checked when you leave the box: 15 characters, a valid state code and the PAN inside it.</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TAX_FIELDS.map((f) => (
              <label key={f.key} className="space-y-1">
                <span className="block font-mono text-[10px] uppercase tracking-wide text-muted">{f.label}</span>
                {f.key === 'state'
                  ? <StagedState value={String(settings.state ?? '')} disabled={!isAdmin} onSave={(v) => saveText('state', v)} />
                  : <StagedInput value={String(settings[f.key] ?? '')} label={f.label} disabled={!isAdmin} onSave={(v) => saveText(f.key, v)} />}
              </label>
            ))}
          </div>
        </Card>
      )}
      {/* 138: the LUT number, invoice address, bank and terms, on the same page at RKS (Admin saves; others ask for approval as before) */}
      {rks && isAdmin && <InvoiceIdentitySection />}
    </SaveScope>
  )
}

/**
 * Kinetic: the page that prints on the back of every BL except a Draft (SQL 3503). The owner's own PDF is part of the ERP; another PDF can be put
 * in its place. The file is kept exactly as uploaded, with its fingerprint, and is copied into each BL unchanged (lib/pdf/blPdf).
 */
function KlBackside({ tenantId, disabled }: { tenantId: string; disabled: boolean }) {
  const [own, setOwn] = useState<KlBacksideFile | null | undefined>(undefined), [picked, setPicked] = useState<File | null>(null)
  const [seen, setSeen] = useState<Blob | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [say, setSay] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('company_settings').select('kl_bl_backside_path, kl_bl_backside_sha256').eq('tenant_id', tenantId).maybeSingle()
    const d = data as { kl_bl_backside_path: string | null; kl_bl_backside_sha256: string | null } | null
    if (!error) setOwn(d?.kl_bl_backside_path && d.kl_bl_backside_sha256 ? { path: d.kl_bl_backside_path, sha256: d.kl_bl_backside_sha256 } : null)
  }, [tenantId])
  useEffect(() => { void load() }, [load])
  if (own === undefined) return null
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(''); setSay(''); try { await f() } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work. Try again.') } setBusy(false) }
  const point = async (to: KlBacksideFile | null) => {
    const { data, error } = await supabase.from('company_settings').update({ kl_bl_backside_path: to?.path ?? null, kl_bl_backside_sha256: to?.sha256 ?? null }).eq('tenant_id', tenantId).select('tenant_id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new Error('You do not have access to change this.')
    await load()
  }
  const pick = (file: File) => run(async () => {
    const { PDFDocument } = await import('pdf-lib')
    const doc = await PDFDocument.load(await file.arrayBuffer()).catch(() => null)
    if (!doc) throw new Error('This file is not a PDF that can be read. Choose a PDF without a password.')
    if (doc.getPageCount() !== 1) throw new Error(`This PDF has ${doc.getPageCount()} pages. The backside is one page.`)
    if (file.size > 5 * 1024 * 1024) throw new Error('This file is over 5 MB.')
    setPicked(file)
  })
  const replace = () => run(async () => {
    const bytes = await picked!.arrayBuffer(), path = `${tenantId}/bl-backside-kl-${Date.now()}.pdf`
    const { error } = await supabase.storage.from('company-assets').upload(path, new Blob([bytes], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false })
    if (error) throw new Error(error.message)
    await point({ path, sha256: await sha256Of(bytes) })
    setPicked(null); setSay('Replaced. BLs issued from now on print this page.')
  })
  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-display text-sm">BL backside</h2>
      <p className="text-xs text-muted">The last page of every BL except a Draft, copied in exactly as the file is. {own ? 'A page uploaded here is in use.' : 'The page given on 26 Dec 2026 is in use.'} BLs already issued keep the page they were issued with.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => setSeen(await klBacksideBlob(own ?? undefined)))}>View</Button>
        <Button size="sm" variant="ghost" disabled={disabled || busy} onClick={() => input.current?.click()}><Upload size={14} aria-hidden="true" /> Replace</Button>
        {own && <Button size="sm" variant="ghost" disabled={disabled || busy} onClick={() => void run(async () => { await point(null); setSay('The page given on 26 Dec 2026 is back in use.') })}>Use the first page again</Button>}
        <input ref={input} type="file" accept="application/pdf" className="hidden" aria-label="A one-page PDF for the BL backside" data-testid="kl-backside-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = '' }} />
      </div>
      <p role="status" className="text-[13px] text-text-2 empty:hidden">{say}</p>
      {err && !picked && <p role="alert" className="text-[13px] text-danger">{err}</p>}
      <BlPop open={!!seen} onClose={() => setSeen(null)} wide title="BL backside"><PdfPages blob={seen} name="the BL backside" className="h-[70vh]" /></BlPop>
      <BlPop open={!!picked} onClose={() => { if (!busy) setPicked(null) }} wide title="Replace the BL backside" subtitle="It prints on every BL issued from now on, except a Draft" footer={<>
        <button type="button" className="blm-btn" disabled={busy} onClick={() => setPicked(null)}>Cancel</button><button type="button" className="blm-btn is-main" disabled={busy} onClick={() => void replace()}>{busy ? 'One moment…' : 'Use this page'}</button></>}>
        <PdfPages blob={picked} name="the new backside" className="h-[60vh]" />
        {err && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}
      </BlPop>
    </Card>
  )
}

/** Kinetic: until when the MTO certificate and its insurance are valid (SQL 3501). Admins are reminded 90 and 30 days before; after the date no House BL is issued. */
function MtoDates({ tenantId, disabled }: { tenantId: string; disabled: boolean }) {
  const [v, setV] = useState<{ mto_valid_till: string | null; mto_insurance_till: string | null } | null>(null)
  const load = useCallback(async () => { const { data } = await supabase.from('company_settings').select('mto_valid_till, mto_insurance_till').eq('tenant_id', tenantId).maybeSingle(); setV(data as typeof v) }, [tenantId])
  useEffect(() => { void load() }, [load])
  if (!v) return null
  const save = async (key: 'mto_valid_till' | 'mto_insurance_till', d: string) => {
    const { data, error } = await supabase.from('company_settings').update({ [key]: d || null }).eq('tenant_id', tenantId).select('tenant_id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new Error('you do not have access to change this.')
    await load()
  }
  return (
    <Card className="space-y-4 p-4">
      <h2 className="font-display text-sm">MTO papers</h2>
      <p className="text-xs text-muted">Admins are reminded 90 and 30 days before each date. After it, no House BL is issued until the new date is saved here; an Admin can pass one BL with a reason. An empty date only brings a reminder once a month.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <StagedDate label="MTO certificate valid till" value={v.mto_valid_till ?? ''} disabled={disabled} onSave={(d) => save('mto_valid_till', d)} />
        <StagedDate label="MTO insurance valid till" value={v.mto_insurance_till ?? ''} disabled={disabled} onSave={(d) => save('mto_insurance_till', d)} />
      </div>
    </Card>
  )
}
function StagedDate({ label, value, disabled, onSave }: { label: string; value: string; disabled: boolean; onSave: (v: string) => unknown }) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label, onSave, disabled }), id = useId(), [bad, setBad] = useState(false)
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] text-text-2">{label}</label>
      <DateInput id={id} value={draft} disabled={disabled} onChange={(d) => { setDraft(d); if (!scoped) void onSave(d) }} onBad={setBad} aria-describedby={`${id}-n`} className={scoped && dirty ? 'rounded-btn ring-1 ring-accent-orange' : ''} inputClassName="rounded-btn border border-line bg-surface px-3.5 py-2.5 text-sm text-heading" />
      <p id={`${id}-n`} className={`mt-1 text-[12px] ${bad ? 'text-danger' : 'text-muted'}`}>{bad ? 'Type the date as DD/MM/YYYY' : value ? '' : 'Not saved yet'}</p>
    </div>
  )
}

/** The company state dropdown, kept as an unsaved change until the Save bar (Dec 17). */
function StagedState({ value, disabled, onSave }: { value: string; disabled?: boolean; onSave: (v: string) => unknown }) {
  const { draft, setDraft, dirty, scoped } = useStaged({ value, label: 'State', onSave, disabled })
  return (
    <div className={scoped && dirty ? 'rounded-btn ring-1 ring-accent-orange' : ''} title={scoped && dirty ? 'Not saved yet: press Save' : undefined}>
      <StateSelect country="India" value={draft} disabled={disabled} onChange={(v) => { setDraft(v); if (!scoped) void onSave(v) }} />
    </div>
  )
}
