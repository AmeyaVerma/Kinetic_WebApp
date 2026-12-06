import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

/** F6 (J8): Admin edits the portal Terms and Privacy text. Saving makes a new version; every portal customer accepts it again at their next sign-in. Nothing is emailed. */
export function PortalTermsEditor() {
  const [terms, setTerms] = useState('')
  const [privacy, setPrivacy] = useState('')
  const [draft, setDraft] = useState(true)
  const [ver, setVer] = useState(0)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void Promise.resolve(supabase.from('portal_terms_versions').select('version, terms_text, privacy_text, is_draft').order('version', { ascending: false }).limit(1)).then(({ data }) => {
      const r = (data as { version: number; terms_text: string; privacy_text: string; is_draft: boolean }[] | null)?.[0]
      if (r) { setTerms(r.terms_text); setPrivacy(r.privacy_text); setDraft(r.is_draft); setVer(r.version) }
    })
  }, [])
  const save = async () => {
    if (!window.confirm('Save as a new version? Every customer with portal access will be asked to accept it again.')) return
    const { data, error } = await supabase.rpc('admin_save_portal_terms', { p_terms: terms, p_privacy: privacy, p_draft: draft })
    if (error) setMsg(error.message); else { setVer(Number(data)); setMsg(`Saved as version ${String(data)}. Customers are asked again at their next sign-in.`) }
  }
  return (
    <Card className="space-y-3 p-5">
      <div><p className="text-sm font-semibold text-heading">Portal terms and privacy {ver ? <span className="ml-1 text-xs font-normal text-muted">version {ver}</span> : null}</p><p className="text-xs text-muted">Shown to a customer on first sign-in to the portal. Nothing is sent by email.</p></div>
      <label className="block text-xs text-muted">Terms of use<textarea className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" rows={4} value={terms} onChange={(e) => setTerms(e.target.value)} /></label>
      <label className="block text-xs text-muted">Privacy notice<textarea className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" rows={4} value={privacy} onChange={(e) => setPrivacy(e.target.value)} /></label>
      <label className="flex items-center gap-2 text-sm text-heading"><input type="checkbox" className="accent-primary" checked={draft} onChange={(e) => setDraft(e.target.checked)} />Mark as "Draft, legal review pending"</label>
      <div className="flex items-center gap-3"><Button size="sm" disabled={!terms.trim() || !privacy.trim()} onClick={() => void save()}>Save as new version</Button>{msg && <span className="text-xs text-muted">{msg}</span>}</div>
    </Card>
  )
}
