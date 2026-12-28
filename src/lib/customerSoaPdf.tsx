import { Document, Page, pdf } from '@react-pdf/renderer'
import { fmtDate } from './dates'
import { downloadBlob } from './xlsxBook'
import { logExport } from './exportLog'
import { loadCompany } from './ffDocs'
import { loadInvoiceFonts, type Fonts } from './pdf/templates/InvoiceDocument'
import { C, Footer, Grid, LH, Letterhead, PAGE_PAD, Section, Table, TitleRow, px, sz, weightOf, withRepeatedHeadings, type CompanyBlock, type TableLayout } from './pdf/templates/docKit'

/** One month of a customer's statement (SOA > Customers > A4 PDF) on our letterhead. The figures come from the screen; what is blank in Company settings is left out. */
export interface CustomerMonth { customer: string; month: string; currency: 'INR' | 'USD'; rows: { doc: string; date: string; amount: number; received: number; balance: number }[] }

export const monthFigures = (m: CustomerMonth) => {
  const fig = (n: number) => n.toLocaleString(m.currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return {
    rows: m.rows.map((r) => [r.doc, fmtDate(r.date), fig(r.amount), fig(r.received), fig(r.balance)]),
    closing: fig(m.rows.reduce((a, r) => a + r.balance, 0)),
  }
}

function MonthPaper({ m, co, logo, f, lay }: { m: CustomerMonth; co: CompanyBlock; logo: string | null; f: Fonts; lay: TableLayout }) {
  const w = weightOf(f), t = monthFigures(m), today = fmtDate(new Date())
  const bank = ([['Bank', co.bankName], ['Account no.', co.bankAccount], ['IFSC', co.bankIfsc]] as const).filter(([, v]) => v)
  return (
    <Document title={`Statement of account ${m.customer} ${m.month}`} author={co.legalName}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8.6), color: C.ink, lineHeight: LH }}>
        <Letterhead c={co} logo={logo} w={w} />
        <TitleRow w={w} title="STATEMENT OF ACCOUNT" sub={m.customer} refs={[['Customer', m.customer], ['Month', m.month], ['Currency', m.currency], ['Printed on', today]]} />
        <Section title={`Amounts in ${m.currency}`} w={w} top={8}>
          <Table w={w} lay={lay} cols={[{ label: 'Invoice', w: '28%' }, { label: 'Date', w: '15%' }, { label: 'Amount', w: '19%', right: true }, { label: 'Received', w: '19%', right: true }, { label: 'Balance', w: '19%', right: true }]}
            rows={t.rows.length ? t.rows : [['None', '', '', '', '']]} total={['Closing balance', '', '', '', t.closing]} />
        </Section>
        {/* our account takes rupees; a dollar statement does not name it */}
        {m.currency === 'INR' && bank.length > 0 && <Section title="Bank details for remittance" w={w} top={px(12)}><Grid w={w} cols={bank.length} cells={bank.map(([k, v]) => ({ k, v }))} /></Section>}
        <Footer w={w} left={`${co.legalName} · Statement of account · ${m.month}`} right="Computer-generated statement" />
      </Page>
    </Document>
  )
}

export async function saveCustomerMonthPdf(m: CustomerMonth) {
  const [f, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
  const block = { ...co.block, nameGap: co.block.nameGap ?? 3.5 }
  const blob = await withRepeatedHeadings((lay) => pdf(<MonthPaper m={m} co={block} logo={co.logoUrl} f={f} lay={lay} />).toBlob())
  const file = `Statement of account ${m.customer} ${m.month} ${m.currency}`
  logExport('pdf', file)
  downloadBlob(blob, `${file.replace(/[\\/:*?"<>|]+/g, ' ')}.pdf`)
}
