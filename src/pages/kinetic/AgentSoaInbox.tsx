import { useCallback, useEffect, useState } from 'react'
import { DialogFocus } from '../../components/ui/DialogFocus'
import { Button } from '../../components/ui/Button'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Modal } from '../../components/ui/Modal'
import { fmtDateTime } from '../../lib/dates'
import { openAgentFile, putAgentFile } from '../../lib/klAgentPortal'
import { useAuthStore } from '../../store/useAuthStore'
import { loadSoaSheet, type SettlementRow } from './klAgency'
import { klRpc } from './klRelease'
import { STATUS_WORD, missingRates, monthName, soaFiles } from './klSoa'

/** The SOA an agent sent on the portal for a month (SQL 3843). An Admin approves it or sends ours in its place; either is final. */
export interface AgentSoa {
  id: string; agent_id: string; agent: string; month: string; version: number; file_name: string; path: string; note: string | null
  status: 'Waiting' | 'Approved' | 'Changed'; sent_at: string; sent_by: string | null; decided_at: string | null; decided_by?: string | null; our_file_name: string | null; our_path: string | null; our_note: string | null
}
const CHIP: Record<AgentSoa['status'], ChipVariant> = { Waiting: 'customs', Approved: 'delivered', Changed: 'transit' }
const WORD: Record<AgentSoa['status'], string> = { Waiting: 'Waiting for you', Approved: 'Approved', Changed: 'Changed by us' }
const link = 'min-h-6 text-left font-semibold text-link hover:underline max-md:min-h-10'
const TYPES: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }

