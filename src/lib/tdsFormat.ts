import { supabase } from './supabaseClient'
import { fmtDate } from './dates'

/** 28 Dec (Siddharth's format, SQL 4014): the TDS declaration as a Word file for the customer's letterhead. What we know is on it; the customer types the rest, signs and stamps. */
export interface TdsInvoice { id: string; no: string; date: string | null; customer: string | null; pan: string | null; currency: string | null; net: number | null; total: number | null; tds: number | null; rate: number | null; /** what came in, when it is not simply the total less the TDS */ paid?: number | null }
/** What stands in the open payment panel before it is saved. */
export interface TdsTyped { rate: number; tds: number; paid: number }
export const withTyped = (i: TdsInvoice, t?: TdsTyped): TdsInvoice => (t ? { ...i, rate: t.rate, tds: t.tds, paid: t.paid } : i)
export interface TdsFormatData { us: { name: string; address: string }; invoices: TdsInvoice[]; /** a customer's own login: who it is */ customer?: { name: string | null; pan: string | null } | null }

/** The invoices the format can be made for. Null where it does not apply (Fedrex, or before SQL 4014). */
export async function loadTdsFormat(at: { ff?: string | null; booking?: string | null; invoice?: string | null; ref?: string | null }): Promise<TdsFormatData | null> {
  const { data, error } = await supabase.rpc('tds_format', { p_ff: at.ff ?? null, p_booking: at.booking ?? null, p_invoice: at.invoice ?? null, p_ref: at.ref ?? null })
  return error ? null : (data as TdsFormatData | null)
}

/** The format with the invoice left blank, for a customer whose invoice does not show in the portal yet. */
export const blankInvoice = (d: TdsFormatData): TdsInvoice => ({ id: '', no: '', date: null, customer: d.customer?.name ?? null, pan: d.customer?.pan ?? null, currency: null, net: null, total: null, tds: null, rate: null })

const money = (v: number | null | undefined, cur: string | null) => (v == null ? '' : `${cur ?? 'INR'} ${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

export async function tdsFormatDocx({ us }: TdsFormatData, i: TdsInvoice): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle, HeightRule, TableLayoutType } = await import('docx')
  const run = (text: string, o: { bold?: boolean; size?: number; color?: string } = {}) => new TextRun({ text, font: 'Calibri', size: o.size ?? 21, bold: o.bold, color: o.color })
  const line = (text: string, o: { before?: number; after?: number; bold?: boolean; center?: boolean; size?: number; color?: string } = {}) =>
    new Paragraph({ alignment: o.center ? AlignmentType.CENTER : undefined, spacing: { before: o.before ?? 0, after: o.after ?? 0 }, children: [run(text, o)] })
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' }, under = { style: BorderStyle.SINGLE, size: 4, color: 'D5DBE5' } // pale: a dark line under the words spoils the reading of a scan
  // label and value side by side, with a pale line to type on
  const fields = (rows: [string, string][]) => new Table({
    width: { size: 9000, type: WidthType.DXA }, columnWidths: [3200, 5800], layout: TableLayoutType.FIXED, borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
    rows: rows.map(([k, v]) => new TableRow({ height: { value: 330, rule: HeightRule.ATLEAST }, children: [
      new TableCell({ width: { size: 3200, type: WidthType.DXA }, borders: { top: none, bottom: none, left: none, right: none }, children: [line(k)] }),
      new TableCell({ width: { size: 5800, type: WidthType.DXA }, borders: { top: none, bottom: under, left: none, right: none }, children: [line(v, { bold: true })] })] })),
  })
  const no = i.no || '____________'
  const paid = i.paid != null ? i.paid : i.tds != null && i.total != null ? i.total - i.tds : null
  const short = us.name.replace(/\b(PVT|PRIVATE|LTD|LIMITED|LOGISTICS)\b\.?/gi, '').replace(/\s+/g, ' ').trim()
  const doc = new Document({ creator: us.name, title: `TDS declaration ${i.no}`.trim(), sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 2300, bottom: 700, left: 1300, right: 1300 } } }, // room at the top for the printed letterhead
    children: [
      line('Print on your company letterhead. Type the blanks, then sign and stamp. Delete this line.', { center: true, size: 16, color: '6B7280', after: 160 }),
      line('Date:  '), line('To,', { before: 120 }), line(us.name, { bold: true }), ...us.address.split('\n').map((a) => line(a.trim())),
      line(`Subject: Tax deducted at source (TDS) deducted on invoice No. ${no}`, { bold: true, before: 200, after: 140 }),
      fields([['Company Name:', i.customer ?? ''], ['Company PAN No.:', i.pan ?? ''], ['Company TAN No.:', '']]),
      line('Dear Sir,', { before: 180, after: 80 }),
      line(`This is to inform you that we have deducted TDS ${i.rate != null ? `${i.rate}` : '______'} % against invoice No. ${no} Date ${i.date ? fmtDate(i.date) : '____________'}.`, { after: 100 }),
      fields([['Net Amount:', money(i.net, i.currency)], ['TDS Amount:', money(i.tds, i.currency)], ['Total Amount:', money(i.total, i.currency)], ['Paid Amount:', money(paid, i.currency)]]),
      line('We hereby confirm that TDS certificate due to you will be issued within the due date.', { before: 160, after: 80 }),
      line('Following are the contact details of the person for getting TDS Certificates.', { after: 80 }),
      fields([['Name of the account person:', ''], ['Telephone No.:', ''], ['Email Id:', '']]),
      line('Additional contact person for collecting TDS certificate, if any:', { before: 100 }),
      line('Thanking you,', { before: 180 }), line(`For ${i.customer ?? ''}`, { after: 1500 }), line('(Signature / Stamp)'),
      line(`Note: in case of non-receipt of TDS credit in 26AS, ${short} is free to lodge an official complaint to the TDS officials.`, { before: 160, size: 18 }),
    ],
  }] })
  return Packer.toBlob(doc)
}

export async function downloadTdsFormat(d: TdsFormatData, i: TdsInvoice): Promise<void> {
  const url = URL.createObjectURL(await tdsFormatDocx(d, i)), a = document.createElement('a')
  a.href = url; a.download = `${`TDS declaration ${i.no.replace(/[^A-Za-z0-9._-]+/g, '-')}`.trim()}.docx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
