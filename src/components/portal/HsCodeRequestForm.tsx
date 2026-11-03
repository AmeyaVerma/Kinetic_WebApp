import { useCallback, useEffect, useState } from 'react'
import { Send, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { Field, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'

interface Req {
  id: string
  code: string
  description: string
  status: 'Submitted' | 'Approved' | 'Rejected'
  reject_reason: string | null
}

const TONE: Record<Req['status'], BadgeTone> = { Submitted: 'attention', Approved: 'success', Rejected: 'danger' }

/**
 * Ask for an HS code that is not in the master.
 *
 * Customers search the master first; only when the code is truly missing do
 * they request it, and an Admin approves before it joins the master. The
 * search here is the same one the booking uses, so a code that exists is found
 * instead of requested twice.
 */
export function HsCodeRequestForm({
  userId,
  onError,
}: {
  userId: string
  onError: (m: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [description, setDescription] = useState('')
  const [reason, setReason] = useState('')
  const [found, setFound] = useState<string | null>(null)
  const [rows, setRows] = useState<Req[]>([])
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('hs_code_requests')
      .select('id, code, description, status, reject_reason')
      .order('created_at', { ascending: false })
    setRows((data as Req[]) ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Look the code up as soon as it has six digits, so "already in the master"
  // shows while typing rather than after leaving the box.
  useEffect(() => {
    const digits = code.replace(/[.\s]/g, '')
    if (!/^\d{6}$/.test(digits)) {
      setFound(null)
      return
    }
    let cancelled = false
    void supabase
      .from('hs_codes')
      .select('code_dotted, description')
      .eq('code', digits)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setFound(data ? `${data.code_dotted} is already in the master: ${data.description}` : null)
      })
    return () => {
      cancelled = true
    }
  }, [code])

  const submit = async () => {
    onError(null)
    const digits = code.replace(/[.\s]/g, '')
    if (!/^\d{6}$/.test(digits)) {
      onError('An HS code is six digits, for example 5201.00.')
      return
    }
    if (description.trim().length < 3) {
      onError('Describe the product the code is for.')
      return
    }
    setSaving(true)
    const { error } = await supabase
      .from('hs_code_requests')
      .insert({ requested_by_user: userId, code: digits, description: description.trim(), reason: reason.trim() || null })
    setSaving(false)
    if (error) {
      onError(error.message)
      return
    }
    setCode('')
    setDescription('')
    setReason('')
    setFound(null)
    setOpen(false)
    await load()
  }

  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold">
          <Search size={16} className="text-primary" /> Missing an HS code?
        </h3>
        <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)}>
          {open ? 'Close' : 'Request one'}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-xs text-muted">
            Check it isn&rsquo;t already in the master. A new code is added only after Kinetic approves it.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="HS code (6 digits)">
              <TextInput value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Product description">
                <TextInput value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
            </div>
          </div>
          {found && <p className="text-xs text-amber-600">{found}</p>}
          <Field label="Why it is needed (optional)">
            <TextInput value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Button size="sm" disabled={saving} onClick={() => void submit()}>
            <Send size={13} /> {saving ? 'Sending…' : 'Send request'}
          </Button>
        </>
      )}
      {rows.length > 0 && (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={TONE[r.status]} label={r.status} />
              <span className="font-mono text-xs">{r.code}</span>
              <span className="text-xs text-muted">{r.description}</span>
              {r.reject_reason && <span className="text-xs text-red-600">Rejected: {r.reject_reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
