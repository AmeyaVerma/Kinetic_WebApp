import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { ChangesFold } from '../approvals/ReviewFrame'
import { invoiceChanges, type Change, type InvoiceSnap } from '../../lib/invoiceChanges'

/** On the approval of a proforma that was sent before (F123): what is different this time, old and new. Nothing shows on a first round. */
export function WhatChanged({ approvalId, on }: { approvalId: string; on: boolean }) {
  const [data, setData] = useState<{ list: Change[]; at: string } | null>(null)
  useEffect(() => {
    setData(null)
    if (!on) return
    let live = true
    void Promise.resolve(supabase.rpc('rks_invoice_approval_changes', { p_approval: approvalId })).then(({ data: d }) => {
      const x = d as { was: InvoiceSnap; now: InvoiceSnap; was_at: string } | null
      if (live && x) setData({ list: invoiceChanges(x.was, x.now), at: x.was_at })
    }, () => undefined)
    return () => { live = false }
  }, [approvalId, on])
  if (!data) return null
  return <ChangesFold list={data.list} at={data.at} />
}
