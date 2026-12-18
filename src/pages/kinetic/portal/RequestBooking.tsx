import { useEffect, useMemo, useState } from 'react'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { DateInput } from '../../../components/ui/DateInput'
import { HsCodesField } from '../../../components/ff/HsCodesField'
import { supabase } from '../../../lib/supabaseClient'
import { fmtDate } from '../../../lib/dates'
import { call } from './klPortal'
import { Field, INPUT, Msg, Note, Title } from './PortalBits'
import { loadSavedParties, loadPortalTenant, newThread, requestFileProblem, REQUEST_FILE_TYPES, type SavedParty } from '../../../components/portalShell/portalApi'

/**
 * Request a booking for the Kinetic customer portal (pack KC04, /request; SQL 1010 kl_portal_request_booking).
 * No prices anywhere: the request goes to Kinetic sales, who confirm it with a booking number. kl_portal_clean drops any
 * payload key that names a price, so the keys here stay plain. Hazardous cargo needs the MSDS and the DG declaration:
 * after the request is in, both go to Kinetic as one request thread with the files (SQL 1203), which staff see under
 * Portal requests. Save draft keeps the form on this device only (files are not kept).
 */
const BOX_TYPES = ['20GP', '40GP', '40HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR']
const boxLabel = (t: string) => `${t.slice(0, 2)}' ${t.slice(2)}`

