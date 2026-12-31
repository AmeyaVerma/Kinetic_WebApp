import { fmtDate, inr } from '../../lib/cfs/core'
import { inWords } from '../../lib/cfs/charges'
import type { Inv } from './CfsBilling'

export interface InvLineV { id: string; sr: number; description: string; sac: string | null; qty: number; rate: number; amount: number; charge_code: string | null }
export interface InvContV { id: string; container_id?: string | null; sr: number; container_no: string; size: string | null; cargo: string | null; scan_type: string | null; examine: string | null; weight: number | null; gate_in: string | null; storage_from: string | null; storage_to: string | null; total_days: number | null; free_days?: number | null; paid_days?: number | null; storage_charges: number }
export type InvFull = Inv & { customer_pan: string | null; customer_state: string | null; cha_name: string | null; consignee_name: string | null; rcm: string; payment_mode: string; igm_no: string | null; igm_date: string | null; item_no: string | null; boe_no: string | null; boe_date: string | null; vessel: string | null; line_name: string | null; item_desc: string | null; delivery_date?: string | null; approved_at?: string | null; approved_by_name?: string | null; approve_note?: string | null }

/** FJ7: the Fedrex Tax Invoice (their own format, 18 Dec): header, billing party block, shipment block, container table, charges grouped by service, words and total, remarks and terms, bank details.
 *  Company numbers, addresses and bank details come from Fedrex Settings (cfg, priv); none is written here. */