export function AgentSoaInbox({ statements }: { /** our own statements, to send ours for that month */ statements: SettlementRow[] }) {
  const [rows, setRows] = useState<AgentSoa[] | null>(null), [err, setErr] = useState(''), [all, setAll] = useState(false)
  const [ask, setAsk] = useState<{ what: 'approve' | 'change'; row: AgentSoa } | null>(null)
  const load = useCallback(async () => {
    const r = await klRpc('kl_agent_soas_staff', { p_status: null })
    if (r.missing) return
    setErr(r.error ?? ''); if (!r.error) setRows((r.data as AgentSoa[] | null) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  if (!rows && !err) return null
  const waiting = (rows ?? []).filter((r) => r.status === 'Waiting'), list = all ? rows ?? [] : waiting
  const show = (p: string) => void openAgentFile(p).then((e) => setErr(e ?? ''))
  return (
    <Card data-testid="agent-soa-inbox">
      <CardHeader title="From agents" tag={waiting.length ? <Chip variant="customs">{waiting.length} waiting</Chip> : undefined}
        action={(rows?.length ?? 0) > waiting.length ? <button type="button" className={`${link} text-fs-body`} onClick={() => setAll((v) => !v)}>{all ? 'Only waiting' : 'Show all'}</button> : undefined} />
      {err && <p role="alert" className="px-5 pb-3 text-fs-body text-danger">{err}</p>}
      {!list.length ? <p className="px-5 pb-5 text-fs-body text-text-2">No SOA from an agent is waiting.</p> : (
        <ul className="divide-y divide-border border-t border-border text-fs-body">{list.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
            <div className="min-w-0 flex-1 basis-64 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2"><b className="font-semibold text-text">{r.agent}</b><span className="text-text">{monthName(r.month)}</span><Chip variant={CHIP[r.status]}>{WORD[r.status]}</Chip></p>
              <p className="text-text-2">Sent {fmtDateTime(r.sent_at)}{r.sent_by ? ` by ${r.sent_by}` : ''}{r.version > 1 ? `, version ${r.version}` : ''}</p>
              {r.note && <p className="text-text">{r.note}</p>}
              <p className="flex flex-wrap gap-x-4"><button type="button" className={link} onClick={() => show(r.path)}>Open {r.file_name}</button>{r.our_path && <button type="button" className={link} onClick={() => show(r.our_path!)}>Open ours: {r.our_file_name}</button>}</p>
              {r.status !== 'Waiting' && <p className="text-text-2">Decided {fmtDateTime(r.decided_at)}{r.decided_by ? ` by ${r.decided_by}` : ''}{r.our_note ? `. ${r.our_note}` : ''}</p>}
            </div>
            {r.status === 'Waiting' && <span className="flex flex-wrap gap-2"><Button size="sm" className="max-md:min-h-10" onClick={() => setAsk({ what: 'approve', row: r })}>Approve</Button><Button size="sm" variant="secondary" className="max-md:min-h-10" onClick={() => setAsk({ what: 'change', row: r })}>Send corrected</Button></span>}
          </li>))}</ul>
      )}
      {ask && <Decide key={ask.row.id + ask.what} {...ask} ours={statements.find((s) => s.agentId === ask.row.agent_id && s.month.slice(0, 7) === ask.row.month.slice(0, 7)) ?? null} onClose={() => setAsk(null)} onDone={async () => { setAsk(null); await load() }} />}
    </Card>
  )
}

function Decide({ what, row, ours, onClose, onDone }: { what: 'approve' | 'change'; row: AgentSoa; ours: SettlementRow | null; onClose: () => void; onDone: () => Promise<void> }) {
  const tenant = useAuthStore((s) => s.activeCompanyId), change = what === 'change', month = monthName(row.month)
  const [from, setFrom] = useState<'file' | 'sheet'>(ours ? 'sheet' : 'file'), [file, setFile] = useState<File | null>(null), [note, setNote] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  /** Our own statement of that month as the agent's PDF: never with a buy, a slot cost or a profit on it. */
  const sheet = async (): Promise<{ blob: Blob; name: string; ext: string }> => {
    const { s, error } = await loadSoaSheet(ours!.id)
    if (!s) throw new Error(error ?? 'Our SOA could not be read just now. Try again.')
    if (missingRates(s.lines).length || s.lines.some((l) => l.red && !l.removed)) throw new Error('Our SOA still has red lines. Price them first.')
    const { soaPdfBlob } = await import('../../lib/rksSoaFiles')
    const blob = await soaPdfBlob({ title: 'STATEMENT OF ACCOUNT', sub: `${s.agent.name} · ${month}`, refs: [['Statement', s.ref], ['Month', month], ['Status', STATUS_WORD[s.status]]], sheets: soaFiles(s), draft: false, foot: `Statement of account · ${month}`, currency: s.currency })
    return { blob, name: `Agent SOA ${s.agent.name} ${month}.pdf`, ext: 'pdf' }
  }
  const go = async () => {
    setErr('')
    if (change && from === 'file') {
      if (!file) return setErr('Choose the corrected file.')
      if (!TYPES[file.type]) return setErr('Only a PDF, JPG or PNG can be sent.')
      if (file.size > 10 * 1024 * 1024) return setErr('A file can be at most 10 MB.')
    }
    setBusy(true)
    try {
      let path: string | null = null, name: string | null = null
      if (change) {
        const f = from === 'sheet' ? await sheet() : { blob: file!, name: file!.name, ext: TYPES[file!.type] }
        path = `${tenant}/agent-soa/${row.agent_id}/${row.id}-ours-${Date.now()}.${f.ext}`; name = f.name
        const e = await putAgentFile(path, f.blob); if (e) throw new Error(e)
      }
      const r = await klRpc('kl_agent_soa_decide', { p_id: row.id, p_approve: !change, p_path: path, p_file_name: name, p_note: note.trim() || null })
      if (r.error || r.missing) throw new Error(r.error ?? 'This is not switched on yet.')
      await onDone()
    } catch (e) { setErr(e instanceof Error && e.message ? e.message : 'That did not work. Try again.'); setBusy(false) }
  }
  const pick = (k: 'file' | 'sheet', label: string, hint: string, off = false) => (
    <label className={`flex items-start gap-3 rounded-btn border px-3 py-2.5 ${from === k ? 'border-accent bg-accent-tint' : 'border-border'} ${off ? 'opacity-60' : 'cursor-pointer'}`}>
      <input type="radio" name="ours" className="mt-1 h-4 w-4 accent-acc" checked={from === k} disabled={off} onChange={() => setFrom(k)} /><span><b className="block font-semibold">{label}</b><span className="text-text-2">{hint}</span></span>
    </label>
  )
  return (
    <Modal open onClose={onClose} title={change ? 'Send the corrected SOA' : 'Approve the SOA'} subtitle={`${row.agent}, ${month}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button className="disabled:opacity-50" disabled={busy} onClick={() => void go()}>{busy ? 'One moment…' : change ? 'Send corrected' : 'Approve'}</Button></>}>
      <DialogFocus />
      <div className="space-y-4 text-fs-body text-text">
        <p>{change ? 'The agent sees our file next to theirs, and ours counts. This is final: they can write a message, but not send another file for this month.' : 'The agent sees that their SOA is approved. This is final for the month.'}</p>
        {change && <div className="space-y-2" role="radiogroup" aria-label="Which file">
          {pick('sheet', `Our SOA of ${month}`, ours ? `${ours.ref}, made as a PDF` : 'There is none for this agent and month yet. Start the month first, or upload a file.', !ours)}
          {pick('file', 'Upload a file', 'PDF, JPG or PNG, at most 10 MB')}
          {from === 'file' && <input type="file" aria-label="Corrected file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block min-h-10 w-full text-text-2" />}
        </div>}
        <label className="block font-medium">Note to the agent (optional)<textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-[16px] font-normal text-text md:text-[14px]" /></label>
        {err && <p role="alert" className="font-medium text-danger">{err}</p>}
      </div>
    </Modal>
  )
}
