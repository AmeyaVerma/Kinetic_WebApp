import { useCallback, useEffect, useState } from 'react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { TextInput } from '../components/ui/Field'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { forgetKycCache } from '../lib/staffKyc'
import { useFfKind } from '../lib/company'
import { askText } from '../components/ui/askText'
import { MTick } from '../components/ui/motionKit'
import { motionOn } from '../lib/motionKit'
import { KycProgress } from '../components/kyc/KycProgress'

/**
 * The only screen a Pending KYC or Rejected employee sees. They give their PAN and Aadhaar numbers (only the last four Aadhaar digits are ever shown
 * or kept), upload the documents, and submit. The database refuses everything else for them until an Admin approves.
 */
const SLOTS: [string, string, boolean][] = [['PAN', 'PAN card', true], ['AADHAAR', 'Aadhaar card', true], ['ADDRESS', 'Address proof', true], ['PHOTO', 'Passport-size photo', true], ['OFFER_LETTER', 'Signed offer letter', true], ['ID_PROOF', 'Other ID (passport or licence)', false]]
interface Kyc { status: string; pan: string | null; aadhaar_last4: string | null; reject_reason: string | null }
/** 1015 (RKS): my own request to replace or remove a document, waiting for an Admin (none before 1015 is applied). */
interface Change { id: string; slot: string; action: 'replace' | 'remove'; status: string; reject_reason: string | null; decided_at: string | null }