/** The short form on My bookings (P01). The full page with routes, HS code, hazardous papers and a summary is RequestBookingPage. */
export function RequestBooking({ onSent }: { onSent: () => void }) {
  const blank = { pol: '', pod: '', qty: '1', type: '20GP', commodity: '', ready: '', weight: '', haz: false, ref: '', shipper: '', consignee: '', notify: '' }
  const [f, setF] = useState(blank)
  const [msg, setMsg] = useState({ text: '', ok: false })
  // Saved parties (Profile, 1209) fill the parties as text the customer can still edit (portal pack KC04).
  const [parties, setParties] = useState<SavedParty[]>([])
  useEffect(() => { void loadSavedParties().then(setParties, () => setParties([])) }, [])
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const send = async () => {
    if (!f.pol.trim() || !f.pod.trim() || !f.commodity.trim() || !f.ready || Number(f.qty) < 1) { setMsg({ text: 'Fill in the fields marked *.', ok: false }); return }
    const e = await call('kl_portal_request_booking', { p_payload: {
      direction: 'Export', pol: f.pol.trim(), pod: f.pod.trim(), containerQty: String(Number(f.qty)), containerType: f.type, commodity: f.commodity.trim(),
      readyDate: f.ready, weightPerBoxKg: f.weight ? String(Number(f.weight)) : '', hazardous: f.haz, customerReference: f.ref.trim() || null,
      shipper: f.shipper.trim() || null, consignee: f.consignee.trim() || null, notifyParty: f.notify.trim() || null } })
    if (e) { setMsg({ text: e, ok: false }); return }
    setMsg({ text: 'Sent. Kinetic confirms it with a booking number.', ok: true })
    setF(blank)
    onSent()
  }
  return (
    <Card className="space-y-3 p-4">
      <Title>Request a booking</Title>
      <p className="-mt-2 text-fs-caption text-text-muted">Kinetic confirms it with a booking number</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Load port" required><input className={INPUT} value={f.pol} onChange={(e) => set('pol', e.target.value)} placeholder="Nhava Sheva" /></Field>
        <Field label="Discharge port" required><input className={INPUT} value={f.pod} onChange={(e) => set('pod', e.target.value)} placeholder="Jebel Ali" /></Field>
        <Field label="Boxes" required><input className={INPUT} inputMode="numeric" value={f.qty} onChange={(e) => set('qty', e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Type" required><select className={INPUT} value={f.type} onChange={(e) => set('type', e.target.value)}>{BOX_TYPES.map((t) => <option key={t} value={t}>{boxLabel(t)}</option>)}</select></Field>
      </div>
      <Field label="Cargo" required><input className={INPUT} value={f.commodity} onChange={(e) => set('commodity', e.target.value)} placeholder="Ceramic floor tiles, palletised" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ready to load" required><DateInput value={f.ready} onChange={(v) => set('ready', v)} aria-label="Ready to load" /></Field>
        <Field label="Weight per box (kg)"><input className={INPUT} inputMode="numeric" value={f.weight} onChange={(e) => set('weight', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
      </div>
      <PartyField label="Shipper" role="Shipper" parties={parties} value={f.shipper} onChange={(v) => set('shipper', v)} />
      <PartyField label="Consignee" role="Consignee" parties={parties} value={f.consignee} onChange={(v) => set('consignee', v)} />
      <PartyField label="Notify party" role="Notify party" parties={parties} value={f.notify} onChange={(v) => set('notify', v)} />
      <Field label="Your reference"><input className={INPUT} value={f.ref} onChange={(e) => set('ref', e.target.value)} /></Field>
      <label className="flex items-center gap-2 text-fs-body text-text"><input type="checkbox" checked={f.haz} onChange={(e) => set('haz', e.target.checked)} /> Hazardous cargo (MSDS needed)</label>
      <Note>No prices are shown here. Your quote comes from Kinetic sales; the request goes to them for approval.</Note>
      <Msg text={msg.text} ok={msg.ok} />
      <div className="flex justify-end"><Button onClick={send}>Send request</Button></div>
    </Card>
  )
}

/** One party on the request: pick a saved party of that role (or any saved party) to fill the name and address, then edit freely. */
export function PartyField({ label, role, parties, value, onChange }: { label: string; role: string; parties: SavedParty[]; value: string; onChange: (v: string) => void }) {
  const list = [...parties.filter((p) => p.role === role), ...parties.filter((p) => p.role !== role)]
  const fill = (id: string) => { const p = parties.find((x) => x.id === id); if (p) onChange([p.name, p.address].filter(Boolean).join('\n')) }
  return (
    <Field label={label} hint={parties.length ? undefined : 'Save parties under Profile to pick them here.'}>
      <div className="space-y-2">
        {list.length > 0 && (
          <select className={INPUT} value="" onChange={(e) => fill(e.target.value)} aria-label={`Saved ${label.toLowerCase()}`}>
            <option value="">Pick a saved party…</option>
            {list.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role !== role ? ` (${p.role.toLowerCase()})` : ''}</option>)}
          </select>
        )}
        <textarea className={INPUT} rows={2} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Name and address" />
      </div>
    </Field>
  )
}


const DRAFT_KEY = 'kl-portal-booking-draft'
interface Form {
  direction: 'Export' | 'Import'; service: 'NVOCC' | 'Forwarding'; pol: string; pod: string; stuffing: string; ready: string
  type: string; qty: string; weight: string; commodity: string; hs: string; haz: boolean; clean: boolean
  shipper: string; consignee: string; notify: string; ref: string
}
const BLANK: Form = {
  direction: 'Export', service: 'NVOCC', pol: '', pod: '', stuffing: '', ready: '', type: '20GP', qty: '1', weight: '', commodity: '', hs: '',
  haz: false, clean: false, shipper: '', consignee: '', notify: '', ref: '',
}
function readDraft(): Form | null {
  try { const raw = localStorage.getItem(DRAFT_KEY); return raw ? { ...BLANK, ...(JSON.parse(raw) as Partial<Form>) } : null } catch { return null }
}

/** Port names from the port list as the customer types; any name can still be typed. */
function PortInput({ id, value, onChange, placeholder }: { id: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  const [hits, setHits] = useState<string[]>([])
  useEffect(() => {
    const q = value.trim().replace(/[%_,()]/g, ' ')
    if (q.length < 2) { setHits([]); return }
    let live = true
    const t = setTimeout(() => {
      void supabase.from('sea_ports').select('name, country').ilike('name', `${q}%`).order('name').limit(8)
        .then(({ data }) => { if (live) setHits([...new Set(((data ?? []) as { name: string; country: string | null }[]).map((p) => p.name))]) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [value])
  return (
    <>
      <input className={INPUT} list={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" />
      <datalist id={id}>{hits.map((h) => <option key={h} value={h} />)}</datalist>
    </>
  )
}

function FileSlot({ label, file, onChange }: { label: string; file: File | null; onChange: (f: File | null) => void }) {
  const [problem, setProblem] = useState('')
  return (
    <Field label={label} required>
      <div className="flex flex-wrap items-center gap-2">
        <input type="file" accept={REQUEST_FILE_TYPES.join(',')} aria-label={label} className="text-fs-caption"
          onChange={(e) => { const f = e.target.files?.[0] ?? null; const bad = f ? requestFileProblem(f) : ''; setProblem(bad ?? ''); onChange(bad ? null : f) }} />
        {file && <span className="text-fs-caption text-text-muted">{file.name}</span>}
      </div>
      {problem && <p className="mt-1 text-fs-caption text-chip-hold-fg" role="alert">{problem}</p>}
    </Field>
  )
}

function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: T[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-input border border-border bg-surface p-0.5">
      {options.map((o) => (
        <button key={o} type="button" role="radio" aria-checked={o === value} onClick={() => onChange(o)}
          className={`rounded-input px-3 py-1.5 text-fs-body ${o === value ? 'bg-accent text-white' : 'text-text-2'}`}>{o === 'Forwarding' ? 'Freight forwarding' : o}</button>
      ))}
    </div>
  )
}

/** KC04: the full Request a booking page. `onDone` leaves the page after a request is sent. */
export function RequestBookingPage({ onSent, onDone }: { onSent: () => void; onDone: () => void }) {
  const saved = useMemo(readDraft, [])
  const [f, setF] = useState<Form>(saved ?? BLANK)
  const [msds, setMsds] = useState<File | null>(null)
  const [dg, setDg] = useState<File | null>(null)
  const [parties, setParties] = useState<SavedParty[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState({ text: saved ? 'Your saved draft is back. Files are not kept in a draft, so add them again.' : '', ok: true })
  const [sent, setSent] = useState<string | null>(null)
  useEffect(() => { void loadSavedParties().then(setParties, () => setParties([])) }, [])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const qty = Number(f.qty) || 0
  const missing = [
    !f.pol.trim() && 'load port', !f.pod.trim() && 'discharge port', !f.ready && 'cargo ready date', qty < 1 && 'how many boxes',
    !f.commodity.trim() && 'commodity', f.haz && !msds && 'MSDS', f.haz && !dg && 'DG declaration',
  ].filter(Boolean) as string[]

  const saveDraft = () => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(f)); setMsg({ text: 'Draft saved on this device. Files are not kept in a draft.', ok: true }) }
    catch { setMsg({ text: 'Could not save the draft on this device.', ok: false }) }
  }
  const clearDraft = () => { try { localStorage.removeItem(DRAFT_KEY) } catch { /* nothing kept */ } }

  const send = async () => {
    if (missing.length) { setMsg({ text: `Still needed: ${missing.join(', ')}.`, ok: false }); return }
    setBusy(true); setMsg({ text: '', ok: true })
    const extras = [
      `Service: ${f.service === 'NVOCC' ? 'NVOCC' : 'Freight forwarding'}`,
      f.stuffing.trim() && `Place of stuffing: ${f.stuffing.trim()}`,
      f.hs.trim() && `HS code: ${f.hs.trim()}`,
      f.clean && 'Clean box needed',
      f.haz && 'Hazardous cargo: MSDS and DG declaration sent under Requests',
    ].filter(Boolean).join('. ')
    const e = await call('kl_portal_request_booking', { p_payload: {
      direction: f.direction, service: f.service, pol: f.pol.trim(), pod: f.pod.trim(), placeOfStuffing: f.stuffing.trim() || null, readyDate: f.ready,
      containerQty: String(qty), containerType: f.type, weightPerBoxKg: f.weight ? String(Number(f.weight)) : '', commodity: f.commodity.trim(),
      hsCode: f.hs.trim() || null, hazardous: f.haz, cleanBox: f.clean, customerReference: f.ref.trim() || null,
      shipper: f.shipper.trim() || null, consignee: f.consignee.trim() || null, notifyParty: f.notify.trim() || null, remarks: extras,
    } })
    if (e) { setBusy(false); setMsg({ text: e, ok: false }); return }
    let papers = ''
    if (f.haz && msds && dg) {
      try {
        const tenant = await loadPortalTenant()
        if (!tenant) throw new Error('no company')
        await newThread(tenant, '', `Hazardous papers: ${qty} x ${f.type}, ${f.pol.trim()} to ${f.pod.trim()}`,
          `MSDS and DG declaration for my booking request (${f.commodity.trim()}${f.ref.trim() ? `, our reference ${f.ref.trim()}` : ''}).`, [msds, dg])
      } catch (err) {
        papers = ` The hazardous papers did not go through (${err instanceof Error ? err.message : 'unknown problem'}). Please send them under Requests.`
      }
    }
    clearDraft(); setBusy(false); onSent()
    setSent(`Sent. Kinetic checks space and confirms it with a booking number.${papers}`)
  }

  if (sent) {
    return (
      <Card className="max-w-2xl space-y-3 p-5">
        <Title>Request sent</Title>
        <Msg text={sent} ok={!sent.includes('did not go through')} />
        <div className="flex gap-2"><Button onClick={onDone}>Back to my bookings</Button><Button variant="secondary" onClick={() => { setSent(null); setF(BLANK); setMsds(null); setDg(null); setMsg({ text: '', ok: true }) }}>Request another</Button></div>
      </Card>
    )
  }
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-text">Request a booking</h1>
        <p className="text-fs-body text-text-muted">Tell us the route, boxes and cargo. Kinetic confirms it with a booking number. No prices are shown here.</p>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <Title>Route and dates</Title>
            <div className="flex flex-wrap gap-3">
              <Toggle label="Direction" value={f.direction} options={['Export', 'Import']} onChange={(v) => set('direction', v)} />
              <Toggle label="Service" value={f.service} options={['NVOCC', 'Forwarding']} onChange={(v) => set('service', v)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Load port" required><PortInput id="kc04-pol" value={f.pol} onChange={(v) => set('pol', v)} placeholder="Nhava Sheva" /></Field>
              <Field label="Discharge port" required><PortInput id="kc04-pod" value={f.pod} onChange={(v) => set('pod', v)} placeholder="Jebel Ali" /></Field>
              <Field label="Place of stuffing"><input className={INPUT} value={f.stuffing} onChange={(e) => set('stuffing', e.target.value)} placeholder="Factory, CFS or dock" /></Field>
              <Field label="Cargo ready on" required><DateInput value={f.ready} onChange={(v) => set('ready', v)} aria-label="Cargo ready on" /></Field>
            </div>
          </Card>
          <Card className="space-y-3 p-4">
            <Title>Boxes and cargo</Title>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Box type" required><select className={INPUT} value={f.type} onChange={(e) => set('type', e.target.value)}>{BOX_TYPES.map((t) => <option key={t} value={t}>{boxLabel(t)}</option>)}</select></Field>
              <Field label="How many" required><input className={INPUT} inputMode="numeric" value={f.qty} onChange={(e) => set('qty', e.target.value.replace(/\D/g, '').slice(0, 3))} /></Field>
              <Field label="Weight per box (kg)"><input className={INPUT} inputMode="decimal" value={f.weight} onChange={(e) => set('weight', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
            </div>
            <Field label="Commodity" required><input className={INPUT} value={f.commodity} maxLength={200} onChange={(e) => set('commodity', e.target.value)} placeholder="Ceramic floor tiles, palletised" /></Field>
            <Field label="HS code"><HsCodesField value={f.hs} onChange={(v) => set('hs', v)} /></Field>
            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2 text-fs-body text-text"><input type="checkbox" checked={f.haz} onChange={(e) => set('haz', e.target.checked)} /> Hazardous cargo</label>
              <label className="flex items-center gap-2 text-fs-body text-text"><input type="checkbox" checked={f.clean} onChange={(e) => set('clean', e.target.checked)} /> Clean box needed (food grade)</label>
            </div>
            {f.haz && (
              <div className="space-y-3 rounded-card border border-chip-customs-fg/30 bg-surface-head p-3">
                <p className="text-fs-caption text-text-2">Hazardous cargo needs both papers before we can send the request.</p>
                <FileSlot label="MSDS" file={msds} onChange={setMsds} />
                <FileSlot label="DG declaration" file={dg} onChange={setDg} />
              </div>
            )}
          </Card>
          <Card className="space-y-3 p-4">
            <Title>Parties</Title>
            <PartyField label="Shipper" role="Shipper" parties={parties} value={f.shipper} onChange={(v) => set('shipper', v)} />
            <PartyField label="Consignee" role="Consignee" parties={parties} value={f.consignee} onChange={(v) => set('consignee', v)} />
            <PartyField label="Notify party" role="Notify party" parties={parties} value={f.notify} onChange={(v) => set('notify', v)} />
            <Field label="Your own reference"><input className={INPUT} value={f.ref} maxLength={60} onChange={(e) => set('ref', e.target.value)} placeholder="PO or job number" /></Field>
          </Card>
        </div>
        <div className="space-y-4 xl:sticky xl:top-4 xl:self-start">
          <Card className="space-y-3 p-4">
            <Title>Summary</Title>
            <dl className="space-y-1.5 text-fs-body">
              {([
                ['Direction', `${f.direction} · ${f.service === 'NVOCC' ? 'NVOCC' : 'Freight forwarding'}`],
                ['Route', f.pol || f.pod ? `${f.pol || '?'} to ${f.pod || '?'}` : ''],
                ['Ready on', f.ready ? fmtDate(f.ready) : ''],
                ['Boxes', qty ? `${qty} x ${boxLabel(f.type)}${f.weight ? `, ${f.weight} kg each` : ''}` : ''],
                ['Cargo', [f.commodity.trim(), f.hs.trim() && `HS ${f.hs.trim()}`].filter(Boolean).join(' · ')],
                ['Special', [f.haz && 'Hazardous', f.clean && 'Clean box'].filter(Boolean).join(', ') || 'None'],
              ] as const).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-text-muted">{k}</dt><dd className="text-right text-text">{v || <span className="text-text-muted">—</span>}</dd></div>
              ))}
            </dl>
            <div className="border-t border-border pt-3">
              <p className="text-fs-caption font-semibold text-text-2">What happens next</p>
              <ol className="mt-1 list-decimal space-y-1 pl-4 text-fs-caption text-text-2">
                <li>Kinetic checks space on a sailing and confirms with a booking number.</li>
                <li>You get an alert, and the booking shows under My bookings.</li>
                <li>Changes after that go through Requests.</li>
              </ol>
            </div>
            <Note>No prices are shown here. Your quote comes from Kinetic sales.</Note>
            <Msg text={msg.text} ok={msg.ok} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={saveDraft} disabled={busy}>Save draft</Button>
              <Button onClick={() => void send()} disabled={busy}>{busy ? 'Sending…' : 'Send request'}</Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
