import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

/** F6 (J8): Admin edits the Terms and Privacy text shown to portal customers. Editing it changes the version, so every customer accepts again at their next sign-in. Nothing is emailed. */
export function PortalTermsEditor() {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void Promise.resolve(supabase.from('company_settings').select('portal_terms').limit(1).maybeSingle()).then(({ data }) => setText((data as { portal_terms: string | null } | null)?.portal_terms ?? ''))
  }, [])
  const save = async () => {
    if (!window.confirm('Save this text? Every customer with portal access will be asked to accept it again.')) return
    const { error } = await supabase.rpc('set_portal_terms', { p_text: text })
    setMsg(error ? error.message : 'Saved. Customers are asked again at their next sign-in.')
  }
  return (
    <Card className="space-y-3 p-5">
      <div><p className="text-sm font-semibold text-heading">Portal terms and privacy</p><p className="text-xs text-muted">Shown to a customer on first sign-in to the portal. Keep the line "Draft, legal review pending" until the wording is reviewed. Nothing is sent by email.</p></div>
      <textarea className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" rows={9} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex items-center gap-3"><Button size="sm" disabled={!text.trim()} onClick={() => void save()}>Save</Button>{msg && <span className="text-xs text-muted">{msg}</span>}</div>
    </Card>
  )
}
