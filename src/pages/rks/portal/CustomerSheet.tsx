import { Fragment } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PCard, Empty, LINK } from '../../../components/portalShell/PortalShell'
import { blWords } from '../../../components/portalShell/names'
import { portalStatus } from '../../../lib/portalStatus'
import type { CompanyKind } from '../../../lib/company'
import { day, type RksInvoice, type RksShipmentRow } from './rksPortal'
import { sheetSections, sheetPayment, sheetStatusText, vesselLine, type SheetRow } from './sheetRows'

/**
 * The arrival sheet, an option on the portal home page (Siddharth, 26 Dec 2026): the customer's open bookings in the same columns as the sheet staff send,
 * one section per country. SQL 3804. A booking on hold stays on it with its reason, as everywhere in this portal.
 */
export function CustomerSheet({ company, sheet, rows, invoices, today }: { company: CompanyKind; sheet: SheetRow[]; rows: RksShipmentRow[]; /** null: this login sees no invoices */ invoices: RksInvoice[] | null; today: string }) {
  const navigate = useNavigate()
  const byRef = new Map(rows.map((r) => [r.ref, r]))
  const status = (r: SheetRow) => { const s = byRef.get(r.ref); return sheetStatusText(r, s ? portalStatus(s, company).label : 'Booked', today) }
  const to = (r: SheetRow) => `/shipments/${encodeURIComponent(r.ref)}`
  const sections = sheetSections(sheet)
  return (
    <PCard title="Arrival sheet" actions={<Link to="/shipments" className={LINK}>See all shipments</Link>} pad={false}>
      {sections.length === 0 && <Empty>You have no open bookings right now.</Empty>}
      {sections.length > 0 && (
        <div className="hidden overflow-x-auto md:block" data-testid="customer-sheet">
          {sections.map((s) => (
            <Fragment key={s.key}>
              <div className="ops-sheet-band">{s.title} <span className="ops-sheet-band-n">· {s.count}</span></div>
              <table className="ops-sheet-table">
                <thead><tr>
                  {['Booking No.', blWords(company, 'HBL No.'), 'Containers', s.type === 'Import' ? 'Shipper' : 'Consignee', 'POL', 'POD', 'FPOD', 'Line', 'Vessel', 'ETD POL', 'ETA POD', 'Status', ...(invoices ? ['Payment'] : []), 'Remarks']
                    .map((h) => <th key={h} className="!px-2 !py-[7px] !text-center !text-[color:var(--rail-text-active)]">{h}</th>)}
                </tr></thead>
                <tbody>
                  {s.rows.map((r) => (
                    <tr key={r.ref} className="ops-click" onClick={() => navigate(to(r))}>
                      <td><Link to={to(r)} className="font-mono font-semibold" title={`Our booking ${r.ref}`} onClick={(e) => e.stopPropagation()}>{r.bookingNo ?? r.ref}</Link></td>
                      <td className="font-mono">{r.hblNo}</td>
                      <td className="text-center">{r.containers}</td>
                      <td className="ops-sheet-wrap">{r.party}</td>
                      <td className="text-center">{r.pol}</td>
                      <td className="text-center">{r.pod}</td>
                      <td className="ops-sheet-wrap text-center">{r.fpod}</td>
                      <td>{r.line}</td>
                      <td className="ops-sheet-wrap">{vesselLine(r)}</td>
                      <td className="text-center">{r.etd && day(r.etd)}</td>
                      <td className="text-center">{r.eta && day(r.eta)}</td>
                      <td className="ops-sheet-wrap text-center">{status(r)}</td>
                      {invoices && <td className="text-center">{sheetPayment(r.ref, invoices)}</td>}
                      <td className="ops-sheet-wrap">{r.remark}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Fragment>
          ))}
        </div>
      )}
      <div className="md:hidden">
        {sections.map((s) => (
          <Fragment key={s.key}>
            <div className="ops-sheet-band">{s.title} <span className="ops-sheet-band-n">· {s.count}</span></div>
            <ul className="divide-y divide-row-line">
              {s.rows.map((r) => (
                <li key={r.ref}><Link to={to(r)} className="block px-5 py-3 text-[13px]">
                  <span className="flex justify-between gap-2"><b className="font-mono">{r.bookingNo ?? r.ref}</b><span className="text-right">{status(r)}</span></span>
                  <span className="mt-1 block text-text-muted">{r.pol} to {r.fpod}{r.containers ? ` · ${r.containers} container${r.containers === 1 ? '' : 's'}` : ''}{r.eta ? ` · ETA ${day(r.eta)}` : ''}</span>
                  {r.remark && <span className="mt-1 block text-text-2">{r.remark}</span>}
                </Link></li>
              ))}
            </ul>
          </Fragment>
        ))}
      </div>
    </PCard>
  )
}
