import type { Container, JobOrder, Partner } from './core'

/** The two job order mails Fedrex sends to the CFS today (read from the real .msg files, spec 9.2). The ERP builds the same mails from the job order. */
export type MailKind = 'enbloc' | 'bl'
export const mailKindOf = (jo: Pick<JobOrder, 'source' | 'jo_type'>): MailKind => (jo.source === 'EDI' || jo.jo_type === 'Enbloc' ? 'enbloc' : 'bl')
const sizeNo = (s: string | null) => (s ?? '').match(/^\d+/)?.[0] ?? ''

export interface MailSettings { head_office?: string; gstin?: string; phone?: string; email_accounts?: string; mail_from?: string }

export function buildMail(kind: MailKind, jo: Pick<JobOrder, 'bl_no' | 'edi_ref'>, cs: Pick<Container, 'container_no' | 'size'>[], p: Pick<Partner, 'code' | 'name' | 'address' | 'operator' | 'mail_to' | 'mail_cc'>, cfg: MailSettings, sender: string) {
  const ref = jo.bl_no || jo.edi_ref || ''
  const subject = kind === 'enbloc' ? `ENBLOCK LINE JOB ORDER BL NO:${ref}` : `Job Order Of BL. No:${ref}`
  const list = cs.map((c) => (kind === 'enbloc' ? `${c.container_no}\n${sizeNo(c.size)}\n` : `${c.container_no} -${sizeNo(c.size)}`)).join(kind === 'enbloc' ? '\n' : '\n')
  const body = [
    `Dear ${p.code} Team,`, '',
    kind === 'enbloc' ? 'Please find attached ENBLOCK LINE JOB ORDER FYR.' : 'Please find attached Job Order FYR.', '',
    list, '',
    'Thanks & Regards', '', sender, 'Documentation', cfg.phone ? cfg.phone : '', cfg.mail_from ? `Mail i.d: ${cfg.mail_from}` : '', '',
    'FedRex Terminals', cfg.gstin ? `GSTNo.: ${cfg.gstin}` : '', '',
    'Collaboration with MSWC - CFS', 'Maharashtra State Warehousing Corporation (MSWC-CFS)', 'Plot No. 89, Sector-1, D\' Node, NHAVASHEVA, Navi Mumbai 400707', '',
    '&', '',
    'Collaboration with DRT - CFS', 'Container Corporation of India Pvt. Ltd. (CONCOR)', 'Dronagiri Rail Terminal, Plot No. 33, 34 & 35, Sector-2, Near Paghote Village, Navi Mumbai 400707', '',
    cfg.head_office ? `Head Office Add: ${cfg.head_office}` : '',
  ].join('\n').replace(/\n{3,}/g, '\n\n')
  return { subject, body, to: p.mail_to, cc: p.mail_cc }
}

/** Attachments each mail must carry: Enbloc = the EDI.IGM file; BL = the job order PDF and the BL copy (spec 9.2 and 8.10). */
export const REQUIRED_FILES: Record<MailKind, string[]> = { enbloc: ['EDI'], bl: ['Job order PDF', 'BL'] }
export const FILE_KINDS = ['EDI', 'Job order PDF', 'BL', 'Invoice', 'Packing list', 'Bill of Entry', 'Duty paid', 'Delivery order', 'Out of charge', 'NOC copy', 'Other']
/** the kind is also the person's own name for a paper, so "Credit note" must not count as an EDI, nor "Blank form" as a BL */
export const isBlFile = (kind: string) => /^[hm]?bl( copy)?$/i.test(kind.trim())
export const isEdiFile = (kind: string) => /^edi([ .]igm)?( file)?$/i.test(kind.trim())
