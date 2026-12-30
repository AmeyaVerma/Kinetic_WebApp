import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { DialogFocus } from './DialogFocus'
import { field, fieldLabel } from '../agents/AgreementEditor'
import { AgentNoteButtons } from '../soa/AgentDebitNote'
import { klRpc } from '../../pages/kinetic/klRelease'
import { openRebateInvoicePdf } from '../../lib/rksSoaFiles'
import { amt, dmy, type RebateInvoice } from '../../lib/rksSoa'

interface NoteState { to_invoice: number; missing: string[]; note: (RebateInvoice & { currency: string }) | null; cancelled: { no: string; amount: number; by: string | null; reason: string }[] }

/** The debit note to the agent for what is ours in a month, in the name of our Dubai company (SQL 3542). It changes no balance. */
export function AgentNoteCard({ settlementId, month, currency, agentId, final, tick = '', made = [], canCancel = false, canEdit = false, onNote }: { settlementId: string; month: string; currency: string; agentId: string; final: boolean; /** the figures of the statement: the card reads again when they change */ tick?: string; /** debit notes made from Invoicing that stand on this SOA (SQL 4043) */ made?: { id: string; what: string; amount: number }[]; canCancel?: boolean; canEdit?: boolean; onNote?: (ok: boolean, text: string) => void }) {
  const [s, setS] = useState<NoteState | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [cancel, setCancel] = useState<string | null>(null)
  const load = useCallback(async () => { const r = await klRpc('kl_agent_note_state', { p_settlement: settlementId }); setS(r.error || r.missing ? null : (r.data as NoteState)) }, [settlementId])
  useEffect(() => { void load() }, [load, final, tick])
  if (!s) return null
  const act = async (fn: string, args: Record<string, unknown>, ok: string) => { const r = await klRpc(fn, args); setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: ok }); if (!r.error) await load() }
  const tap = 'max-md:min-h-[40px]'
  return (
    <Card data-testid="agent-note">
      <CardHeader title="Debit note to the agent" tag={<AdminOnlyTag />} />
      <div className="space-y-3 border-t border-border px-5 py-4 text-fs-body text-text">
        {made.map((n) => <div key={n.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><span className="min-w-0">{n.what}<span className="block"><AgentNoteButtons id={n.id} canCancel={canCancel} canEdit={canEdit} onChanged={(said) => onNote?.(true, said)} onError={(t) => onNote?.(false, t)} /></span></span><b className="font-semibold tabular-nums">{currency} {amt(n.amount)}</b></div>)}
        {s.note ? <>
          <p><b className="font-semibold">{s.note.invoice_no}</b> · {dmy(s.note.invoice_date)} · {s.note.currency} {amt(s.note.amount)} · in the name of {s.note.issuer?.legal_name}. What is due to the agent stays on the SOA.</p>
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" className={tap} onClick={async () => { try { await openRebateInvoicePdf(s.note!, month) } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'The PDF could not be made.' }) } }}>Open PDF</Button><Button size="sm" variant="ghost" className={tap} onClick={() => setCancel('')}>Cancel the note</Button></div>
        </> : s.to_invoice <= 0 ? <p className="text-text-2">{made.length ? `Nothing more to bill for ${month}.` : `The agent owes nothing for ${month}, so there is no debit note.`}</p>
          : <p className="text-text-2">{currency} {amt(s.to_invoice)} is ours for {month}.{final ? '' : ' The debit note can be raised once this SOA is finalised.'}</p>}
        {!s.note && s.to_invoice > 0 && s.missing.length > 0 && <div className="rounded-card border border-border bg-chip-customs-bg px-4 py-3 text-chip-customs-fg"><p className="font-semibold">Missing before it can be made:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{s.missing.map((m) => <li key={m}>{m} {/Settings/.test(m) ? <Link className="font-semibold underline" to="/settings?tab=company">Open Settings</Link> : /country/.test(m) ? <Link className="font-semibold underline" to={`/agents/${agentId}`}>Open the agent</Link> : null}</li>)}</ul></div>}
        {!s.note && final && s.to_invoice > 0 && !s.missing.length && <Button size="sm" className={tap} onClick={() => void act('kl_agent_note_raise', { p_settlement: settlementId }, 'The debit note is made. Open the PDF and send it to the agent.')}>Raise the debit note</Button>}
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? '' : 'text-danger'}>{msg.text}</p>}
        {s.cancelled.map((c) => <p key={c.no} className="text-fs-caption text-text-2">{c.no} ({amt(c.amount)}) cancelled by {c.by ?? 'an Admin'}: {c.reason}</p>)}
      </div>
      {cancel !== null && s.note && <Modal open onClose={() => setCancel(null)} title={`Cancel ${s.note.invoice_no}?`} subtitle="Its number is kept, and a new note can be raised. If the agent has it already, tell the agent."
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" className={tap} onClick={() => setCancel(null)}>Keep it</Button><Button className={tap} disabled={!cancel.trim()} why="Type the reason" onClick={async () => { const id = s.note!.id; setCancel(null); await act('kl_agent_note_cancel', { p_id: id, p_reason: cancel }, 'Cancelled.') }}>Cancel the note</Button></div>}>
        <DialogFocus /><label className={fieldLabel}>Reason<input className={field} value={cancel} onChange={(e) => setCancel(e.target.value)} /></label></Modal>}
    </Card>
  )
}