export function FedrexInvoiceView({ inv, lines, conts, cfg, priv, partner }: { inv: InvFull; lines: InvLineV[]; conts: InvContV[]; cfg: Record<string, string>; priv: Record<string, string>; partner: { name: string; operator: string | null; address: string | null } | undefined }) {
  const gst = inv.gst_mode
  const rate = (a: number) => Math.round(a * 9) / 100
  const cell = 'border border-black px-1.5 py-1'
  const th = `${cell} text-center font-semibold`
  const lab = `${cell} font-semibold`
  const bank = [['Beneficiary Name', cfg.legal_name], ['Bank', cfg.bank_name], ['A/c No.', priv.bank_account], ['IFSC', cfg.bank_ifsc]]
  return (
    <div className="keep-width mx-auto max-w-[900px] bg-white p-0 text-[11.5px] leading-snug text-black print:max-w-none" id="fedrex-invoice">
      <table className="w-full border-collapse"><tbody>
        <tr><td className={`${cell} w-[170px] text-center text-[22px] font-extrabold`} rowSpan={1}><span className="text-[#f2b705]">Fed</span><span className="text-[#c8102e]">ReX</span></td>
          <td className={`${cell} text-center`}><b className="block text-[13px]">{cfg.legal_name || 'Fedrex Terminals'}</b>{partner?.operator}<br />{partner?.address}{cfg.email_accounts ? ` E-Mail: ${cfg.email_accounts}` : ''}</td></tr>
        <tr><td colSpan={2} className={`${cell} text-center text-[15px] font-bold`}>Tax Invoice</td></tr>
      </tbody></table>
      <table className="w-full border-collapse"><tbody>
        <tr><td className={`${lab} w-[110px]`}>Invoice No :</td><td className={cell}>{inv.invoice_no}</td><td className={lab}>Invoice Date</td><td className={cell}>{fmtDate(inv.invoice_date)}</td></tr>
        <tr><td className={lab}>Billing Party :</td><td className={cell} colSpan={3}>{inv.customer_name}</td></tr>
        <tr><td className={lab}>PAN No :</td><td className={cell}>{inv.customer_pan}</td><td className={lab}>GSTIN :</td><td className={cell}>{inv.customer_gstin} <span className="float-right font-semibold">State: {inv.place_of_supply ?? inv.customer_state}</span></td></tr>
        <tr><td className={lab}>Address :</td><td className={cell} colSpan={3}>{inv.customer_address}</td></tr>
        <tr><td className={lab}>CHA :</td><td className={cell} colSpan={3}>{inv.cha_name}</td></tr>
        <tr><td className={lab}>Consignee Name :</td><td className={cell} colSpan={3}>{inv.consignee_name}</td></tr>
        <tr><td className={lab}>Whether Tax on RCM</td><td className={cell} colSpan={3}>{inv.rcm}</td></tr>
        <tr><td className={lab}>Payment Mode :</td><td className={cell} colSpan={3}>{inv.payment_mode}</td></tr>
        <tr><td className={lab}>IRN No :</td><td className={cell} colSpan={3}>{inv.irn}</td></tr>
      </tbody></table>
      <table className="mt-2 w-full border-collapse"><tbody>
        <tr><td className={`${lab} w-[90px]`}>IGM NO :</td><td className={cell}>{inv.igm_no}</td><td className={lab}>DATE :</td><td className={cell}>{fmtDate(inv.igm_date)}</td><td className={lab}>ITEM NO :</td><td className={cell}>{inv.item_no}</td></tr>
        <tr><td className={lab}>BE NO :</td><td className={cell}>{inv.boe_no}</td><td className={lab}>DATE :</td><td className={cell} colSpan={3}>{fmtDate(inv.boe_date)}</td></tr>
        <tr><td className={lab}>BL NO :</td><td className={cell}>{inv.bl_no}</td><td className={lab}>VESSEL</td><td className={cell} colSpan={3}>{inv.vessel}</td></tr>
        <tr><td className={lab}>ITEM DESC :</td><td className={cell} colSpan={5}>{inv.item_desc}</td></tr>
        <tr><td className={lab}>Line Name :</td><td className={cell} colSpan={5}>{inv.line_name}</td></tr>
      </tbody></table>
      <p className="mt-2 font-semibold">Container Details</p>
      <table className="w-full border-collapse"><thead><tr>{['SR NO', 'CONTAINER NO', 'CONT SIZE', 'CARGO TYPE', 'SCAN TYPE', 'EXAMINE', 'WEIGHT', 'GATE IN DATE', 'STORAGE FROM', 'STORAGE TO', 'TOTAL DAYS', 'STORAGE CHARGES'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{conts.map((c, i) => <tr key={c.id} className="text-center"><td className={cell}>{i + 1}</td><td className={`${cell} font-mono`}>{c.container_no}</td><td className={cell}>{c.size}</td><td className={cell}>{c.cargo}</td><td className={cell}>{c.scan_type}</td><td className={cell}>{c.examine}</td><td className={cell}>{c.weight == null ? '' : inr(c.weight)}</td><td className={cell}>{fmtDate(c.gate_in)}</td><td className={cell}>{fmtDate(c.storage_from)}</td><td className={cell}>{fmtDate(c.storage_to)}</td><td className={cell}>{c.total_days}</td><td className={`${cell} text-right`}>{inr(c.storage_charges)}</td></tr>)}</tbody></table>
      <p className="mt-2 font-semibold">Charges Details</p>
      <table className="w-full border-collapse"><thead><tr>{['Sr No.', 'Service Description', 'Sac code', 'Qty', 'Rate', 'Amount Before Tax', ...(gst === 'intra' ? ['CGST', 'SGST'] : gst === 'inter' ? ['IGST'] : []), 'Tax Amount', 'Total Amount in INR'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {lines.map((l, i) => { const cg = gst === 'intra' ? rate(l.amount) : 0; const ig = gst === 'inter' ? Math.round(l.amount * 18) / 100 : 0; const tax = cg * 2 + ig
            return <tr key={l.id}><td className={`${cell} text-center`}>{i + 1}</td><td className={cell}>{l.description}</td><td className={`${cell} text-center`}>{l.sac}</td><td className={`${cell} text-center`}>{l.qty}</td><td className={`${cell} text-right`}>{l.rate}</td><td className={`${cell} text-right`}>{inr(l.amount)}</td>
              {gst === 'intra' && <><td className={`${cell} text-center`}>9.00%</td><td className={`${cell} text-center`}>9.00%</td></>}{gst === 'inter' && <td className={`${cell} text-center`}>18.00%</td>}
              <td className={`${cell} text-right`}>{inr(tax)}</td><td className={`${cell} text-right`}>{inr(l.amount + tax)}</td></tr> })}
          <tr className="font-semibold"><td className={cell} colSpan={5}>Total Amt Before Tax</td><td className={`${cell} text-right`}>{inr(inv.subtotal)}</td>{gst !== 'none' && <td className={`${cell} text-right`} colSpan={gst === 'intra' ? 2 : 1}>Total Tax Amount</td>}<td className={`${cell} text-right`}>{inr(inv.cgst + inv.sgst + inv.igst)}</td><td className={`${cell} text-right`}>{inr(inv.total)}</td></tr>
        </tbody></table>
      <table className="w-full border-collapse"><tbody><tr><td className={`${lab} w-[150px]`}>Total Invoice Amount In :</td><td className={`${cell} text-center font-semibold`}>{inWords(inv.total).replace(/^Rupees /, '').toUpperCase().replace(' ONLY', ' RUPEES ONLY.')}</td><td className={lab}>Total Invoice Amount :</td><td className={`${cell} text-right font-semibold`}>{inr(inv.total)}</td></tr></tbody></table>
      <div className="border border-black p-2">
        <p className="font-semibold">Remarks If Any :</p><p className="mb-3">{inv.remarks}</p>
        <p>PAN No : {cfg.pan} , GSTIN NO: {cfg.gstin}</p>
        <p className="font-semibold">{cfg.legal_name}</p>
        <p>Register office address : {cfg.gst_address}</p>
        <p>Kindly issue DD in name of {(cfg.legal_name || '').toUpperCase()}</p>
        <p>This document is not a guarantee for the delivery of Container/Cargo.</p>
        <p>Delivery is strictly on completion of customs &amp; other statutory formalities.</p>
        <p>This is a system generated bill. For any clarification regarding charges or account related enquiries, kindly contact: {cfg.email_accounts}</p>
        <p>Cargo and Containers shall be adequately insured against all possible risks during transportation and storage.</p>
        <p>{cfg.legal_name} assumes no liability in this regard.</p>
        <p className="mt-3 font-semibold">Bank Details:</p>
        {bank.map(([k, v]) => <p key={k}>{k} : {v}</p>)}
        <p>This is a system generated Invoice, hence no Stamp &amp; Signature is required</p>
      </div>
    </div>
  )
}
