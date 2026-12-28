import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { CsvButton } from '../ui/CsvButton'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

interface Tick { name: string | null; accepted_at: string | null; ip: string | null; device: string | null }
interface Overview { no: number | null; body: string | null; set_at: string | null; set_by: string | null; people: Tick[]; log: (Tick & { no: number; hash: string })[] }

/** "Chrome on Windows" out of the browser's long name */
function device(ua: string | null): string {
  if (!ua) return ''
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const o = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''
  return o ? `${b} on ${o}` : b
}

/** kr/028: the staff terms of the open company, who has accepted them and who has not. Admin only; the record is only ever added to. */
export function StaffTermsTab() {
  const [d, setD] = useState<Overview | null>(null)
  const [text, setText] = useState('')
  const [edit, setEdit] = useState(false)
  const [sure, setSure] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('staff_terms_overview')
    if (error) { setMsg(error.message); return }
    setD(data as Overview); setText((data as Overview).body ?? '')
  }, [])
  useEffect(() => { void load() }, [load])
  const save = async () => {
    const { error } = await supabase.rpc('set_staff_terms', { p_text: text })
    setSure(false)
    if (error) { setMsg(error.message); return }
    setEdit(false); setMsg('Saved. Everyone is asked at their next sign-in.'); await load()
  }
  if (!d) return <Card className="p-5"><p className="text-sm text-muted">{msg || 'Loading…'}</p></Card>
  const done = d.people.filter((p) => p.accepted_at).length
  const th = 'px-3 py-2 font-medium'
  return (
    <div className="space-y-4" data-testid="staff-terms-tab">
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold">Accepted by {done} of {d.people.length}</h3>
            <p className="mt-1 max-w-2xl text-xs text-muted">Staff tick the terms at their next sign-in, and again after each change. Every tick is kept.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <CsvButton filename="staff-terms" label="Download the record (CSV)" rows={[
              ...d.log.map((l) => ({ Person: l.name, Accepted: 'Yes', 'Date and time': l.accepted_at ? fmtDateTime(l.accepted_at) : '', 'Terms version': l.no, 'Text code': l.hash, 'IP address': l.ip, Device: l.device })),
              ...d.people.filter((p) => !p.accepted_at).map((p) => ({ Person: p.name, Accepted: 'Not yet', 'Date and time': '', 'Terms version': d.no, 'Text code': '', 'IP address': '', Device: '' })),
            ]} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className={th}>Person</th><th className={th}>Terms</th><th className={th}>When</th><th className={th}>IP address</th><th className={th}>Device</th></tr></thead>
            <tbody>
              {d.people.map((p, i) => (
                <tr key={`${p.name}${i}`} className="border-b border-line last:border-0">
                  <td className="px-3 py-2 text-xs">{p.name ?? 'No name'}</td>
                  <td className="whitespace-nowrap px-3 py-2"><Badge tone={p.accepted_at ? 'success' : 'warn'} label={p.accepted_at ? 'Accepted' : 'Not yet'} /></td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{p.accepted_at ? fmtDateTime(p.accepted_at) : ''}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{p.ip ?? ''}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs" title={p.device ?? ''}>{device(p.device)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold">The text{d.no ? `, version ${d.no}` : ''}</h3>
            {d.set_at && <p className="mt-1 text-xs text-muted">Since {fmtDateTime(d.set_at)}{d.set_by ? ` · ${d.set_by}` : ''}</p>}
          </div>
          {!edit && <Button size="sm" variant="secondary" onClick={() => { setEdit(true); setMsg('') }}>Change the text</Button>}
        </div>
        {edit ? (
          <>
            <textarea aria-label="Staff terms" className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" rows={18} value={text} onChange={(e) => { setText(e.target.value); setSure(false) }} />
            {sure ? (
              <div className="flex flex-wrap items-center gap-3"><span className="text-sm text-body">All {d.people.length} people have to accept it again. Save it?</span><Button size="sm" onClick={save}>Yes, save</Button><Button size="sm" variant="secondary" onClick={() => setSure(false)}>No</Button></div>
            ) : (
              <div className="flex gap-3"><Button size="sm" disabled={!text.trim() || text.trim() === d.body} onClick={() => setSure(true)}>Save</Button><Button size="sm" variant="secondary" onClick={() => { setEdit(false); setText(d.body ?? '') }}>Cancel</Button></div>
            )}
          </>
        ) : <div className="whitespace-pre-line rounded-btn border border-line bg-surface-2 p-4 text-sm leading-relaxed text-body">{d.body ?? 'No terms yet. Nobody is asked.'}</div>}
        {msg && <p role="status" className="text-sm text-muted">{msg}</p>}
      </Card>
    </div>
  )
}
