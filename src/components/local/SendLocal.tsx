import { useEffect, useState } from 'react'
import { Modal } from '../ui/Modal'
import { DialogFocus } from '../ui/DialogFocus'
import { PartySearchField } from '../nvocc/PartySearchField'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind, BRAND } from '../../lib/company'
import { whatsappLink } from '../../lib/send'
import { downloadBlob } from '../../lib/xlsxBook'
import { logExport } from '../../lib/exportLog'
import { fmtDate } from '../../lib/dates'
import { localChargesPdf } from '../../lib/localChargesPdf'
import { loadCustomer, loadSheet, portName, sendText, validUntil, type Dir, type LcPort, type LcSheet } from '../../lib/localCharges'
import { Act, Say } from './bits'

/**
 * The one-page PDF for a customer. Nothing is sent by the ERP: WhatsApp or the person's own mail opens with the words ready and the PDF is saved next to it;
 * the person attaches it and presses Send. With a customer chosen, his own rates are in the PDF, without saying which are his own.
 */
export function SendLocal({ ports, first, party: given, onClose }: { ports: LcPort[]; first: { id: string; dir: Dir }; party: { id: string; name: string } | null; onClose: () => void }) {
  const company = BRAND[useCompanyKind()].name
  const [party, setParty] = useState(given)
  const all = ports.flatMap((p) => (['Export', 'Import'] as Dir[]).filter((d) => (d === 'Export' ? p.export : p.import) > 0 || (p.id === first.id && d === first.dir)).map((d) => ({ key: `${p.id}/${d}`, id: p.id, dir: d, name: `${portName(p.name)}, ${d.toLowerCase()}` })))
  const [on, setOn] = useState<Set<string>>(new Set([`${first.id}/${first.dir}`]))
  const [phone, setPhone] = useState(''); const [mail, setMail] = useState('')
  const [msg, setMsg] = useState<{ bad?: boolean; text: string } | null>(null)
  useEffect(() => {
    if (!party) { setPhone(''); setMail(''); return }
    let live = true
    void loadCustomer(party.id).then((c) => { if (live) { setPhone(c.phone ?? ''); setMail(c.email ?? '') } }, () => undefined)
    return () => { live = false }
  }, [party])
  const make = async (): Promise<{ sheets: LcSheet[]; file: string } | null> => {
    setMsg(null)
    try {
      const sheets = (await Promise.all(all.filter((x) => on.has(x.key)).map((x) => loadSheet(x.id, x.dir, party?.id ?? null)))).filter((s) => s.rows.length)
      if (!sheets.length) { setMsg({ bad: true, text: 'The ports chosen have no rates to send yet.' }); return null }
      const blob = await localChargesPdf(sheets, party?.name ?? null)
      if (!blob) { setMsg({ bad: true, text: 'This does not fit on one page. Choose fewer ports.' }); return null }
      const file = `Local charges ${party?.name ?? company} ${fmtDate(sheets[0].date).replace(/\//g, '-')}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ')
      downloadBlob(blob, file); logExport('pdf', `Local charges ${sheets.map((s) => `${s.port.name} ${s.dir}`).join(', ')}${party ? ` for ${party.name}` : ''}`)
      return { sheets, file }
    } catch (e) { setMsg({ bad: true, text: (e as Error).message }); return null }
  }
  const log = (channel: string, to: string, subject: string) => { if (party) void Promise.resolve(supabase.rpc('log_send', { p_channel: channel, p_table: 'parties', p_record: party.id, p_kind: 'Local charges', p_ref: 'Local charges', p_to: to, p_subject: subject })).then(() => undefined, () => undefined) }
  const whatsapp = async () => {
    if (phone.trim() && !whatsappLink(phone, '')) return setMsg({ bad: true, text: 'Type the WhatsApp number with the country code, or leave it empty and choose the person in WhatsApp.' })
    // the window is opened on the press itself; a browser stops one that opens later
    const win = window.open('about:blank', '_blank')
    const m = await make(); if (!m) { win?.close(); return }
    const t = sendText(company, party?.name ?? null, m.sheets, validUntil(m.sheets), fmtDate); const text = `${t.subject}\n\n${t.body}`
    const url = whatsappLink(phone, text) ?? `https://wa.me/?text=${encodeURIComponent(text)}`
    if (win) { win.opener = null; win.location.href = url } else window.open(url, '_blank', 'noopener')
    log('whatsapp', phone, t.subject); setMsg({ text: `WhatsApp is open with the message. The PDF is saved as "${m.file}": attach it there and press Send yourself.` })
  }
  const email = async () => {
    const m = await make(); if (!m) return
    const t = sendText(company, party?.name ?? null, m.sheets, validUntil(m.sheets), fmtDate)
    window.location.href = `mailto:${encodeURIComponent(mail.trim())}?subject=${encodeURIComponent(t.subject)}&body=${encodeURIComponent(t.body)}`
    log('email', mail, t.subject); setMsg({ text: `Your mail opens with the message. The PDF is saved as "${m.file}": attach it there and press Send yourself.` })
  }
  const none = on.size === 0 ? 'Choose at least one port' : undefined
  return (
    <Modal open wide onClose={onClose} title="Send local charges" subtitle="A one-page PDF with your logo: ports, container types, charges, validity"
      footer={<div className="flex flex-wrap justify-end gap-2"><Act id="lc-pdf" disabled={!!none} why={none} onClick={async () => { const m = await make(); if (m) setMsg({ text: `Saved as "${m.file}".` }) }}>Download PDF</Act><Act disabled={!!none} why={none} onClick={email}>Email</Act><Act main id="lc-whatsapp" disabled={!!none} why={none} onClick={whatsapp}>WhatsApp</Act></div>}>
      <div className="lc-dialog space-y-4"><DialogFocus />
        <fieldset><legend className="mb-1 text-[14px] text-text">Ports in the PDF</legend><div className="grid gap-x-4 md:grid-cols-2">{all.map((x) => (
          <label key={x.key} className="flex min-h-10 items-center gap-2.5 text-[14px] text-text max-md:min-h-11"><input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={on.has(x.key)} onChange={(e) => setOn((o) => { const c = new Set(o); if (e.target.checked) c.add(x.key); else c.delete(x.key); return c })} />{x.name}</label>))}</div></fieldset>
        {given ? <p className="text-[14px] text-text">For <b>{given.name}</b></p> : <div><p className="mb-1 text-[14px] text-text">Customer (empty = the standard rates)</p><PartySearchField value={party?.name ?? ''} roles={['Importer', 'Exporter']} placeholder="Search customer..." onSelect={(p) => setParty({ id: p.id, name: p.name })} onClear={() => setParty(null)} /></div>}
        <div className="grid gap-3 md:grid-cols-2"><label className="block text-[14px] text-text">WhatsApp number<input className="lc-input mt-1 block w-full" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91, or choose in WhatsApp" /></label>
          <label className="block text-[14px] text-text">Email<input className="lc-input mt-1 block w-full" type="email" value={mail} onChange={(e) => setMail(e.target.value)} placeholder="name@company.com" /></label></div>
        {msg && <Say bad={msg.bad}>{msg.text}</Say>}
      </div>
    </Modal>
  )
}