/** Siddharth 35: `inApp` shows the same form as a normal page inside the app (My KYC), for staff who keep working while they upload. */
export function KycScreen({ onSignOut, inApp = false }: { onSignOut?: () => void; inApp?: boolean }) {
  const me = useAuthStore((s) => s.profile)
  // Ameya 14 Dec, RKS only: uploading needs no approval (Submit completes the KYC at once); replacing or removing a document
  // already on an approved KYC is asked of an Admin (migration 1015). Kinetic and Fedrex keep "Submit for approval".
  const rks = useFfKind() === 'rks' // KR4: RKS and Kinetic (no KYC approval; changes via Admin, SQL 1268)
  const [changes, setChanges] = useState<Change[]>([])
  const [kyc, setKyc] = useState<Kyc | null>(null)
  const [slots, setSlots] = useState<Set<string>>(new Set())
  const [pan, setPan] = useState('')
  const [aadhaar, setAadhaar] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('employee_kyc').select('id, status, pan, aadhaar_last4, reject_reason').maybeSingle()
    setKyc((data as Kyc | null) ?? { status: 'Pending', pan: null, aadhaar_last4: null, reject_reason: null })
    const { data: fs } = await supabase.from('employee_kyc_files').select('slot')
    setSlots(new Set(((fs as { slot: string }[]) ?? []).map((f) => f.slot)))
    const { data: ch, error: chErr } = await supabase.from('employee_kyc_change_requests').select('id, slot, action, status, reject_reason, decided_at').order('requested_at', { ascending: false }).limit(50)
    setChanges(chErr ? [] : ((ch as Change[] | null) ?? []))
  }, [])
  useEffect(() => { void load() }, [load])

  const locked = kyc?.status === 'Submitted' || kyc?.status === 'Approved'
  const saveDetails = async () => {
    setBusy('details'); setMsg(null)
    const { error } = await supabase.rpc('kyc_save_details', { p_pan: pan, p_aadhaar: aadhaar })
    setBusy('')
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setAadhaar(''); setMsg({ ok: true, text: 'Details saved.' }); forgetKycCache(); await load()
  }
  /** Puts the file in the person's own folder of the KYC bucket; returns its path, or null after showing why not. */
  const store = async (slot: string, file: File): Promise<string | null> => {
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { setMsg({ ok: false, text: 'Only PDF, JPG or PNG files can be uploaded.' }); return null }
    if (file.size > 10 * 1024 * 1024) { setMsg({ ok: false, text: 'A file can be at most 10 MB.' }); return null }
    const { data: tenant } = await supabase.rpc('kyc_tenant')
    const { data: u } = await supabase.auth.getUser()
    const path = `${tenant}/${u.user?.id}/${slot}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_')}`
    const up = await supabase.storage.from('kyc-files').upload(path, file, { contentType: file.type, upsert: false })
    if (up.error) { setMsg({ ok: false, text: up.error.message }); return null }
    return path
  }
  const upload = async (slot: string, file: File | undefined) => {
    if (!file) return
    setBusy(slot); setMsg(null)
    const path = await store(slot, file)
    if (!path) { setBusy(''); return }
    const { error } = await supabase.rpc('kyc_add_file', { p_slot: slot, p_path: path, p_name: file.name, p_size: file.size, p_type: file.type })
    setBusy('')
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: `${file.name} uploaded.` }); forgetKycCache(); await load()
  }
  // RKS, approved KYC: replacing or removing a document already on it waits for an Admin
  const askChange = async (slot: string, label: string, action: 'replace' | 'remove', file?: File) => {
    const reason = await askText(action === 'replace' ? `Why replace your ${label.toLowerCase()}?` : `Why remove your ${label.toLowerCase()}?`, { label: 'An Admin sees this reason and approves the change.', okLabel: 'Send to an Admin' })
    if (!reason) return
    setBusy(slot); setMsg(null)
    let path: string | null = null
    if (action === 'replace' && file) { path = await store(slot, file); if (!path) { setBusy(''); return } }
    const { error } = await supabase.rpc('kyc_request_change', { p_slot: slot, p_action: action, p_reason: reason, p_path: path, p_name: file?.name ?? null, p_size: file?.size ?? null, p_type: file?.type ?? null })
    setBusy('')
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: action === 'replace' ? `Sent to an Admin. Your ${label.toLowerCase()} changes once they approve.` : `Sent to an Admin. Your ${label.toLowerCase()} is removed once they approve.` }); await load()
  }
  const withdraw = async (id: string) => {
    setMsg(null)
    const { error } = await supabase.rpc('kyc_withdraw_change', { p_id: id })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Request taken back.' }); await load()
  }
  const submit = async () => {
    setBusy('submit'); setMsg(null)
    const { error } = await supabase.rpc('kyc_submit')
    setBusy('')
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: rks ? 'Done. Your KYC is complete.' : 'Submitted. An Admin will review it.' }); forgetKycCache(); await load()
    // RKS: the KYC is accepted at once, so a person held on this screen can go into the app now
    if (rks && !inApp) window.location.reload()
  }

  const ready = SLOTS.filter((s) => s[2]).every((s) => slots.has(s[0])) && !!kyc?.pan && !!kyc?.aadhaar_last4
  const required = SLOTS.filter((s) => s[2])
  return (
    <div className={inApp ? '' : 'flex min-h-screen items-start justify-center bg-bg p-6'}>
      <Card className="w-full max-w-2xl space-y-5 p-6">
        <div className="flex items-start justify-between gap-3">
          <div><h1 className="text-xl font-bold text-heading">{inApp ? 'My KYC' : 'Complete your KYC'}</h1><p className="mt-1 text-sm text-muted">{inApp
            ? (kyc?.status === 'Approved'
              ? (rks ? 'Your KYC is complete. To replace or remove a document, an Admin approves the change.' : 'Your KYC is approved. Nothing more to do.')
              : (rks ? 'Upload your documents here and submit. No approval is needed. You can keep using the app while you do this.' : 'Upload your documents here. You can keep using the app while you do this and while an Admin checks them.'))
            : rks ? <>Welcome{me?.name ? `, ${me.name}` : ''}. Upload your documents and submit to start using the app. No approval is needed.</>
              : <>Welcome{me?.name ? `, ${me.name}` : ''}. Until an Admin approves your KYC you can use only this screen.</>}</p></div>
          {!inApp && onSignOut && <Button size="sm" variant="ghost" onClick={onSignOut}>Sign out</Button>}
        </div>
        {kyc?.status === 'Rejected' && kyc.reject_reason && <p className="rounded-btn bg-ers px-3 py-2 text-sm text-er"><b>Your KYC was returned:</b> {kyc.reject_reason}. Upload the corrected documents and submit again.</p>}
        {kyc?.status === 'Submitted' && <p className="rounded-btn bg-ins px-3 py-2 text-sm text-in">{inApp ? 'Submitted. An Admin is reviewing it.' : 'Submitted. An Admin is reviewing it. You will get access as soon as it is approved.'}</p>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">PAN number<TextInput className="mt-1 uppercase" disabled={locked} value={pan} placeholder={kyc?.pan ?? 'ABCDE1234F'} onChange={(e) => setPan(e.target.value)} /></label>
          <label className="text-xs text-muted">Aadhaar number{kyc?.aadhaar_last4 ? ` (saved, ending ${kyc.aadhaar_last4})` : ''}<TextInput className="mt-1" disabled={locked} inputMode="numeric" autoComplete="off" value={aadhaar} placeholder={kyc?.aadhaar_last4 ? 'Type again only to change it' : '12 digits'} onChange={(e) => setAadhaar(e.target.value)} /></label>
        </div>
        {!locked && <Button size="sm" variant="secondary" disabled={busy === 'details' || !pan.trim() || !aadhaar.trim()} onClick={() => void saveDetails()}>Save details</Button>}
        <p className="text-[11px] text-muted">Only the last four digits of your Aadhaar number are kept and shown. The full number is never stored.</p>

        <div className="space-y-2">
          {/* RKS animation 58: how many of the required documents are in, as a bar that fills */}
          <KycProgress have={required.filter((s) => slots.has(s[0])).length} need={required.length} />
          {SLOTS.map(([key, label, required]) => {
            const waiting = changes.find((c) => c.slot === key && c.status === 'Pending')
            const lastNo = changes.find((c) => c.slot === key && c.status !== 'Withdrawn')
            // RKS, approved KYC: an empty slot is still a plain upload; a filled one is replaced or removed through an Admin (inside the app only)
            const viaAdmin = rks && inApp && kyc?.status === 'Approved' && slots.has(key)
            const freeUpload = !locked || (rks && kyc?.status === 'Approved' && !slots.has(key))
            return (
            <div key={key} className="flex flex-wrap items-center gap-3 rounded-btn border border-line px-3 py-2.5">
              <p className="min-w-[14rem] flex-1 text-sm text-heading">{label}{required ? ' *' : ' (optional)'}
                {lastNo?.status === 'Rejected' && !waiting && <span className="block text-[11px] text-accent-coral">Your last request was rejected{lastNo.reject_reason ? `: ${lastNo.reject_reason}` : ''}.</span>}</p>
              <span className={`inline-flex items-center gap-1 text-xs font-semibold ${slots.has(key) ? 'text-primary' : 'text-muted'}`}>{slots.has(key) && !waiting && motionOn() && <MTick size={12} />}{waiting ? `${waiting.action === 'replace' ? 'Replace' : 'Remove'} waiting for an Admin` : slots.has(key) ? 'Uploaded' : 'Missing'}</span>
              {freeUpload && <label className="cursor-pointer rounded-btn border border-line bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-2">{busy === key ? 'Uploading…' : slots.has(key) ? 'Replace' : 'Upload'}<input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => { void upload(key, e.target.files?.[0]); e.target.value = '' }} /></label>}
              {viaAdmin && waiting && <button type="button" className="rounded-btn border border-line px-3 py-1.5 text-xs font-medium hover:bg-surface-2" onClick={() => void withdraw(waiting.id)}>Take back</button>}
              {viaAdmin && !waiting && <>
                <label className="cursor-pointer rounded-btn border border-line bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-2">{busy === key ? 'Sending…' : 'Replace…'}<input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void askChange(key, label, 'replace', f) }} /></label>
                <button type="button" className="rounded-btn border border-line px-3 py-1.5 text-xs font-medium text-accent-coral hover:bg-surface-2" onClick={() => void askChange(key, label, 'remove')}>Remove…</button>
              </>}
            </div>
            )
          })}
          <p className="text-[11px] text-muted">PDF, JPG or PNG, up to 10 MB each. Your documents are private: only {inApp ? 'you and the Admins of your company' : 'Admins and HR of your company'} can open them.</p>
        </div>

        {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
        {!locked && <Button disabled={!ready || busy === 'submit'} className="disabled:opacity-50" onClick={() => void submit()}>{rks ? 'Submit' : 'Submit for approval'}</Button>}
        {!locked && !ready && <p className="text-[11px] text-muted">Submit is available when your PAN and Aadhaar numbers are saved and the five required documents are uploaded.</p>}
      </Card>
    </div>
  )
}
