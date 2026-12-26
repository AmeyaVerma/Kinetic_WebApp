import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Loading } from '../../../../components/ui/Loading'
import { Banner, BTN_MAIN, Empty, LINK, PageHead, PCard, ROWS, StatusChip } from '../../../../components/portalShell/PortalShell'
import { loadSoas, say, sendSoa, type AgentSoa as Soa } from './agentApi'
import { agentFileProblem, monthText, openMonths, soaSign } from './agentWords'
import { BOX, day, localDay, useList, useTab } from './agentUtil'
import { DocButton, Field, FileBox, Say } from './bits'

/** Rule 5: the agent's own SOA per month. We approve or correct it; our answer is final and a message is the way to disagree. */
export function AgentSoa({ tenantId, canSend }: { tenantId: string | null; canSend: boolean }) {
  useTab('SOA')
  const { rows, err, reload } = useList(loadSoas)
  const [docErr, setDocErr] = useState('')
  if (!rows) return <Loading />
  return (
    <>
      <PageHead title="SOA" note="Send your statement of account for each month. Kinetic approves it or sends a corrected one, which is final." />
      {(err || docErr) && <Banner tone="bad">{err || docErr}</Banner>}
      <div className={`grid items-start gap-4 ${canSend ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
        <PCard title="Your SOAs" pad={false}>
          {rows.length === 0 ? <Empty>No SOA sent yet.</Empty> : (
            <ul className={ROWS}>
              {rows.map((s) => (
                <li key={s.id} className="px-5 py-3 text-[13px]" data-testid="soa">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[14px] font-semibold">{monthText(s.month)}</span><StatusChip status={soaSign(s.status)} /></div>
                  <FileRow label="Your SOA" name={s.file_name} note={`Sent ${day(s.sent_at)}${s.sent_by ? ` by ${s.sent_by}` : ''}${s.version > 1 ? `, version ${s.version}` : ''}`} id={s.doc_id} month={s.month} onError={setDocErr} />
                  {s.note && <p className="mt-1 text-text-muted">Your note: {s.note}</p>}
                  {s.status === 'Changed' && <FileRow label="Corrected SOA from Kinetic" name={s.our_file_name ?? 'SOA'} note={`Final since ${day(s.decided_at)}`} id={s.our_doc_id} month={s.month} onError={setDocErr} />}
                  {s.our_note && <p className="mt-1">Kinetic: {s.our_note}</p>}
                  {s.status === 'Changed' && canSend && <p className="mt-2 text-text-muted">Do you not agree? <Link to={`/agent/messages?topic=${encodeURIComponent(`SOA for ${monthText(s.month)}`)}`} className={LINK}>Write us a message</Link></p>}
                </li>
              ))}
            </ul>
          )}
        </PCard>
        {canSend && <div className="max-lg:order-first"><SendSoa tenantId={tenantId} soas={rows} onSent={reload} /></div>}
      </div>
    </>
  )
}

function FileRow({ label, name, note, id, month, onError }: { label: string; name: string; note: string; id: string | null; month: string; onError: (m: string) => void }) {
  return (
    <div className="mt-2 flex items-center gap-3">
      <div className="min-w-0 flex-1"><p className="font-medium">{label}</p><p className="truncate text-text-muted">{name}</p><p className="text-fs-caption text-text-muted">{note}</p></div>
      {id && <DocButton id={id} name={`${label} ${monthText(month)}`} onError={onError} />}
    </div>
  )
}

function SendSoa({ tenantId, soas, onSent }: { tenantId: string | null; soas: Soa[]; onSent: () => void }) {
  const months = openMonths(localDay(), soas)
  const [month, setMonth] = useState('')
  const [file, setFile] = useState<File[]>([])
  const [note, setNote] = useState('')
  const [st, setSt] = useState<{ busy?: boolean; err?: string; ok?: string }>({})
  const again = soas.some((s) => s.status === 'Waiting' && s.month.slice(0, 7) === month.slice(0, 7))
  const send = async () => {
    if (!month || !file[0]) return setSt({ err: 'Choose the month and the file.' })
    setSt({ busy: true })
    try { await sendSoa(tenantId, month, file[0], note); setSt({ ok: `SOA for ${monthText(month)} sent. Kinetic will check it.` }); setMonth(''); setFile([]); setNote(''); onSent() } catch (e) { setSt({ err: say(e, 'Could not send the SOA.') }) }
  }
  return (
    <PCard title="Send your SOA">
      <div className="grid gap-3" data-testid="soa-form">
        <Field label="Month" need><select className={BOX} value={month} onChange={(e) => { setMonth(e.target.value); setSt({}) }}><option value="">Choose</option>{months.map((m) => <option key={m} value={m}>{monthText(m)}</option>)}</select></Field>
        {again && <p className="text-[13px] text-text-muted">This replaces the file you sent for {monthText(month)}.</p>}
        <FileBox label="File" need hint="PDF, JPG or PNG, up to 10 MB" accept=".pdf,.jpg,.jpeg,.png" files={file} onChange={(x) => { setFile(x); setSt({}) }} check={(x) => agentFileProblem(x)} />
        <Field label="Note"><textarea className={BOX} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <Say err={st.err} ok={st.ok} />
        <div><button type="button" disabled={st.busy} className={BTN_MAIN} onClick={() => void send()}>{st.busy ? 'Sending…' : 'Send SOA'}</button></div>
      </div>
    </PCard>
  )
}
