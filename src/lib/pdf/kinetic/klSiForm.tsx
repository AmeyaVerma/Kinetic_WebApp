import { Document, Page, pdf, Text, View } from '@react-pdf/renderer'
import { loadInvoiceFonts } from '../templates/InvoiceDocument'
import { CW, HELV, K, SIDE, weights } from './klKit'

/**
 * The SI a customer typed on the portal (SQL 3822) as one page, so that it stands beside our BL like an SI that came as a file (SQL 3741). Their words as they are, one box under the other
 * with its heading on its own line, which is also how the SI reader takes it.
 */
export interface SiPaper { ref: string; by: string; /** the day it was sent, as it is written */ on: string; rows: { label: string; text: string }[] }
const HEAD: Record<string, string> = { Cargo: 'Description of goods', Packages: 'Total no. of packages' }
const SHORT = new Set(['HS code', 'Packages', 'Gross weight, kg', 'Net weight, kg', 'Measurement, m³'])

export async function siPaperBlob(p: SiPaper): Promise<Blob> {
  const w = weights(await loadInvoiceFonts().catch(() => HELV)), text = { ...w(400), fontSize: 9.5, color: K.ink, lineHeight: 1.35 }
  const box = (r: SiPaper['rows'][number], width: number) => (
    <View key={r.label} wrap={r.text.length > 400} style={{ width, borderWidth: 0.75, borderColor: K.line, borderStyle: 'solid', borderRadius: 5, padding: 6.5, marginBottom: 6 }}>
      <Text style={{ ...w(700), fontSize: 7.4, letterSpacing: 0.8, color: K.muted, marginBottom: 3 }}>{(HEAD[r.label] ?? r.label).toUpperCase()}</Text>
      {r.text.split('\n').map((l, i) => <Text key={i} style={text}>{l || ' '}</Text>)}
    </View>
  )
  // the kind stands with the count, and their note on top: under another box the reader would take it for more of that box
  const kind = p.rows.find((r) => r.label === 'Package type')?.text, all = p.rows.filter((r) => r.label !== 'Package type').map((r) => (r.label === 'Packages' && kind ? { ...r, text: `${r.text} ${kind}` } : r))
  const rest = all.filter((r) => !SHORT.has(r.label)), long = [...rest.filter((r) => r.label === 'Note'), ...rest.filter((r) => r.label !== 'Note')], at = long.findIndex((r) => r.label === 'Cargo') + 1, short = all.filter((r) => SHORT.has(r.label))
  return pdf(
    <Document title={`Shipping instructions ${p.ref}`}>
      <Page size="A4" style={{ paddingHorizontal: SIDE, paddingVertical: 34 }}>
        <Text style={{ ...w(800), fontSize: 19, color: K.blue, lineHeight: 1.3 }}>Shipping instructions</Text>
        <Text style={{ ...w(400), fontSize: 9, color: K.muted, lineHeight: 1.3, marginBottom: 10 }}>{`${p.ref}, sent on the portal by ${p.by}, ${p.on}`}</Text>
        {long.slice(0, at).map((r) => box(r, CW))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>{short.map((r) => box(r, CW / 2 - 3))}</View>
        {long.slice(at).map((r) => box(r, CW))}
      </Page>
    </Document>,
  ).toBlob()
}
