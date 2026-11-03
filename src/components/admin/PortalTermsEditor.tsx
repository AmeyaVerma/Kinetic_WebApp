import { useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'

/**
 * The terms text portal users accept at first login. Admin only. Saving
 * changes the version, so every portal user is asked to accept again.
 */
export function PortalTermsEditor() {
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void supabase
      .from('company_settings')
      .select('portal_terms')
      .maybeSingle()
      .then(({ data }) => {
        setText((data as { portal_terms: string | null } | null)?.portal_terms ?? '')
        setLoaded(true)
      })
  }, [])

  const save = async () => {
    setError(null)
    setNote(null)
    setBusy(true)
    const { error: err } = await supabase.rpc('set_portal_terms', { p_text: text })
    setBusy(false)
    if (err) setError(err.message)
    else setNote('Saved. Portal users will be asked to accept the new text.')
  }

  if (!loaded) return null

  return (
    <Card className="space-y-3 p-5">
      <h3 className="text-[15px] font-semibold">Portal terms and privacy</h3>
      <p className="text-xs text-muted">
        Shown to every customer and agent before they use the portal, and recorded when they accept. Changing the text asks
        everyone to accept again.
      </p>
      <textarea
        className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm"
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex items-center gap-3">
        <Button size="sm" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save terms'}
        </Button>
        {note && <span className="text-sm text-primary">{note}</span>}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </Card>
  )
}
