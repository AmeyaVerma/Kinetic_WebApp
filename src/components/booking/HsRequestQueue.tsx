import { useCallback, useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'

interface Req {
  id: string
  code: string
  description: string
  reason: string | null
  status: 'Submitted' | 'Approved' | 'Rejected'
  reject_reason: string | null
  decided_by: string | null
  created_at: string
}

const TONE: Record<Req['status'], BadgeTone> = { Submitted: 'attention', Approved: 'success', Rejected: 'danger' }

/** Staff side of HS code requests. Approving adds the code to the master. */
export function HsRequestQueue({
  canDecide,
  onError,
}: {
  canDecide: boolean
  onError: (m: string | null) => void
}) {
  const [rows, setRows] = useState<Req[]>([])
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('hs_code_requests')
      .select('id, code, description, reason, status, reject_reason, decided_by, created_at')
      .order('created_at', { ascending: false })
    setRows((data as Req[]) ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const decide = async (id: string, approve: boolean) => {
    setBusy(id)
    onError(null)
    const { error } = await supabase.rpc('decide_hs_code_request', {
      p_id: id,
      p_approve: approve,
      p_reason: approve ? null : reasons[id] ?? '',
    })
    setBusy(null)
    if (error) onError(error.message)
    await load()
  }

  if (rows.length === 0) {
    return (
      <p className="rounded-card border border-line bg-surface-2 px-4 py-6 text-center text-sm text-muted">
        No HS code requests. They arrive when a customer or agent asks for a code that is not in the master.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <Card key={r.id} className="space-y-2 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={TONE[r.status]} label={r.status} />
            <span className="font-mono text-sm font-medium">
              {r.code.slice(0, 4)}.{r.code.slice(4)}
            </span>
            <span className="text-sm">{r.description}</span>
            <span className="font-mono text-[11px] text-muted">{new Date(r.created_at).toLocaleDateString('en-GB')}</span>
          </div>
          {r.reason && <p className="text-xs text-muted">Reason: {r.reason}</p>}
          {r.reject_reason && <p className="text-[13px] text-red-600">Rejected: {r.reject_reason}</p>}
          {r.status === 'Submitted' && canDecide && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={busy === r.id} onClick={() => void decide(r.id, true)}>
                <Check size={13} /> Approve and add to the master
              </Button>
              <div className="w-56">
                <TextInput
                  placeholder="Reason, which the requester sees"
                  value={reasons[r.id] ?? ''}
                  onChange={(e) => setReasons((x) => ({ ...x, [r.id]: e.target.value }))}
                />
              </div>
              <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => void decide(r.id, false)}>
                <X size={13} /> Reject
              </Button>
            </div>
          )}
          {r.status === 'Submitted' && !canDecide && (
            <p className="text-[11px] text-muted">Only an Admin or an Approver can decide these.</p>
          )}
        </Card>
      ))}
    </div>
  )
}
