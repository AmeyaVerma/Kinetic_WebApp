import { Document, Page, pdf } from '@react-pdf/renderer'
import { loadInvoiceFonts, type Fonts } from '../templates/InvoiceDocument'
import { Ctx, HELV, KlFooter, KlGrid, KlLetterhead, KlNote, KlSection, KlSignOff, KlTitle, PAGE_STYLE, ddmmyyyy, type KlCompany } from './klKit'
import { company } from './klTdrPdf'

/** The booking confirmation for the customer on the Kinetic letterhead. `rows` holds only what the booking has; a blank line is left out. */
export interface ConfirmationLetter { bookingRef: string; customer: string; rows: [string, string][]; cutoffs: [string, string][] }

function Letter({ l, co, f }: { l: ConfirmationLetter; co: KlCompany; f: Fonts }) {
  const today = ddmmyyyy(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }))
  return (
    <Document title={`Booking confirmation ${l.bookingRef}`} author={co.legalName}>
      <Ctx.Provider value={{ f, dn: 0 }}>
        <Page size="A4" style={PAGE_STYLE(f, 0)}>
          <KlLetterhead co={co} />
          <KlTitle title="BOOKING CONFIRMATION" sub="Thank you for booking with us" refs={[['Booking no.', l.bookingRef], ['Date', today]]} />
          <KlSection title="Your booking"><KlGrid cols={2} cells={l.rows.map(([k, v]) => ({ k, v, span: v.length > 60 ? 2 : 1 }))} /></KlSection>
          {l.cutoffs.length > 0 && <KlSection title="Cut-off dates"><KlGrid cols={2} cells={l.cutoffs.map(([k, v]) => ({ k, v, hl: true }))} /></KlSection>}
          {l.cutoffs.length > 0 && <KlNote>Please deliver the cargo within the cut-off dates above. Late arrival may mean the container is rolled to the next sailing.</KlNote>}
          <KlSignOff legalName={co.legalName} signed={false} />
          <KlFooter left={co.legalName} docNo={l.bookingRef} />
        </Page>
      </Ctx.Provider>
    </Document>
  )
}
export async function confirmationBlob(l: ConfirmationLetter): Promise<Blob> {
  const [f, co] = await Promise.all([loadInvoiceFonts().catch(() => HELV), company()])
  return pdf(<Letter l={l} co={co} f={f} />).toBlob()
}
