import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'

/** F6 (J6): Admin records a staff member's full name, official email, phone and an ID proof. The ID proof sits in the Admin-only kyc-files bucket. */
interface Ov { user_id: string; contact_name: string | null; contact_email: string | null; contact_phone: string | null; has_id_proof: boolean; complete: boolean }

export function KycContactEditor({ userId, name, email, onDone }: { userId: string; name: string; email: string; onDone: (m: { ok: boolean; text: string }) => void }) {
  const [ov, setOv] = useState<Ov | null>(null)
  const [f, setF] = useState({ name, email, phone: '' })
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void Promise.resolve(supabase.rpc('admin_kyc_overview')).then(({ data }) => {
      const r = ((data as Ov[] | null) ?? []).find((x) => x.user_id === userId) ?? null
      setOv(r)
      if (r) setF({ name: r.contact_name ?? name, email: r.contact_email ?? email, phone: r.contact_phone ?? '' })
    })
  }, [userId, name, email])
  const save = async () => {
    setBusy(true)
    const { error } = await supabase.rpc('admin_set_kyc_contact', { p_user: userId, p_name: f.name, p_email: f.email, p_phone: f.phone })
    if (error) { setBusy(false); onDone({ ok: false, text: error.message }); return }
    if (file) {
      const { data: path, error: pe } = await supabase.rpc('admin_kyc_upload_path', { p_user: userId, p_name: file.name })
      if (pe || !path) { setBusy(false); onDone({ ok: false, text: pe?.message ?? 'Could not prepare the upload.' }); return }
      const up = await supabase.storage.from('kyc-files').upload(String(path), file)
      if (up.error) { setBusy(false); onDone({ ok: false, text: up.error.message }); return }
      const { error: fe } = await supabase.rpc('admin_add_kyc_file', { p_user: userId, p_path: String(path), p_name: file.name, p_type: file.type, p_size: file.size })
      if (fe) { setBusy(false); onDone({ ok: false, text: fe.message }); return }
    }
    setBusy(false); onDone({ ok: true, text: `KYC details saved for ${f.name}.` })
  }
  return (
    <div className="grid grid-cols-1 gap-3 bg-surface px-5 py-3 sm:grid-cols-5">
      <label className="text-xs text-muted">Full name<TextInput className="mt-1" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="text-xs text-muted">Official email<TextInput className="mt-1" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label className="text-xs text-muted">Phone<TextInput className="mt-1" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      <label className="text-xs text-muted">ID proof (Admin only){ov?.has_id_proof ? ' · on file' : ''}<input type="file" className="mt-1 block w-full text-xs" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      <div className="flex items-end"><Button size="sm" disabled={busy || !f.name.trim() || !f.email.trim() || !f.phone.trim()} onClick={() => void save()}>Save KYC</Button></div>
    </div>
  )
}
