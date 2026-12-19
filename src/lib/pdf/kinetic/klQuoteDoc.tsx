import { Document, Page, pdf } from '@react-pdf/renderer'
import { Ctx, HELV, KlFooter, KlGrid, KlLetterhead, KlList, KlNote, KlSection, KlSignOff, KlTable, KlTitle, PAGE_STYLE, ddmmyyyy, type KlCompany } from './klKit'
import { loadCompany } from '../../ffDocs'
import { BASIS_LABEL, boxesLabel, round2, totalsByCurrency, unitsOf, type QuoteRequest } from '../../quoteRequests'
import type { Fonts } from '../templates/InvoiceDocument'

/**
 * The quote PDF (quote requests, SQL 1800): the company letterhead, who it is for, the lane and boxes, the sell lines only
 * (never a buy or a margin), the totals per currency, valid until, the note and the company's quote terms (Settings on the
 * Quote requests page). Same building blocks as the Kinetic CRO and DO.
 */
const money = (n: number) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)

export function KlQuoteDocument({ q, co, f = HELV }: { q: QuoteRequest; co: KlCompany; f?: Fonts }) {
  const no = q.quote_version > 1 ? `${q.request_no}/${q.quote_version}` : q.request_no
  const sent = q.last_sent_at ? ddmmyyyy(q.last_sent_at.slice(0, 10)) : ddmmyyyy(new Date().toISOString().slice(0, 10))
  const rows = q.quote_lines.map((l) => {
    const units = unitsOf(l, q.containers)
    return [l.charge, `${BASIS_LABEL[l.basis]}${l.basis === 'box' && l.box ? ` (${l.box})` : ''}`, l.currency, money(l.amount), String(units), money(round2(l.amount * units))]
  })
  const totals = totalsByCurrency(q.quote_lines, q.containers)
  const terms = (q.quote_terms ?? '').split(/\n+/).map((t) => t.replace(/^\s*(\d+[.)]|[-•*])\s*/, '').trim()).filter(Boolean)
  return (
    <Document title={`Quote ${no}`} author={co.legalName}>
      <Ctx.Provider value={{ f, dn: 0 }}>
        <Page size="A4" style={PAGE_STYLE(f, 0)}>
          <KlLetterhead co={co} />
          <KlTitle title="QUOTATION" sub={`${q.service === 'NVOCC' ? 'NVOCC' : 'Freight forwarding'} · ${q.direction}`} refs={[['Quote no.', no], ['Date', sent], ['Valid until', ddmmyyyy(q.valid_until)]]} />
          <KlGrid cols={3} cells={[
            { k: 'For', v: q.customer_name, span: 2 },
            { k: 'Attention', v: q.contact_name ?? '' },
            { k: 'Port of loading', v: q.pol ?? '' },
            { k: 'Port of discharge', v: q.pod ?? '' },
            { k: 'Final destination', v: q.fpod ?? '' },
            { k: 'Boxes', v: boxesLabel(q.containers), hl: true },
            { k: 'Cargo', v: q.commodity ?? '' },
            { k: 'Cargo ready', v: q.cargo_date ? ddmmyyyy(q.cargo_date) : '' },
          ]} />
          <KlSection title="Charges">
            <KlTable id="quote" cols={[{ label: 'Charge', w: 0.32 }, { label: 'Basis', w: 0.2 }, { label: 'Cur.', w: 0.08, center: true }, { label: 'Rate', w: 0.14, right: true }, { label: 'Units', w: 0.08, right: true }, { label: 'Amount', w: 0.18, right: true }]}
              rows={rows} />
            {totals.length > 0 && <KlNote bold>{`Total: ${totals.map((t) => `${t.currency} ${money(t.amount)}`).join(' + ')}`}</KlNote>}
          </KlSection>
          {q.quote_note ? <KlSection title="Note"><KlList items={[q.quote_note]} /></KlSection> : null}
          <KlSection title="Terms and conditions">
            <KlList numbered items={[`This quote is valid until ${ddmmyyyy(q.valid_until)} and for the lane, boxes and cargo shown above.`, ...terms]} />
          </KlSection>
          <KlSignOff legalName={co.legalName} signed={false} left={q.quoted_by_name ? `Quoted by ${q.quoted_by_name}` : undefined} />
          <KlFooter left={co.legalName} docNo={no} />
        </Page>
      </Ctx.Provider>
    </Document>
  )
}

/** The quote as a PDF blob, with the company letterhead from Company settings. */
export async function klQuoteBlob(q: QuoteRequest): Promise<Blob> {
  const { block, logoUrl } = await loadCompany()
  const co: KlCompany = { legalName: block.legalName, address: block.addressLine, tel: block.tel, email: block.email, website: block.website, gstin: block.gstin || null, pan: block.pan || null, cin: block.cin || null, logoSrc: logoUrl }
  return pdf(<KlQuoteDocument q={q} co={co} />).toBlob()
}

export const quoteFileName = (q: QuoteRequest) => `Quote ${q.quote_version > 1 ? `${q.request_no}-${q.quote_version}` : q.request_no} ${q.customer_name}`.replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 80) + '.pdf'
